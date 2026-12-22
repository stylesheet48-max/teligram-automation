// Endpoint contract tests (ACCEPTANCE_TESTS §6, §8, §10): authorization on
// every endpoint, admin/owner boundaries, owner bootstrap, pagination and
// filters, dashboard/analytics aggregates, groups, content details, retries,
// logs and administrator management.

import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'sdk/db';
import {
  activityLogs,
  admins,
  content as contentTable,
  groups,
  publications,
  settings as settingsTable,
  taskRecords,
} from '../tgcloud/schema.js';
import * as E from './endpoints.js';
import {
  resetAll, seedAdmin, seedGroup, seedContent, seedPublication, seedShortLink, seedMedia,
  seedTaskRecord, db, mockState, onApi, failNextEnqueues, invoke, ctxFor,
  getContent, getPublication,
} from './helpers.js';
import { logActivity, logError } from '../tgcloud/lib/logger.js';
import { ownerInitConfig } from '../tgcloud/lib/owner-config.js';

const OWNER = '1001';
const ADMIN = '2002';
const OTHER = '3003';
const SOURCE = '-1001111111111';
const DEST = '-1002222222222';

const ALL_ENDPOINTS = [
  ['getDashboard', E.getDashboard],
  ['getGroups', E.getGroups],
  ['saveGroup', E.saveGroup],
  ['getContent', E.getContent],
  ['getContentDetails', E.getContentDetails],
  ['getLinks', E.getLinks],
  ['getPublications', E.getPublications],
  ['retryContent', E.retryContent],
  ['getProviders', E.getProviders],
  ['saveProvider', E.saveProvider],
  ['saveProviderCredential', E.saveProviderCredential],
  ['testProvider', E.testProvider],
  ['setProviderStatus', E.setProviderStatus],
  ['getAnalytics', E.getAnalytics],
  ['getEarnings', E.getEarnings],
  ['getLogs', E.getLogs],
  ['getSettings', E.getSettings],
  ['saveSettings', E.saveSettings],
  ['manageAdmins', E.manageAdmins],
  ['initializeOwner', E.initializeOwner],
];

const OWNER_ONLY = new Set(['saveGroup', 'saveProvider', 'saveProviderCredential', 'testProvider', 'setProviderStatus', 'saveSettings', 'manageAdmins']);

async function seedTeam() {
  await seedAdmin({ telegramId: OWNER, role: 'owner' });
  await seedAdmin({ telegramId: ADMIN, role: 'admin' });
}

beforeEach(() => {
  resetAll();
  ownerInitConfig.initialOwnerTelegramId = '';
});

describe('authentication and authorization', () => {
  it('requires a verified Mini App session on all 20 endpoints', async () => {
    expect(ALL_ENDPOINTS).toHaveLength(20);
    for (const [name, fn] of ALL_ENDPOINTS) {
      const noCtx = await invoke(fn, {});
      expect(noCtx.ok, name).toBe(false);
      expect(noCtx.code, name).toBe('AUTH_REQUIRED');

      const emptyUser = await invoke(fn, {}, { initData: {} });
      expect(emptyUser.code, name).toBe('AUTH_REQUIRED');

      const badId = await invoke(fn, {}, { initData: { user: { id: 'not-a-number' } } });
      expect(badId.code, name).toBe('AUTH_REQUIRED');
    }
  });

  it('ignores client-supplied identity fields and never trusts request bodies', async () => {
    await seedTeam();
    const res = await invoke(E.getDashboard, { telegramId: OWNER, userId: OWNER, admin: { role: 'owner' } }, ctxFor(OTHER));
    expect(res.ok).toBe(false);
    expect(res.code).toBe('ADMIN_ONLY');
  });

  it('rejects verified Telegram users who are not administrators', async () => {
    await seedTeam();
    const res = await invoke(E.getContent, {}, ctxFor(OTHER));
    expect(res.code).toBe('ADMIN_ONLY');
    expect(res.message).toContain('Administrator access is required');
  });

  it('rejects disabled administrators', async () => {
    await seedAdmin({ telegramId: OWNER, role: 'owner' });
    await seedAdmin({ telegramId: ADMIN, role: 'admin', status: 'disabled' });
    const res = await invoke(E.getDashboard, {}, ctxFor(ADMIN));
    expect(res.code).toBe('ADMIN_ONLY');
    expect(res.message).toContain('disabled');
  });

  it('restricts owner-only endpoints while allowing active admins to read', async () => {
    await seedTeam();
    for (const [name, fn] of ALL_ENDPOINTS) {
      const res = await invoke(fn, {}, ctxFor(ADMIN));
      if (OWNER_ONLY.has(name)) {
        expect(res.ok, name).toBe(false);
        expect(res.code, name).toBe('OWNER_ONLY');
      } else {
        // Non-owner endpoints must not fail with a permission error (input
        // validation errors like missing contentId are fine with empty input).
        expect(res.code, name).not.toBe('OWNER_ONLY');
        expect(res.code, name).not.toBe('ADMIN_ONLY');
        expect(res.code, name).not.toBe('AUTH_REQUIRED');
      }
    }
  });

  it('never bootstraps an owner from public endpoints and disables setup by default', async () => {
    const first = await invoke(E.getDashboard, {}, ctxFor(OWNER, { username: 'founder' }));
    expect(first.ok).toBe(false);
    expect(first.code).toBe('ADMIN_ONLY');
    expect(await db.select().from(admins).all()).toHaveLength(0);

    const setup = await invoke(E.initializeOwner, {}, ctxFor(OWNER, { username: 'founder' }));
    expect(setup.ok).toBe(false);
    expect(setup.code).toBe('SETUP_DISABLED');
    expect(await db.select().from(admins).all()).toHaveLength(0);
    expect(await db.select().from(activityLogs).all()).toHaveLength(0);
  });

  it('initializes exactly the configured owner when no admins exist and refuses everyone else', async () => {
    ownerInitConfig.initialOwnerTelegramId = OWNER;

    // A different verified user cannot claim ownership even though admins is empty.
    const wrongUser = await invoke(E.initializeOwner, {}, ctxFor(OTHER));
    expect(wrongUser.ok).toBe(false);
    expect(wrongUser.code).toBe('ADMIN_ONLY');
    expect(await db.select().from(admins).all()).toHaveLength(0);

    // Public endpoints still do not auto-create the owner.
    expect((await invoke(E.getDashboard, {}, ctxFor(OWNER))).code).toBe('ADMIN_ONLY');

    const initialized = await invoke(E.initializeOwner, {}, ctxFor(OWNER, { username: 'founder' }));
    expect(initialized.ok).toBe(true);
    expect(initialized.data.initialized).toBe(true);
    expect(initialized.data.viewer).toMatchObject({ telegramId: OWNER, role: 'owner', isOwner: true, username: 'founder' });

    const ownerRows = await db.select().from(admins).all();
    expect(ownerRows).toHaveLength(1);
    expect(ownerRows[0]).toMatchObject({ telegramId: OWNER, role: 'owner', status: 'active' });

    const claim = await db.select().from(settingsTable).where(eq(settingsTable.settingKey, 'bootstrap:owner')).get();
    expect(JSON.parse(claim.settingValue)).toEqual({ telegramId: OWNER });

    const acts = await db.select().from(activityLogs).all();
    expect(acts.some((a) => a.action === 'owner.bootstrap' && a.adminId === ownerRows[0].id)).toBe(true);

    // Setup cannot be replayed and other callers remain blocked.
    const replay = await invoke(E.initializeOwner, {}, ctxFor(OWNER));
    expect(replay.ok).toBe(false);
    expect(replay.code).toBe('SETUP_COMPLETED');
    const second = await invoke(E.getDashboard, {}, ctxFor(OTHER));
    expect(second.ok).toBe(false);
    expect(second.code).toBe('ADMIN_ONLY');

    // The initialized owner can use owner-only endpoints and read the dashboard.
    const again = await invoke(E.getDashboard, {}, ctxFor(OWNER));
    expect(again.ok).toBe(true);
    const manage = await invoke(E.manageAdmins, { action: 'list' }, ctxFor(OWNER));
    expect(manage.ok).toBe(true);

    // Even with the config set, setup is closed once any admin exists.
    await db.delete(admins).run();
    await seedAdmin({ telegramId: ADMIN, role: 'admin' });
    const completed = await invoke(E.initializeOwner, {}, ctxFor(OWNER));
    expect(completed.ok).toBe(false);
    expect(completed.code).toBe('SETUP_COMPLETED');
    expect(await db.select().from(admins).all()).toHaveLength(1);
  });
});

describe('pagination and filters', () => {
  async function seedMany(n, extra = {}) {
    const created = [];
    for (let i = 0; i < n; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      created.push(await seedContent({
        title: `Item ${i}`,
        createdAt: new Date(Date.now() - (n - i) * 1000),
        ...extra,
      }));
    }
    return created;
  }

  it('applies the default page size of 25 and honors limit/offset', async () => {
    await seedTeam();
    await seedMany(30);

    const def = await invoke(E.getContent, {}, ctxFor(ADMIN));
    expect(def.ok).toBe(true);
    expect(def.data.limit).toBe(25);
    expect(def.data.offset).toBe(0);
    expect(def.data.total).toBe(30);
    expect(def.data.items).toHaveLength(25);
    // Newest first.
    expect(def.data.items[0].title).toBe('Item 29');
    expect(def.data.items[24].title).toBe('Item 5');

    const page2 = await invoke(E.getContent, { limit: 25, offset: 25 }, ctxFor(ADMIN));
    expect(page2.data.items).toHaveLength(5);
    expect(page2.data.items[0].title).toBe('Item 4');
    expect(page2.data.items[4].title).toBe('Item 0');
    expect(page2.data.total).toBe(30);

    const small = await invoke(E.getContent, { limit: 5, offset: 3 }, ctxFor(ADMIN));
    expect(small.data.items.map((x) => x.title)).toEqual(['Item 26', 'Item 25', 'Item 24', 'Item 23', 'Item 22']);
  });

  it('validates limit and offset bounds', async () => {
    await seedTeam();
    for (const bad of [{ limit: 0 }, { limit: 101 }, { limit: 'abc' }, { limit: -1 }, { offset: -5 }, { offset: 'x' }, { limit: 2.5 }]) {
      const res = await invoke(E.getContent, bad, ctxFor(ADMIN));
      expect(res.ok, JSON.stringify(bad)).toBe(false);
      expect(res.code, JSON.stringify(bad)).toBe('INVALID_INPUT');
    }
    const max = await invoke(E.getContent, { limit: '100' }, ctxFor(ADMIN));
    expect(max.ok).toBe(true);
    expect(max.data.limit).toBe(100);
  });

  it('filters content by status, contentType and search, with matching totals', async () => {
    await seedTeam();
    await seedContent({ title: 'Alpha guide', processingStatus: 'published', contentType: 'website' });
    await seedContent({ title: 'Beta clip', processingStatus: 'failed', contentType: 'video' });
    await seedContent({ title: 'Gamma alpha', description: 'mentions needle', processingStatus: 'published', contentType: 'video' });

    const published = await invoke(E.getContent, { status: 'published' }, ctxFor(ADMIN));
    expect(published.data.total).toBe(2);
    expect(published.data.items.every((i) => i.processingStatus === 'published')).toBe(true);

    const videos = await invoke(E.getContent, { contentType: 'video' }, ctxFor(ADMIN));
    expect(videos.data.total).toBe(2);

    const combined = await invoke(E.getContent, { status: 'published', contentType: 'video' }, ctxFor(ADMIN));
    expect(combined.data.total).toBe(1);
    expect(combined.data.items[0].title).toBe('Gamma alpha');

    const search = await invoke(E.getContent, { search: 'alpha' }, ctxFor(ADMIN));
    expect(search.data.total).toBe(2);

    const descSearch = await invoke(E.getContent, { search: 'needle' }, ctxFor(ADMIN));
    expect(descSearch.data.total).toBe(1);

    const none = await invoke(E.getContent, { status: 'rejected' }, ctxFor(ADMIN));
    expect(none.data.total).toBe(0);
    expect(none.data.items).toEqual([]);

    const bad = await invoke(E.getContent, { status: 'nonsense' }, ctxFor(ADMIN));
    expect(bad.code).toBe('INVALID_INPUT');
  });

  it('lists links and publications with filters and content metadata', async () => {
    await seedTeam();
    const c1 = await seedContent({ title: 'First', processingStatus: 'published' });
    const c2 = await seedContent({ title: 'Second', processingStatus: 'ready' });
    await seedShortLink(c1.id, { shortUrl: 'https://short.example/one' });
    await seedShortLink(c2.id, { shortUrl: 'https://short.example/two', status: 'inactive', providerId: 2 });
    await seedPublication(c1.id, { publicationStatus: 'published', destinationMessageId: '10', publishedAt: new Date() });
    await seedPublication(c2.id, { publicationStatus: 'pending' });

    const links = await invoke(E.getLinks, {}, ctxFor(ADMIN));
    expect(links.ok).toBe(true);
    expect(links.data.total).toBe(2);
    expect(links.data.items.find((l) => l.contentId === c1.id)).toMatchObject({
      shortUrl: 'https://short.example/one', contentTitle: 'First', contentProcessingStatus: 'published',
    });

    const active = await invoke(E.getLinks, { status: 'active' }, ctxFor(ADMIN));
    expect(active.data.total).toBe(1);
    expect(active.data.items[0].contentId).toBe(c1.id);

    const provider2 = await invoke(E.getLinks, { providerId: 2 }, ctxFor(ADMIN));
    expect(provider2.data.total).toBe(1);
    expect(provider2.data.items[0].contentId).toBe(c2.id);

    const search = await invoke(E.getLinks, { search: 'two' }, ctxFor(ADMIN));
    expect(search.data.total).toBe(1);

    expect((await invoke(E.getLinks, { status: 'broken' }, ctxFor(ADMIN))).code).toBe('INVALID_INPUT');
    expect((await invoke(E.getLinks, { providerId: 'x' }, ctxFor(ADMIN))).code).toBe('INVALID_INPUT');

    const pubs = await invoke(E.getPublications, {}, ctxFor(ADMIN));
    expect(pubs.data.total).toBe(2);
    expect(pubs.data.items[0]).toMatchObject({ publicationStatus: 'pending', contentTitle: 'Second' });
    const publishedPubs = await invoke(E.getPublications, { status: 'published' }, ctxFor(ADMIN));
    expect(publishedPubs.data.total).toBe(1);
    expect(publishedPubs.data.items[0]).toMatchObject({ contentTitle: 'First', destinationMessageId: '10' });
    expect((await invoke(E.getPublications, { status: 'x' }, ctxFor(ADMIN))).code).toBe('INVALID_INPUT');
  });

  it('orders publications by creation timestamp then ID for stable pagination', async () => {
    await seedTeam();
    const t1 = new Date('2026-12-01T10:00:00.000Z');
    const t2 = new Date('2026-12-02T10:00:00.000Z');
    const t3 = new Date('2026-12-03T10:00:00.000Z');
    const c1 = await seedContent({ title: 'Oldest' });
    const c2 = await seedContent({ title: 'Tie A' });
    const c3 = await seedContent({ title: 'Tie B' });
    const c4 = await seedContent({ title: 'Newest' });
    const p1 = await seedPublication(c1.id, { createdAt: t1 });
    const p2 = await seedPublication(c2.id, { createdAt: t2 });
    const p3 = await seedPublication(c3.id, { createdAt: t2 });
    const p4 = await seedPublication(c4.id, { createdAt: t3 });

    const page1 = await invoke(E.getPublications, { limit: 2, offset: 0 }, ctxFor(ADMIN));
    expect(page1.ok).toBe(true);
    expect(page1.data.items.map((item) => item.id)).toEqual([p4.id, p3.id]);
    expect(page1.data.items[0].createdAt).toBe(t3.toISOString());

    const page2 = await invoke(E.getPublications, { limit: 2, offset: 2 }, ctxFor(ADMIN));
    expect(page2.ok).toBe(true);
    expect(page2.data.items.map((item) => item.id)).toEqual([p2.id, p1.id]);

    const repeat = await invoke(E.getPublications, { limit: 2, offset: 0 }, ctxFor(ADMIN));
    expect(repeat.data.items.map((item) => item.id)).toEqual([p4.id, p3.id]);
  });
});

describe('dashboard and analytics aggregates', () => {
  it('returns accurate counts from stored rows only', async () => {
    await seedTeam();
    const old = new Date(Date.now() - 40 * 24 * 3600 * 1000);
    await seedContent({ processingStatus: 'published', title: 'Pub1', createdAt: old });
    const pub2 = await seedContent({ processingStatus: 'published', title: 'Pub2' });
    await seedContent({ processingStatus: 'failed', title: 'Fail1' });
    await seedContent({ processingStatus: 'rejected', title: 'Rej1' });
    await seedContent({ processingStatus: 'ready', title: 'Ready1' });
    await seedContent({ processingStatus: 'provider_pending', title: 'PP1' });
    await seedContent({ processingStatus: 'retry_wait', title: 'RW1' });
    await seedShortLink(pub2.id);
    await seedPublication(pub2.id, { publicationStatus: 'published', publishedAt: new Date() });
    const pp = await seedContent({ processingStatus: 'failed', lastError: 'x', createdAt: old });
    await seedPublication(pp.id, { publicationStatus: 'unknown_needs_reconciliation', attempts: 1 });
    await logActivity({ adminId: 1, action: 'manual.note', targetType: 'test', targetId: '1' });

    const dash = await invoke(E.getDashboard, {}, ctxFor(ADMIN));
    expect(dash.ok).toBe(true);
    const d = dash.data;
    expect(d.viewer).toMatchObject({ telegramId: ADMIN, role: 'admin', isOwner: false });
    expect(d.counts).toEqual({
      totalContent: 8,
      linksGenerated: 1,
      published: 2,
      pending: 3, // ready + provider_pending + retry_wait
      failed: 2,
      rejected: 1,
      retryWait: 1,
      unknownPublication: 1,
    });
    expect(d.processingSummary.find((s) => s.status === 'published').count).toBe(2);
    expect(d.processingSummary.find((s) => s.status === 'provider_pending').count).toBe(1);
    expect(d.recentContent).toHaveLength(5);
    expect(d.recentActivity.some((a) => a.action === 'manual.note')).toBe(true);
    // The dashboard seeds/reads provider metadata, so both defaults appear,
    // but none is usable (unverified adapters, no credentials).
    expect(d.providers.total).toBe(2);
    expect(d.providers.readyCount).toBe(0);
    expect(d.providers.items.every((p) => p.usable === false)).toBe(true);
    expect(d.earnings.available).toBe(false);
    expect(d.generatedAt).toBeTruthy();

    const analytics = await invoke(E.getAnalytics, { range: 'daily' }, ctxFor(ADMIN));
    expect(analytics.ok).toBe(true);
    const a = analytics.data;
    expect(a.range).toBe('daily');
    expect(a.totals).toMatchObject({
      totalContent: 8, linksGenerated: 1, published: 2, failed: 2, rejected: 1, pending: 3, unknownPublications: 1,
    });
    expect(a.activity.submissions).toBe(6); // 6 created today; 2 seeded 40 days ago
    expect(a.activity.linksGenerated).toBe(1);
    expect(a.activity.published).toBe(1);
    expect(a.activity.failed).toBe(2); // updatedAt is recent for both failed rows
    expect(a.activity.rejected).toBe(1);
    expect(a.providerMetrics.available).toBe(false);
    expect(a.lastEarningsSyncAt).toBeNull();
    expect((await invoke(E.getAnalytics, { range: 'sometimes' }, ctxFor(ADMIN))).code).toBe('INVALID_INPUT');

    // Weekly window includes the older rows.
    const weekly = await invoke(E.getAnalytics, { range: 'weekly' }, ctxFor(ADMIN));
    expect(weekly.data.activity.submissions).toBe(6);
  });
});

describe('content details and retry', () => {
  it('returns content, media, link, publication, tasks, redacted errors and retry guidance', async () => {
    await seedTeam();
    const c = await seedContent({
      title: 'Details',
      processingStatus: 'failed',
      lastError: 'TELEGRAM_API_ERROR: failed with token 123456789:AAFakeTokenValueThatIsLongEnough12345',
    });
    await seedMedia(c.id, { mediaType: 'photo', telegramFileId: 'file_details' });
    await seedShortLink(c.id, { shortUrl: 'https://short.example/details' });
    await seedPublication(c.id, { publicationStatus: 'failed', attempts: 1, lastError: 'TELEGRAM_API_ERROR: boom' });
    await seedTaskRecord({ contentId: c.id, taskType: 'publishContent', taskStatus: 'failed', attempts: 1 });
    await logError({ module: 'task.publishContent', code: 'TELEGRAM_API_ERROR', message: 'failure api_key=SECRETKEY123', contentId: c.id });

    const res = await invoke(E.getContentDetails, { contentId: c.id }, ctxFor(ADMIN));
    expect(res.ok).toBe(true);
    const d = res.data;
    expect(d.content).toMatchObject({ id: c.id, title: 'Details', processingStatus: 'failed' });
    expect(d.content.lastError).not.toContain('AAFakeTokenValueThatIsLongEnough12345');
    expect(d.content.lastError).toContain('[redacted-token]');
    expect(d.media).toMatchObject({ mediaType: 'photo', telegramFileId: 'file_details' });
    expect(d.shortLinks).toHaveLength(1);
    expect(d.shortLinks[0]).toMatchObject({ shortUrl: 'https://short.example/details', originalUrl: 'https://example.com/article' });
    expect(d.publication).toMatchObject({ publicationStatus: 'failed', attempts: 1 });
    expect(d.tasks).toHaveLength(1);
    expect(d.errors).toHaveLength(1);
    expect(d.errors[0].errorMessage).not.toContain('SECRETKEY123');
    expect(d.errors[0]).toMatchObject({ module: 'task.publishContent', errorCode: 'TELEGRAM_API_ERROR', contentId: c.id });
    expect(d.retryInfo).toMatchObject({ canRetry: true, requiresReconciliation: false });

    // Publishing state: canRetry false while in progress.
    await db.update(publications).set({ publicationStatus: 'publishing' }).where(eq(publications.contentId, c.id)).run();
    await db.update(contentTable).set({ processingStatus: 'publishing' }).where(eq(contentTable.id, c.id)).run();
    const inProgress = await invoke(E.getContentDetails, { contentId: c.id }, ctxFor(ADMIN));
    expect(inProgress.data.retryInfo).toMatchObject({ canRetry: false, reason: 'IN_PROGRESS' });

    // Unknown outcome requires reconciliation.
    await db.update(publications).set({ publicationStatus: 'unknown_needs_reconciliation' }).where(eq(publications.contentId, c.id)).run();
    await db.update(contentTable).set({ processingStatus: 'failed' }).where(eq(contentTable.id, c.id)).run();
    const unknown = await invoke(E.getContentDetails, { contentId: c.id }, ctxFor(ADMIN));
    expect(unknown.data.retryInfo).toMatchObject({ canRetry: true, requiresReconciliation: true, reason: 'UNKNOWN_NEEDS_RECONCILIATION' });

    expect((await invoke(E.getContentDetails, { contentId: 999999 }, ctxFor(ADMIN))).code).toBe('CONTENT_NOT_FOUND');
    expect((await invoke(E.getContentDetails, {}, ctxFor(ADMIN))).code).toBe('INVALID_INPUT');
    expect((await invoke(E.getContentDetails, { contentId: 'x' }, ctxFor(ADMIN))).code).toBe('INVALID_INPUT');
  });

  it('handles every retryContent state explicitly', async () => {
    await seedTeam();
    expect((await invoke(E.retryContent, { contentId: 424242 }, ctxFor(ADMIN))).code).toBe('CONTENT_NOT_FOUND');
    expect((await invoke(E.retryContent, {}, ctxFor(ADMIN))).code).toBe('INVALID_INPUT');

    const published = await seedContent({ processingStatus: 'published' });
    await seedPublication(published.id, { publicationStatus: 'published' });
    expect((await invoke(E.retryContent, { contentId: published.id }, ctxFor(ADMIN))).code).toBe('ALREADY_PUBLISHED');

    const rejected = await seedContent({ processingStatus: 'rejected' });
    expect((await invoke(E.retryContent, { contentId: rejected.id }, ctxFor(ADMIN))).code).toBe('INVALID_INPUT');

    const publishing = await seedContent({ processingStatus: 'publishing' });
    await seedPublication(publishing.id, { publicationStatus: 'publishing', attempts: 1 });
    expect((await invoke(E.retryContent, { contentId: publishing.id }, ctxFor(ADMIN))).code).toBe('INVALID_INPUT');
    expect((await getTaskRecordCount(publishing.id))).toBe(0);
  });

  it('re-queues publishContent immediately when an active short link exists', async () => {
    await seedTeam();
    const c = await seedContent({ processingStatus: 'failed', lastError: 'TELEGRAM_API_ERROR: old' });
    await seedPublication(c.id, { publicationStatus: 'failed', attempts: 2, destinationMessageId: '55', destinationGroupId: DEST, lastError: 'x' });
    await seedShortLink(c.id);

    const res = await invoke(E.retryContent, { contentId: c.id }, ctxFor(ADMIN));
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ queued: true, stage: 'publish', contentId: c.id, processingStatus: 'ready', publicationStatus: 'pending' });
    const pub = await getPublication(c.id);
    expect(pub).toMatchObject({ publicationStatus: 'pending', attempts: 0, destinationMessageId: null, destinationGroupId: null, lastError: null, publishedAt: null });
    const row = await getContent(c.id);
    expect(row).toMatchObject({ processingStatus: 'ready', lastError: null });
    const enq = mockState.enqueued.filter((e) => e.name === 'publishContent');
    expect(enq).toHaveLength(1);
    expect(enq[0].input).toEqual({ contentId: c.id, taskRecordId: res.data.taskRecordId });
  });

  it('re-queues processContent when no short link exists yet', async () => {
    await seedTeam();
    const c = await seedContent({ processingStatus: 'failed', lastError: 'x' });
    await seedPublication(c.id, { publicationStatus: 'failed', attempts: 2 });

    const res = await invoke(E.retryContent, { contentId: c.id }, ctxFor(ADMIN));
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ queued: true, stage: 'process', processingStatus: 'received', publicationStatus: 'pending' });
    expect((await getContent(c.id)).processingStatus).toBe('received');
    const enq = mockState.enqueued.filter((e) => e.name === 'processContent');
    expect(enq).toHaveLength(1);
    expect(enq[0].input).toEqual({ contentId: c.id, taskRecordId: res.data.taskRecordId });
  });

  it('gates unknown publications behind confirmReconciliation and reports TASK_QUEUE_ERROR after saving state', async () => {
    await seedTeam();
    const c = await seedContent({ processingStatus: 'failed' });
    await seedPublication(c.id, { publicationStatus: 'unknown_needs_reconciliation', attempts: 1 });
    await seedShortLink(c.id);

    const gated = await invoke(E.retryContent, { contentId: c.id }, ctxFor(ADMIN));
    expect(gated.code).toBe('PUBLICATION_RECONCILIATION_REQUIRED');
    expect((await getPublication(c.id)).publicationStatus).toBe('unknown_needs_reconciliation');
    expect(mockState.enqueued).toHaveLength(0);

    failNextEnqueues(1);
    const failedQueue = await invoke(E.retryContent, { contentId: c.id, confirmReconciliation: true }, ctxFor(ADMIN));
    expect(failedQueue.ok).toBe(false);
    expect(failedQueue.code).toBe('TASK_QUEUE_ERROR');
    // State was saved before the enqueue attempt failed.
    expect((await getPublication(c.id)).publicationStatus).toBe('pending');
    expect((await getContent(c.id)).processingStatus).toBe('ready');
    expect(mockState.enqueued).toHaveLength(0);

    const retried = await invoke(E.retryContent, { contentId: c.id, confirmReconciliation: 'true' }, ctxFor(ADMIN));
    expect(retried.ok).toBe(true);
    expect(retried.data.queued).toBe(true);
  });
});

async function getTaskRecordCount(contentId) {
  const rows = await db.select().from(taskRecords).where(eq(taskRecords.contentId, contentId)).all();
  return rows.length;
}

describe('groups endpoints', () => {
  function mockChats(types) {
    onApi('getChat', async (params) => {
      const chatId = String(params.chat_id);
      const type = types[chatId];
      if (!type) throw new Error('Bad Request: chat not found');
      const title = type === 'channel' ? 'Destination Channel' : 'Source Group';
      return { id: Number(chatId), type, title };
    });
  }

  it('lists groups with limits and allows owner to create/update', async () => {
    await seedTeam();
    await seedGroup({ telegramGroupId: SOURCE, groupType: 'source', status: 'active', groupName: 'Source' });
    mockChats({ [SOURCE]: 'supergroup', [DEST]: 'channel', '-1003333333333': 'supergroup' });

    const list = await invoke(E.getGroups, {}, ctxFor(ADMIN));
    expect(list.ok).toBe(true);
    expect(list.data.groups).toHaveLength(1);
    expect(list.data.groups[0]).toMatchObject({ telegramGroupId: SOURCE, groupType: 'source', status: 'active', groupName: 'Source' });
    expect(list.data.limits).toEqual({ maxActiveSourceGroups: 1, maxActiveDestinationGroups: 1 });

    const created = await invoke(E.saveGroup, {
      telegramGroupId: DEST, groupType: 'destination', groupName: 'Dest', status: 'active',
    }, ctxFor(OWNER));
    expect(created.ok).toBe(true);
    expect(created.data.group).toMatchObject({ telegramGroupId: DEST, groupType: 'destination', groupName: 'Dest', status: 'active' });
    expect(created.data.check).toMatchObject({ ok: true, chatType: 'channel', chatTitle: 'Destination Channel', error: null });
    expect(created.data.check.checkedAt).toBeTruthy();

    const acts = await db.select().from(activityLogs).all();
    expect(acts.some((a) => a.action === 'group.save' && a.targetId === String(created.data.group.id))).toBe(true);

    // A second active source keeps only one active per type.
    const secondSource = await invoke(E.saveGroup, { telegramGroupId: '-1003333333333', groupType: 'source' }, ctxFor(OWNER));
    expect(secondSource.ok).toBe(true);
    const allGroups = await db.select().from(groups).all();
    const activeSources = allGroups.filter((g) => g.groupType === 'source' && g.status === 'active');
    expect(activeSources).toHaveLength(1);
    expect(activeSources[0].telegramGroupId).toBe('-1003333333333');
    const oldGroup = allGroups.find((g) => g.telegramGroupId === SOURCE);
    expect(oldGroup.status).toBe('inactive');
  });

  it('validates inputs and type conflicts', async () => {
    await seedTeam();
    await seedGroup({ telegramGroupId: SOURCE, groupType: 'source' });
    mockChats({ [SOURCE]: 'supergroup', [DEST]: 'channel' });

    const cases = [
      [{ groupType: 'source' }, 'telegramGroupId'],
      [{ telegramGroupId: '12345', groupType: 'source' }, 'telegramGroupId'],
      [{ telegramGroupId: '-123', groupType: 'source' }, 'telegramGroupId'],
      [{ telegramGroupId: '-1004444444444', groupType: 'other' }, 'groupType'],
      [{ telegramGroupId: '-1004444444444', groupType: 'destination', status: 'paused' }, 'status'],
      [{ telegramGroupId: '-1004444444444', groupType: 'destination', groupName: 'x'.repeat(129) }, 'groupName'],
      [{ id: 999999, telegramGroupId: '-1004444444444', groupType: 'destination' }, 'Group not found'],
      [{ id: 'abc', telegramGroupId: '-1004444444444', groupType: 'destination' }, 'id'],
    ];
    for (const [input, fragment] of cases) {
      const res = await invoke(E.saveGroup, input, ctxFor(OWNER));
      expect(res.ok, JSON.stringify(input)).toBe(false);
      expect(res.code, JSON.stringify(input)).toBe('INVALID_INPUT');
      expect(res.message, JSON.stringify(input)).toContain(fragment);
    }

    const conflict = await invoke(E.saveGroup, { telegramGroupId: SOURCE, groupType: 'destination' }, ctxFor(OWNER));
    expect(conflict.code).toBe('INVALID_INPUT');
    expect(conflict.message).toContain('already configured as a source group');

    // Same chat + same type updates the existing row rather than duplicating.
    const updated = await invoke(E.saveGroup, { telegramGroupId: SOURCE, groupType: 'source', groupName: 'Renamed' }, ctxFor(OWNER));
    expect(updated.ok).toBe(true);
    expect(updated.data.group).toMatchObject({ telegramGroupId: SOURCE, groupName: 'Renamed' });
    const rows = await db.select().from(groups).all();
    expect(rows).toHaveLength(1);
  });

  it('testConnection calls getChat, records lastCheckedAt and logs group.test', async () => {
    await seedTeam();
    onApi('getChat', async (params) => {
      expect(params.chat_id).toBe(DEST);
      return { id: 1, type: 'channel', title: 'Destination Channel' };
    });
    const res = await invoke(E.saveGroup, { telegramGroupId: DEST, groupType: 'destination', testConnection: true }, ctxFor(OWNER));
    expect(res.ok).toBe(true);
    expect(res.data.check).toMatchObject({ ok: true, chatType: 'channel', chatTitle: 'Destination Channel', error: null });
    expect(res.data.check.checkedAt).toBeTruthy();
    const row = await db.select().from(groups).where(eq(groups.id, res.data.group.id)).get();
    expect(row.lastCheckedAt).toBeInstanceOf(Date);
    const acts = await db.select().from(activityLogs).all();
    expect(acts.some((a) => a.action === 'group.test')).toBe(true);

    // getChat failure rejects the save and never leaks token-like details.
    onApi('getChat', async () => { throw new Error('Bad Request: chat not found token 123456789:AAFakeTokenValueThatIsLongEnough12345'); });
    const before = await db.$count(groups);
    const failed = await invoke(E.saveGroup, { telegramGroupId: '-1005555555555', groupType: 'destination', testConnection: true }, ctxFor(OWNER));
    expect(failed.ok).toBe(false);
    expect(failed.code).toBe('INVALID_INPUT');
    expect(failed.message).not.toContain('AAFakeTokenValueThatIsLongEnough12345');
    expect(await db.$count(groups)).toBe(before);
  });

  it('rejects non-owner admins from saving groups', async () => {
    await seedTeam();
    const res = await invoke(E.saveGroup, { telegramGroupId: DEST, groupType: 'destination' }, ctxFor(ADMIN));
    expect(res.code).toBe('OWNER_ONLY');
  });
});

describe('logs endpoint', () => {
  it('lists activity logs with admin info and action filter', async () => {
    await seedTeam();
    const owner = await db.select().from(admins).where(eq(admins.telegramId, OWNER)).get();
    await logActivity({ adminId: owner.id, action: 'group.save', targetType: 'group', targetId: '1' });
    await logActivity({ adminId: owner.id, action: 'settings.update', targetType: 'settings', targetId: 'x' });
    await logActivity({ adminId: null, action: 'system.note', targetType: null, targetId: null });

    const all = await invoke(E.getLogs, {}, ctxFor(ADMIN));
    expect(all.ok).toBe(true);
    expect(all.data.kind).toBe('activity');
    expect(all.data.total).toBe(3);
    expect(all.data.limit).toBe(25);
    expect(all.data.items.some((i) => i.action === 'group.save' && i.admin && i.admin.telegramId === OWNER)).toBe(true);
    expect(all.data.items.some((i) => i.action === 'system.note' && i.admin === null)).toBe(true);

    const filtered = await invoke(E.getLogs, { kind: 'activity', action: 'group.save' }, ctxFor(ADMIN));
    expect(filtered.data.total).toBe(1);
    expect(filtered.data.items[0].targetId).toBe('1');

    const paged = await invoke(E.getLogs, { limit: 1, offset: 1 }, ctxFor(ADMIN));
    expect(paged.data.items).toHaveLength(1);
    expect(paged.data.total).toBe(3);
  });

  it('lists error logs with module, errorCode and contentId filters', async () => {
    await seedTeam();
    await logError({ module: 'task.publishContent', code: 'TELEGRAM_API_ERROR', message: 'send failed' });
    await logError({ module: 'task.publishContent', code: 'TELEGRAM_API_ERROR', message: 'send failed 2', contentId: 42 });
    await logError({ module: 'task.generateShortLink', code: 'PROVIDER_API_ERROR', message: 'provider failed', contentId: 42 });

    const all = await invoke(E.getLogs, { kind: 'error' }, ctxFor(ADMIN));
    expect(all.ok).toBe(true);
    expect(all.data.kind).toBe('error');
    expect(all.data.total).toBe(3);

    const byModule = await invoke(E.getLogs, { kind: 'error', module: 'task.publishContent' }, ctxFor(ADMIN));
    expect(byModule.data.total).toBe(2);

    const byCode = await invoke(E.getLogs, { kind: 'error', errorCode: 'PROVIDER_API_ERROR' }, ctxFor(ADMIN));
    expect(byCode.data.total).toBe(1);

    const byContent = await invoke(E.getLogs, { kind: 'error', contentId: 42 }, ctxFor(ADMIN));
    expect(byContent.data.total).toBe(2);

    const combined = await invoke(E.getLogs, { kind: 'error', contentId: 42, errorCode: 'TELEGRAM_API_ERROR' }, ctxFor(ADMIN));
    expect(combined.data.total).toBe(1);
    expect(combined.data.items[0].errorMessage).toBe('send failed 2');

    expect((await invoke(E.getLogs, { kind: 'nope' }, ctxFor(ADMIN))).code).toBe('INVALID_INPUT');
    expect((await invoke(E.getLogs, { kind: 'error', contentId: 'bad' }, ctxFor(ADMIN))).code).toBe('INVALID_INPUT');
  });
});

describe('manageAdmins', () => {
  it('lists, adds, disables and enables administrators with activity logs', async () => {
    await seedTeam();

    const listed = await invoke(E.manageAdmins, { action: 'list' }, ctxFor(OWNER));
    expect(listed.ok).toBe(true);
    expect(listed.data.admins.map((a) => a.telegramId).sort()).toEqual([OWNER, ADMIN].sort());
    expect(listed.data.viewer).toMatchObject({ telegramId: OWNER, role: 'owner', isOwner: true });

    const added = await invoke(E.manageAdmins, { action: 'add', telegramId: OTHER, role: 'admin', username: '@helper' }, ctxFor(OWNER));
    expect(added.ok).toBe(true);
    expect(added.data.admin).toMatchObject({ telegramId: OTHER, role: 'admin', status: 'active', username: 'helper' });

    const dup = await invoke(E.manageAdmins, { action: 'add', telegramId: OTHER }, ctxFor(OWNER));
    expect(dup.code).toBe('INVALID_INPUT');
    expect(dup.message).toContain('already an administrator');

    const disabled = await invoke(E.manageAdmins, { action: 'disable', telegramId: OTHER }, ctxFor(OWNER));
    expect(disabled.ok).toBe(true);
    expect(disabled.data.admin.status).toBe('disabled');
    // The disabled admin is now rejected by the auth layer.
    expect((await invoke(E.getDashboard, {}, ctxFor(OTHER))).code).toBe('ADMIN_ONLY');

    const readd = await invoke(E.manageAdmins, { action: 'add', telegramId: OTHER }, ctxFor(OWNER));
    expect(readd.code).toBe('INVALID_INPUT');
    expect(readd.message).toContain('disabled');

    const enabled = await invoke(E.manageAdmins, { action: 'enable', telegramId: OTHER, username: '@helper2' }, ctxFor(OWNER));
    expect(enabled.ok).toBe(true);
    expect(enabled.data.admin).toMatchObject({ status: 'active', username: 'helper2' });
    expect((await invoke(E.getDashboard, {}, ctxFor(OTHER))).ok).toBe(true);

    const acts = await db.select().from(activityLogs).all();
    for (const action of ['admin.add', 'admin.disable', 'admin.enable']) {
      expect(acts.some((a) => a.action === action), action).toBe(true);
    }
  });

  it('guards self-disable, last-owner disable and validates input', async () => {
    await seedTeam();

    const self = await invoke(E.manageAdmins, { action: 'disable', telegramId: OWNER }, ctxFor(OWNER));
    expect(self.code).toBe('INVALID_INPUT');
    expect(self.message).toContain('own account');

    const lastOwner = await invoke(E.manageAdmins, { action: 'disable', telegramId: OWNER }, ctxFor(ADMIN));
    expect(lastOwner.code).toBe('OWNER_ONLY'); // admins cannot manage administrators at all

    // Add a second owner, then the first can be disabled by the second.
    const secondOwner = await invoke(E.manageAdmins, { action: 'add', telegramId: OTHER, role: 'owner' }, ctxFor(OWNER));
    expect(secondOwner.ok).toBe(true);
    const disableFirst = await invoke(E.manageAdmins, { action: 'disable', telegramId: OWNER }, ctxFor(OTHER));
    expect(disableFirst.ok).toBe(true);

    // Now OTHER is the last active owner: cannot disable self, and cannot be
    // left ownerless.
    const last = await invoke(E.manageAdmins, { action: 'disable', telegramId: OTHER }, ctxFor(OTHER));
    expect(last.code).toBe('INVALID_INPUT');

    for (const bad of [
      { action: 'promote' },
      { action: 'add', telegramId: 'abc' },
      { action: 'add', telegramId: OTHER, role: 'superuser' },
      { action: 'disable' },
      { action: 'enable', telegramId: '999999' },
      { action: 'disable', telegramId: '999999' },
    ]) {
      const res = await invoke(E.manageAdmins, bad, ctxFor(OTHER));
      expect(res.ok, JSON.stringify(bad)).toBe(false);
      expect(res.code, JSON.stringify(bad)).toBe('INVALID_INPUT');
    }

    // A disabled administrator is rejected before any role check.
    const activeEnable = await invoke(E.manageAdmins, { action: 'enable', telegramId: OTHER }, ctxFor(OWNER));
    expect(activeEnable.code).toBe('ADMIN_ONLY');
    const activeEnableFromOther = await invoke(E.manageAdmins, { action: 'enable', telegramId: OTHER }, ctxFor(OTHER));
    expect(activeEnableFromOther.code).toBe('INVALID_INPUT');
  });

  it('refuses admin-role callers entirely', async () => {
    await seedTeam();
    const res = await invoke(E.manageAdmins, { action: 'list' }, ctxFor(ADMIN));
    expect(res.code).toBe('OWNER_ONLY');
  });
});
