// Provider tests (ACCEPTANCE_TESTS §3): defaults disabled, pending/unapproved
// providers blocked, missing credentials block use, invalid responses rejected,
// redacted error logging, owner-only configuration, no secret collection.

import { describe, it, expect, beforeEach } from 'vitest';
import { evaluateProviderEligibility, resolveProviderSelection } from '../tgcloud/lib/providers/selection.js';
import { getAdapter, listAdapters } from '../tgcloud/lib/providers/registry.js';
import { validateProviderLinkResult } from '../tgcloud/lib/providers/response.js';
import { saveProviderRules } from '../tgcloud/lib/providers/rules.js';
import { ensureDefaultProviders, getProviderById } from '../tgcloud/lib/repository.js';
import { getSetting } from '../tgcloud/lib/settings.js';
import generateShortLink from '../tgcloud/tasks/generateShortLink.js';
import {
  providerCredentials, providerEarnings, providerLogs, providers, errorLogs, shortLinks,
} from '../tgcloud/schema.js';
import { asc, eq } from 'sdk/db';
import {
  getProviders, saveProvider, testProvider, setProviderStatus, getEarnings, getAnalytics,
  getSettings, saveSettings,
} from './endpoints.js';
import {
  resetAll, seedAdmin, seedContent, seedPublication, seedShortLink, seedTaskRecord,
  seedProvider, db, mockState, invoke, ctxFor, getContent, listErrorLogs,
} from './helpers.js';

const OWNER = '1001';
const ADMIN = '2002';

beforeEach(() => {
  resetAll();
});

async function seedAdminOnly(role = 'owner') {
  await seedAdmin({ telegramId: role === 'owner' ? OWNER : ADMIN, role });
  if (role === 'owner') await seedAdmin({ telegramId: ADMIN, role: 'admin' });
  else await seedAdmin({ telegramId: OWNER, role: 'owner' });
}

describe('provider defaults and fail-closed eligibility', () => {
  it('seeds GPLinks and ShrinkMe disabled and pending; credentials missing', async () => {
    await ensureDefaultProviders();
    const rows = await db.select().from(providers).orderBy(asc(providers.id)).all();
    expect(rows.map((r) => [r.providerName, r.enabled, r.approvalStatus])).toEqual([
      ['gplinks', false, 'pending'],
      ['shrinkme', false, 'pending'],
    ]);
    const creds = await db.select().from(providerCredentials).all();
    expect(creds).toHaveLength(2);
    for (const cred of creds) {
      expect(cred.credentialStatus).toBe('missing');
      expect(cred.secretReference).toBeNull();
    }
  });

  it('ensureDefaultProviders is idempotent', async () => {
    await ensureDefaultProviders();
    await ensureDefaultProviders();
    expect(await db.$count(providers)).toBe(2);
    expect(await db.$count(providerCredentials)).toBe(2);
  });

  it('all built-in adapters are registered and implemented with reporting/automatic selection disabled', () => {
    const adapters = listAdapters();
    expect(adapters.length).toBe(2);
    for (const a of adapters) {
      expect(a.verified).toBe(true);
      expect(a.verificationStatus).toBe('verified');
      expect(a.allowAutomaticSelection).toBe(false);
      expect(a.supportsReporting).toBe(false);
    }
  });

  it('built-in adapter methods fail closed without a stored credential and never call fetch', async () => {
    for (const id of ['gplinks', 'shrinkme']) {
      const adapter = getAdapter(id);
      await expect(adapter.createShortLink({ originalUrl: 'https://example.com', requestId: 'req-test' }))
        .rejects.toMatchObject({ code: 'PROVIDER_CREDENTIALS_UNAVAILABLE' });
      await expect(adapter.validateConfiguration({})).rejects.toMatchObject({ code: 'PROVIDER_CREDENTIALS_UNAVAILABLE' });
      await expect(adapter.getReport({})).rejects.toMatchObject({ code: 'PROVIDER_API_ERROR' });
    }
    expect(mockState.fetchCalls).toHaveLength(0);
    expect(getAdapter('unknown')).toBeNull();
  });

  it('evaluateProviderEligibility fails closed step by step', () => {
    expect(evaluateProviderEligibility(null, null)).toMatchObject({ eligible: false, code: 'PROVIDER_DISABLED' });
    expect(evaluateProviderEligibility({ adapterName: 'nope', approvalStatus: 'approved', enabled: true }, null).code).toBe('PROVIDER_NOT_APPROVED');
    expect(evaluateProviderEligibility({ adapterName: 'gplinks', approvalStatus: 'pending', enabled: true }, null).code).toBe('PROVIDER_NOT_APPROVED');
    const verifiedCredential = { credentialStatus: 'verified', secretReference: 'kv:provider:gplinks:api_token' };
    expect(evaluateProviderEligibility({ adapterName: 'gplinks', approvalStatus: 'approved', enabled: true }, null)).toMatchObject({ eligible: false, code: 'PROVIDER_CREDENTIALS_UNAVAILABLE' });
    expect(evaluateProviderEligibility({ adapterName: 'gplinks', approvalStatus: 'approved', enabled: false }, verifiedCredential)).toMatchObject({ eligible: false, code: 'PROVIDER_DISABLED' });
    expect(evaluateProviderEligibility({ adapterName: 'gplinks', approvalStatus: 'approved', enabled: true }, verifiedCredential)).toMatchObject({ eligible: true });
  });

  it('resolveProviderSelection fails closed in manual and automatic modes', async () => {
    // No providers at all.
    const none = await resolveProviderSelection();
    expect(none.ok).toBe(false);
    expect(none.code).toBe('PROVIDER_DISABLED');

    await ensureDefaultProviders();
    const manualNoDefault = await resolveProviderSelection();
    expect(manualNoDefault.ok).toBe(false);
    expect(manualNoDefault.code).toBe('PROVIDER_DISABLED');

    const gplinks = await getProviderById(1);
    await saveProviderRules({ selectionMode: 'manual', defaultProviderId: gplinks.id });
    const pendingChosen = await resolveProviderSelection();
    expect(pendingChosen.ok).toBe(false);
    expect(pendingChosen.code).toBe('PROVIDER_NOT_APPROVED');

    await db.update(providers).set({ approvalStatus: 'approved' }).where(eq(providers.id, gplinks.id)).run();
    const missingCredential = await resolveProviderSelection();
    expect(missingCredential.ok).toBe(false);
    expect(missingCredential.code).toBe('PROVIDER_CREDENTIALS_UNAVAILABLE');

    await saveProviderRules({ selectionMode: 'automatic', defaultProviderId: null });
    const automatic = await resolveProviderSelection();
    expect(automatic.ok).toBe(false);
    // Lower selectionPriority is considered first: gplinks (10, approved but
    // no verified credential) precedes shrinkme (20, pending).
    expect(automatic.code).toBe('PROVIDER_CREDENTIALS_UNAVAILABLE');

    // Verify single mode honors defaultProviderId.
    await saveProviderRules({ selectionMode: 'single', defaultProviderId: 2 });
    const single = await resolveProviderSelection();
    expect(single.ok).toBe(false);
    expect(single.code).toBe('PROVIDER_NOT_APPROVED');
    expect(single.message).toBe('The provider is not approved.');
  });

  it('generateShortLink leaves content provider_pending when no provider is eligible and never stores a link', async () => {
    await seedAdminOnly();
    await ensureDefaultProviders();
    const c = await seedContent({ processingStatus: 'shortening' });
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'generateShortLink', taskStatus: 'queued' });
    await generateShortLink({ contentId: c.id, taskRecordId: rec.id }, { task: { name: 'generateShortLink' } });
    const row = await getContent(c.id);
    expect(row.processingStatus).toBe('provider_pending');
    expect(row.lastError).toContain('PROVIDER_DISABLED');
    expect(mockState.enqueued).toHaveLength(0);
    expect(await db.$count(shortLinks)).toBe(0);
    const logs = await db.select().from(providerLogs).all();
    expect(logs).toHaveLength(0);
  });
});

describe('validateProviderLinkResult — invalid provider responses are rejected', () => {
  it('accepts a well-formed success response and normalizes the link id', () => {
    const ok = validateProviderLinkResult({ success: true, shortUrl: 'https://short.example/abc', providerLinkId: 12345, extra: 'ignored' });
    expect(ok.ok).toBe(true);
    expect(ok.value).toEqual({ shortUrl: 'https://short.example/abc', providerLinkId: '12345' });
    expect(validateProviderLinkResult({ success: true, shortUrl: 'https://short.example/abc' }).value.providerLinkId).toBeNull();
  });

  it('rejects malformed, unsuccessful, mismatched and unsafe responses', () => {
    const bad = [
      null, undefined, 'ok', 42, [],
      {}, { success: false, shortUrl: 'https://short.example/abc' },
      { success: 'true', shortUrl: 'https://short.example/abc' },
      { success: true },
      { success: true, shortUrl: '' },
      { success: true, shortUrl: 123 },
      { success: true, shortUrl: 'javascript:alert(1)' },
      { success: true, shortUrl: 'http://short.example/abc' },
      { success: true, shortUrl: 'https://localhost/abc' },
      { success: true, shortUrl: 'https://127.0.0.1/abc' },
      { success: true, shortUrl: 'https://short.example/abc', requestId: 'other' },
      { success: true, shortUrl: 'https://short.example/abc', providerLinkId: { nested: true } },
    ];
    for (const res of bad) {
      const out = validateProviderLinkResult(res, { requestId: 'req-1' });
      expect(out.ok, JSON.stringify(res)).toBe(false);
      expect(typeof out.message).toBe('string');
    }
    expect(validateProviderLinkResult({ success: true, shortUrl: 'https://short.example/abc', requestId: 'req-1' }, { requestId: 'req-1' }).ok).toBe(true);
  });
});

describe('provider error logging never exposes secrets', () => {
  it('redacts tokens and keys from stored error messages and provider logs carry only codes', async () => {
    const { logError } = await import('../tgcloud/lib/logger.js');
    await logError({
      module: 'task.generateShortLink',
      code: 'PROVIDER_API_ERROR',
      message: 'timeout calling https://api.provider.example/v1?api_key=SUPERSECRETKEY123&x=1 with token 123456789:AAFakeTokenValueThatIsLongEnough12345 Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig password=hunter2',
    });
    const rows = await db.select().from(errorLogs).all();
    expect(rows).toHaveLength(1);
    const text = rows[0].errorMessage;
    expect(text).toContain('timeout calling');
    expect(text).not.toContain('SUPERSECRETKEY123');
    expect(text).not.toContain('AAFakeTokenValueThatIsLongEnough12345');
    expect(text).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(text).not.toContain('hunter2');
    expect(text).toContain('[redacted]');

    const { insertProviderLog } = await import('../tgcloud/lib/repository.js');
    await insertProviderLog({ providerId: 1, contentId: null, requestStatus: 'failed', errorCode: 'PROVIDER_API_ERROR' });
    const logs = await db.select().from(providerLogs).all();
    expect(Object.keys(logs[0]).sort()).toEqual(['contentId', 'createdAt', 'errorCode', 'id', 'providerId', 'requestStatus']);
  });
});

describe('getProviders', () => {
  it('returns providers, adapter metadata, rules and credential-storage status without secrets', async () => {
    await seedAdminOnly();
    const res = await invoke(getProviders, {}, ctxFor(OWNER));
    expect(res.ok).toBe(true);
    const data = res.data;
    expect(data.providers).toHaveLength(2);
    for (const p of data.providers) {
      expect(p.enabled).toBe(false);
      expect(p.approvalStatus).toBe('pending');
      expect(p.credentialStatus).toBe('missing');
      expect(p.usable).toBe(false);
      expect(p.blockReason).toBe('PROVIDER_NOT_APPROVED');
      expect(p.adapterStatus).toBe('verified');
      expect(p).not.toHaveProperty('secretReference');
    }
    expect(data.credentialStorage.available).toBe(true);
    expect(data.credentialStorage.mechanism).toBe('kv');
    expect(data.credentialStorage.message).toContain('persistent kv store');
    expect(data.adapters).toHaveLength(2);
    expect(data.adapters.every((a) => a.verificationStatus === 'verified')).toBe(true);
    expect(data.rules).toEqual({ selectionMode: 'manual', defaultProviderId: null });

    const serialized = JSON.stringify(res.raw);
    expect(serialized).not.toMatch(/secretReference|secret_reference|apiKey|api_key|\"token\"/);
  });

  it('is available to admins as well as owners', async () => {
    await seedAdminOnly('admin');
    const res = await invoke(getProviders, {}, ctxFor(ADMIN));
    expect(res.ok).toBe(true);
  });
});

describe('saveProvider', () => {
  it('is owner-only', async () => {
    await seedAdminOnly('admin');
    const res = await invoke(saveProvider, { providerName: 'x-provider', adapterName: 'gplinks' }, ctxFor(ADMIN));
    expect(res.ok).toBe(false);
    expect(res.code).toBe('OWNER_ONLY');
  });

  it('rejects any credential-like fields', async () => {
    await seedAdminOnly();
    for (const key of ['apiKey', 'api_key', 'token', 'secret', 'password', 'credentials', 'secretReference', 'clientSecret']) {
      const res = await invoke(saveProvider, { providerName: 'custom-provider', adapterName: 'custom', [key]: 'value' }, ctxFor(OWNER));
      expect(res.ok, key).toBe(false);
      expect(res.code, key).toBe('INVALID_INPUT');
      expect(res.message).toContain('Credentials must not be submitted');
    }
    expect(await db.$count(providers)).toBe(0);
  });

  it('validates providerName, adapterName, approvalStatus, selectionPriority and id', async () => {
    await seedAdminOnly();
    const cases = [
      [{ adapterName: 'gplinks' }, 'providerName'],
      [{ providerName: 'Bad Name!', adapterName: 'gplinks' }, 'providerName'],
      [{ providerName: 'custom-provider' }, 'adapterName'],
      [{ providerName: 'custom-provider', adapterName: '1bad' }, 'adapterName'],
      [{ providerName: 'custom-provider', adapterName: 'custom', approvalStatus: 'enabled' }, 'approvalStatus'],
      [{ providerName: 'custom-provider', adapterName: 'custom', selectionPriority: -1 }, 'selectionPriority'],
      [{ providerName: 'custom-provider', adapterName: 'custom', selectionPriority: 'high' }, 'selectionPriority'],
      [{ id: 'abc', providerName: 'custom-provider', adapterName: 'custom' }, 'id'],
      [{ id: 9999, providerName: 'custom-provider', adapterName: 'custom' }, 'Provider not found'],
    ];
    for (const [input, fragment] of cases) {
      const res = await invoke(saveProvider, input, ctxFor(OWNER));
      expect(res.ok, JSON.stringify(input)).toBe(false);
      expect(res.code, JSON.stringify(input)).toBe('INVALID_INPUT');
      expect(res.message).toContain(fragment);
    }
  });

  it('creates provider metadata disabled and records an activity log', async () => {
    await seedAdminOnly();
    const res = await invoke(saveProvider, { providerName: 'custom-provider', adapterName: 'custom', selectionPriority: 30 }, ctxFor(OWNER));
    expect(res.ok).toBe(true);
    const p = res.data.provider;
    expect(p.providerName).toBe('custom-provider');
    expect(p.adapterName).toBe('custom');
    expect(p.enabled).toBe(false);
    expect(p.approvalStatus).toBe('pending');
    expect(p.adapterKnown).toBe(false);
    expect(p.usable).toBe(false);
    expect(p.credentialStatus).toBe('missing');
    // The two seeded default providers plus the new one all get a missing-credentials row.
    expect(await db.$count(providerCredentials)).toBe(3);
    const credRow = await db.select().from(providerCredentials).where(eq(providerCredentials.providerId, p.id)).get();
    expect(credRow).toMatchObject({ credentialStatus: 'missing', secretReference: null });

    const { activityLogs } = await import('../tgcloud/schema.js');
    const acts = await db.select().from(activityLogs).all();
    expect(acts.some((a) => a.action === 'provider.save')).toBe(true);

    const dup = await invoke(saveProvider, { providerName: 'custom-provider', adapterName: 'custom' }, ctxFor(OWNER));
    expect(dup.ok).toBe(false);
    expect(dup.code).toBe('INVALID_INPUT');
  });

  it('refuses to enable an unapproved provider or one without verified credentials', async () => {
    await seedAdminOnly();
    const pending = await invoke(saveProvider, { providerName: 'x1', adapterName: 'gplinks', enabled: true }, ctxFor(OWNER));
    expect(pending.ok).toBe(false);
    expect(pending.code).toBe('PROVIDER_NOT_APPROVED');
    expect(await db.select().from(providers).where(eq(providers.providerName, 'x1')).get()).toBeNull();

    const approved = await invoke(saveProvider, { providerName: 'x2', adapterName: 'gplinks', approvalStatus: 'approved', enabled: true }, ctxFor(OWNER));
    expect(approved.ok).toBe(false);
    expect(approved.code).toBe('PROVIDER_CREDENTIALS_UNAVAILABLE');
    expect(await db.select().from(providers).where(eq(providers.providerName, 'x2')).get()).toBeNull();

    const savedApprovedOff = await invoke(saveProvider, { providerName: 'x3', adapterName: 'gplinks', approvalStatus: 'approved' }, ctxFor(OWNER));
    expect(savedApprovedOff.ok).toBe(true);
    expect(savedApprovedOff.data.provider.enabled).toBe(false);
    expect(savedApprovedOff.data.provider.usable).toBe(false);
  });

  it('auto-disables a previously enabled provider when a metadata change makes it ineligible', async () => {
    await seedAdminOnly();
    // Seed a provider that claims to be enabled; it is still ineligible because
    // it has no verified credential, and saving metadata must fail closed.
    const p = await seedProvider({ providerName: 'legacy', adapterName: 'gplinks', enabled: true, approvalStatus: 'approved' });
    const res = await invoke(saveProvider, { id: p.id, approvalStatus: 'suspended' }, ctxFor(OWNER));
    expect(res.ok).toBe(true);
    expect(res.data.autoDisabled).toBe(true);
    expect(res.data.provider.enabled).toBe(false);
    const row = await db.select().from(providers).where(eq(providers.id, p.id)).get();
    expect(row.enabled).toBe(false);
    expect(row.approvalStatus).toBe('suspended');
  });
});

describe('testProvider & setProviderStatus', () => {
  it('testProvider fails closed without verified credentials, logs the attempt and never calls the network', async () => {
    await seedAdminOnly();
    const list = await invoke(getProviders, {}, ctxFor(OWNER));
    const id = list.data.providers[0].id;

    const res = await invoke(testProvider, { providerId: id }, ctxFor(OWNER));
    expect(res.ok).toBe(false);
    expect(res.code).toBe('PROVIDER_CREDENTIALS_UNAVAILABLE');
    expect(res.message).toContain('not configured');
    expect(mockState.apiCalls).toHaveLength(0);
    expect(mockState.fetchCalls).toHaveLength(0);
    expect(mockState.enqueued).toHaveLength(0);

    const logs = await db.select().from(providerLogs).all();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ providerId: id, requestStatus: 'failed', errorCode: 'PROVIDER_CREDENTIALS_UNAVAILABLE' });

    const bad = await invoke(testProvider, { providerId: 999 }, ctxFor(OWNER));
    expect(bad.code).toBe('INVALID_INPUT');

    const adminRes = await invoke(testProvider, { providerId: id }, ctxFor(ADMIN));
    expect(adminRes.code).toBe('OWNER_ONLY');
  });

  it('setProviderStatus disables freely but enabling requires approval, verified adapter and credentials', async () => {
    await seedAdminOnly();
    const list = await invoke(getProviders, {}, ctxFor(OWNER));
    const gplinks = list.data.providers.find((p) => p.providerName === 'gplinks');

    const missing = await invoke(setProviderStatus, { providerId: gplinks.id }, ctxFor(OWNER));
    expect(missing.code).toBe('INVALID_INPUT');

    const enablePending = await invoke(setProviderStatus, { providerId: gplinks.id, enabled: true }, ctxFor(OWNER));
    expect(enablePending.ok).toBe(false);
    expect(enablePending.code).toBe('PROVIDER_NOT_APPROVED');
    expect((await getProviderById(gplinks.id)).enabled).toBe(false);

    await invoke(saveProvider, { id: gplinks.id, approvalStatus: 'approved' }, ctxFor(OWNER));
    const enableApproved = await invoke(setProviderStatus, { providerId: gplinks.id, enabled: true }, ctxFor(OWNER));
    expect(enableApproved.ok).toBe(false);
    expect(enableApproved.code).toBe('PROVIDER_CREDENTIALS_UNAVAILABLE');
    expect((await getProviderById(gplinks.id)).enabled).toBe(false);

    const disable = await invoke(setProviderStatus, { providerId: gplinks.id, enabled: false }, ctxFor(OWNER));
    expect(disable.ok).toBe(true);
    expect(disable.data.provider.enabled).toBe(false);
    expect(disable.data.dispatchedPendingContent).toBe(0);

    const adminAttempt = await invoke(setProviderStatus, { providerId: gplinks.id, enabled: false }, ctxFor(ADMIN));
    expect(adminAttempt.code).toBe('OWNER_ONLY');
  });

  it('a provider row marked enabled+approved without verified credentials is never usable and is not selected', async () => {
    await seedAdminOnly();
    const p = await seedProvider({ providerName: 'gplinks', adapterName: 'gplinks', enabled: true, approvalStatus: 'approved' });
    await saveProviderRules({ selectionMode: 'manual', defaultProviderId: p.id });
    const sel = await resolveProviderSelection();
    expect(sel.ok).toBe(false);
    expect(sel.code).toBe('PROVIDER_CREDENTIALS_UNAVAILABLE');
    const viewRes = await invoke(getProviders, {}, ctxFor(OWNER));
    const view = viewRes.data.providers.find((x) => x.id === p.id);
    expect(view.enabled).toBe(true);
    expect(view.usable).toBe(false);
    expect(view.blockReason).toBe('PROVIDER_CREDENTIALS_UNAVAILABLE');
  });
});

describe('earnings & analytics — only provider-reported data is shown', () => {
  it('reports Not available when no provider-reported earnings exist', async () => {
    await seedAdminOnly();
    const earnings = await invoke(getEarnings, {}, ctxFor(OWNER));
    expect(earnings.ok).toBe(true);
    expect(earnings.data.available).toBe(false);
    expect(earnings.data.message).toContain('Not available');
    expect(earnings.data.totals).toEqual([]);
    expect(earnings.data.rows).toEqual([]);
    expect(earnings.data.payoutStatus.available).toBe(false);

    const analytics = await invoke(getAnalytics, { range: 'weekly' }, ctxFor(OWNER));
    expect(analytics.ok).toBe(true);
    expect(analytics.data.providerMetrics.available).toBe(false);
    expect(analytics.data.providerMetrics.message).toContain('Not available');

    const dash = await invoke((await import('./endpoints.js')).getDashboard, {}, ctxFor(OWNER));
    expect(dash.data.earnings.available).toBe(false);
    expect(dash.data.providers.readyCount).toBe(0);
  });

  it('sums only stored provider_earnings rows when a reporting provider exists', async () => {
    await seedAdminOnly();
    await ensureDefaultProviders();
    const now = new Date();
    await db.insert(providerEarnings).values([
      { providerId: 1, reportDate: '2026-12-15', reportedClicks: 100, validVisits: 60, reportedEarnings: 1.25, currency: 'USD', syncedAt: now },
      { providerId: 1, reportDate: '2026-12-16', reportedClicks: 50, validVisits: 30, reportedEarnings: 0.75, currency: 'USD', syncedAt: now },
    ]).run();
    const earnings = await invoke(getEarnings, { range: 'weekly' }, ctxFor(OWNER));
    expect(earnings.ok).toBe(true);
    expect(earnings.data.available).toBe(true);
    expect(earnings.data.totals).toEqual([{
      providerId: 1, providerName: 'gplinks', currency: 'USD', reportedClicks: 150, validVisits: 90, reportedEarnings: 2,
    }]);
    expect(earnings.data.rows).toHaveLength(2);
    expect(earnings.data.rows[0]).toMatchObject({ reportDate: '2026-12-16', reportedClicks: 50, reportedEarnings: 0.75, currency: 'USD' });
    expect(earnings.data.lastSyncedAt).toBeTruthy();

    const validation = await invoke(getEarnings, { providerId: 'abc' }, ctxFor(OWNER));
    expect(validation.code).toBe('INVALID_INPUT');
    const rangeCheck = await invoke(getEarnings, { range: 'yearly' }, ctxFor(OWNER));
    expect(rangeCheck.code).toBe('INVALID_INPUT');
  });
});

describe('settings — provider rules and secret-free settings', () => {
  it('defaults are non-secret and safe', async () => {
    await seedAdminOnly();
    const res = await invoke(getSettings, {}, ctxFor(OWNER));
    expect(res.ok).toBe(true);
    expect(res.data.settings).toEqual({
      automationPaused: false,
      notifyOnFailure: true,
      allowHttpUrls: false,
      allowHttpMedia: false,
      maxPublicationRetries: 2,
      providerSelectionMode: 'manual',
      defaultProviderId: null,
    });
    expect(res.data.system.secureCredentialStorage).toBe(true);
    expect(res.data.system.providerActivationAvailable).toBe(true);
    expect(res.data.system.limits.maxPageSize).toBe(100);
    expect(JSON.stringify(res.raw)).not.toMatch(/secret|token|password|apiKey/i);
  });

  it('saveSettings validates inputs and is owner-only', async () => {
    await seedAdminOnly();
    const adminRes = await invoke(saveSettings, { automationPaused: true }, ctxFor(ADMIN));
    expect(adminRes.code).toBe('OWNER_ONLY');

    for (const bad of [
      { automationPaused: 'yes' },
      { notifyOnFailure: 1 },
      { allowHttpUrls: 'on' },
      { providerSelectionMode: 'random' },
      { defaultProviderId: 999 },
      { defaultProviderId: 'x' },
    ]) {
      const res = await invoke(saveSettings, bad, ctxFor(OWNER));
      expect(res.ok, JSON.stringify(bad)).toBe(false);
      expect(res.code, JSON.stringify(bad)).toBe('INVALID_INPUT');
    }

    // Nothing was persisted by the failed calls.
    expect(await getSetting('automationPaused')).toBe(false);
    expect(await getSetting('allowHttpUrls')).toBe(false);
  });

  it('persists booleans and provider selection rules and logs activity', async () => {
    await seedAdminOnly();
    await invoke(getProviders, {}, ctxFor(OWNER)); // seed defaults
    const res = await invoke(saveSettings, {
      automationPaused: true,
      notifyOnFailure: false,
      allowHttpUrls: true,
      providerSelectionMode: 'single',
      defaultProviderId: 2,
    }, ctxFor(OWNER));
    expect(res.ok).toBe(true);
    expect(res.data.settings).toEqual({
      automationPaused: true,
      notifyOnFailure: false,
      allowHttpUrls: true,
      allowHttpMedia: false,
      maxPublicationRetries: 2,
      providerSelectionMode: 'single',
      defaultProviderId: 2,
    });
    expect(res.data.changed).toEqual(expect.arrayContaining(['automationPaused', 'notifyOnFailure', 'allowHttpUrls', 'providerSelectionMode', 'defaultProviderId']));
    expect(await getSetting('automationPaused')).toBe(true);
    expect(await getSetting('allowHttpUrls')).toBe(true);
    expect(await getSetting('notifyOnFailure')).toBe(false);

    // Clearing the default provider works.
    const cleared = await invoke(saveSettings, { defaultProviderId: null }, ctxFor(OWNER));
    expect(cleared.ok).toBe(true);
    expect(cleared.data.settings.defaultProviderId).toBeNull();
  });
});
