// Task pipeline and recovery tests (ACCEPTANCE_TESTS §5):
// persisted task state, queue failures, bounded dispatch, stale task recovery,
// crash handling, no automatic replay of uncertain publishing work.

import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'sdk/db';
import processContent from '../tgcloud/tasks/processContent.js';
import generateShortLink from '../tgcloud/tasks/generateShortLink.js';
import recoverPending from '../tgcloud/tasks/recoverPending.js';
import syncEarnings from '../tgcloud/tasks/syncEarnings.js';
import {
  beginTaskRecord, queueTask, rescheduleTaskRecord, deferTaskRecord, normalizeDelaySeconds,
} from '../tgcloud/lib/task-store.js';
import { handleTaskCrash } from '../tgcloud/lib/task-runner.js';
import { dispatchProviderPendingContent } from '../tgcloud/lib/dispatch.js';
import { ensureDefaultProviders } from '../tgcloud/lib/repository.js';
import { MAX_ENQUEUES_PER_RUN } from '../tgcloud/lib/constants.js';
import {
  content as contentTable, errorLogs, media, providerEarnings, publications, shortLinks, taskRecords,
} from '../tgcloud/schema.js';
import {
  resetAll, seedAdmin, seedGroup, seedContent, seedPublication, seedShortLink, seedTaskRecord,
  seedSetting, db, mockState, onApi, failNextEnqueues, enqueuedFor, getContent, getPublication,
  getTaskRecord,
} from './helpers.js';

const OWNER = '1001';
const SRC_CHAT = '-1001111111111';
const DEST_CHAT = '-1009999999999';

const minutesAgo = (m) => new Date(Date.now() - m * 60 * 1000);
const secondsAgo = (s) => new Date(Date.now() - s * 1000);
const secondsFromNow = (s) => new Date(Date.now() + s * 1000);

async function setupBase({ source = true } = {}) {
  await seedAdmin({ telegramId: OWNER, role: 'owner' });
  if (source) await seedGroup({ telegramGroupId: SRC_CHAT, groupType: 'source', status: 'active' });
  await seedGroup({ telegramGroupId: DEST_CHAT, groupType: 'destination', status: 'active' });
  onApi('sendMessage', async (params) => ({ message_id: 1, chat: { id: Number(params.chat_id) } }));
}

function notes() {
  return mockState.apiCalls.filter((c) => String(c.params.chat_id) === SRC_CHAT);
}

async function taskRecordCount(where = {}) {
  const rows = await db.select().from(taskRecords).all();
  return rows.filter((r) => Object.entries(where).every(([k, v]) => r[k] === v));
}

beforeEach(() => {
  resetAll();
});

// ---------------------------------------------------------------------------

describe('processContent task', () => {
  it('validates stored content, then parks it in provider_pending while no provider is eligible and queues nothing', async () => {
    await setupBase();
    const c = await seedContent({ processingStatus: 'received' });
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'processContent', taskStatus: 'queued' });

    await processContent({ contentId: c.id, taskRecordId: rec.id }, { task: { name: 'processContent' } });

    const row = await getContent(c.id);
    expect(row.processingStatus).toBe('provider_pending');
    expect(row.lastError).toContain('PROVIDER_DISABLED');
    const r2 = await getTaskRecord(rec.id);
    expect(r2.taskStatus).toBe('done');
    expect(r2.attempts).toBe(1);

    // The publication record is created up front; no link task is queued
    // because no provider can be selected (fail closed).
    expect(mockState.enqueued).toHaveLength(0);
    const pub = await getPublication(c.id);
    expect(pub.publicationStatus).toBe('pending');
    expect(pub.attempts).toBe(0);
  });

  it('rejects stored content that fails re-validation and does not queue link generation', async () => {
    await setupBase();
    const c1 = await seedContent({ title: '   ', processingStatus: 'received' });
    const r1 = await seedTaskRecord({ contentId: c1.id, taskType: 'processContent', taskStatus: 'queued' });
    await processContent({ contentId: c1.id, taskRecordId: r1.id }, {});
    expect((await getContent(c1.id)).processingStatus).toBe('rejected');
    expect((await getContent(c1.id)).lastError).toContain('INVALID_INPUT: Title is required.');

    const c2 = await seedContent({ originalUrl: 'http://example.com/x', processingStatus: 'received' });
    const r2 = await seedTaskRecord({ contentId: c2.id, taskType: 'processContent', taskStatus: 'queued' });
    await processContent({ contentId: c2.id, taskRecordId: r2.id }, {});
    expect((await getContent(c2.id)).processingStatus).toBe('rejected');
    expect((await getContent(c2.id)).lastError).toContain('INVALID_URL');
    expect(enqueuedFor('generateShortLink')).toHaveLength(0);
    expect((await getTaskRecord(r1.id)).taskStatus).toBe('done');
    expect((await getTaskRecord(r2.id)).taskStatus).toBe('done');
    expect(notes().some((n) => n.params.text.includes('rejected during validation'))).toBe(true);
  });

  it('honors allowHttpUrls for stored http URLs when enabled (validation passes, then provider selection blocks)', async () => {
    await setupBase();
    await seedSetting('allow_http_urls', true);
    const c = await seedContent({ originalUrl: 'http://example.com/x', processingStatus: 'received' });
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'processContent', taskStatus: 'queued' });
    await processContent({ contentId: c.id, taskRecordId: rec.id }, {});
    const row = await getContent(c.id);
    expect(row.processingStatus).toBe('provider_pending');
    expect(row.lastError).toContain('PROVIDER_DISABLED');
    expect(row.lastError).not.toContain('INVALID_URL');
  });

  it('shortcuts to ready + publish when an active short link already exists', async () => {
    await setupBase();
    const c = await seedContent({ processingStatus: 'received' });
    await seedShortLink(c.id, { shortUrl: 'https://short.example/existing' });
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'processContent', taskStatus: 'queued' });
    await processContent({ contentId: c.id, taskRecordId: rec.id }, {});
    expect((await getContent(c.id)).processingStatus).toBe('ready');
    const enq = enqueuedFor('publishContent');
    expect(enq).toHaveLength(1);
    expect(enq[0].input.contentId).toBe(c.id);
    expect(enqueuedFor('generateShortLink')).toHaveLength(0);
  });

  it('moves to provider_pending with a typed reason when no provider is eligible', async () => {
    await setupBase();
    const c = await seedContent({ processingStatus: 'received' });
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'processContent', taskStatus: 'queued' });
    await processContent({ contentId: c.id, taskRecordId: rec.id }, {});
    const row = await getContent(c.id);
    expect(row.processingStatus).toBe('provider_pending');
    expect(row.lastError).toContain('PROVIDER_DISABLED');
    expect(enqueuedFor('generateShortLink')).toHaveLength(0);
    expect((await getTaskRecord(rec.id)).taskStatus).toBe('done');
  });

  it('leaves provider_pending content queued for recovery when a provider selection is still ineligible', async () => {
    await setupBase();
    await ensureDefaultProviders();
    const c = await seedContent({ processingStatus: 'provider_pending' });
    // No provider is eligible yet, but dispatch re-runs processContent for a
    // second validation pass (bounded, no short-link call).
    const dispatched = await dispatchProviderPendingContent({ budget: 3 });
    expect(dispatched).toBe(1);
    const enq = enqueuedFor('processContent');
    expect(enq).toHaveLength(1);
    expect(enq[0].input.contentId).toBe(c.id);
    await processContent(enq[0].input, {});
    expect((await getContent(c.id)).processingStatus).toBe('provider_pending');
  });

  it('skips work when the content has already moved past validation', async () => {
    await setupBase();
    for (const status of ['shortening', 'ready', 'publishing', 'published', 'retry_wait', 'rejected']) {
      const c = await seedContent({ processingStatus: status });
      const rec = await seedTaskRecord({ contentId: c.id, taskType: 'processContent', taskStatus: 'queued' });
      await processContent({ contentId: c.id, taskRecordId: rec.id }, {});
      const after = await getTaskRecord(rec.id);
      expect(after.taskStatus, status).toBe('done');
      expect(after.lastError, status).toBe(`SKIPPED:${status}`);
      expect((await getContent(c.id)).processingStatus, status).toBe(status);
    }
    expect(mockState.enqueued).toHaveLength(0);
  });

  it('fails the task record when content is missing', async () => {
    await setupBase();
    const rec = await seedTaskRecord({ contentId: 99999, taskType: 'processContent', taskStatus: 'queued' });
    await processContent({ contentId: 99999, taskRecordId: rec.id }, {});
    const after = await getTaskRecord(rec.id);
    expect(after.taskStatus).toBe('failed');
    expect(after.lastError).toBe('CONTENT_NOT_FOUND');
  });

  it('persists the queue failure for recovery when enqueueing publishContent fails', async () => {
    await setupBase();
    const c = await seedContent({ processingStatus: 'received' });
    await seedShortLink(c.id, { shortUrl: 'https://short.example/existing' });
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'processContent', taskStatus: 'queued' });
    failNextEnqueues(1);
    await processContent({ contentId: c.id, taskRecordId: rec.id }, {});

    expect((await getContent(c.id)).processingStatus).toBe('ready');
    const after = await getTaskRecord(rec.id);
    expect(after.taskStatus).toBe('done');
    expect(after.lastError).toContain('TASK_QUEUE_ERROR');
    const pubRecords = await taskRecordCount({ contentId: c.id, taskType: 'publishContent' });
    expect(pubRecords).toHaveLength(1);
    expect(pubRecords[0].taskStatus).toBe('queued');
    expect(pubRecords[0].lastError).toContain('TASK_QUEUE_ERROR');
    expect(mockState.enqueued).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------

describe('generateShortLink task (fail-closed provider path)', () => {
  it('moves shortening content to provider_pending when selection fails', async () => {
    await setupBase();
    await ensureDefaultProviders();
    const c = await seedContent({ processingStatus: 'shortening' });
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'generateShortLink', taskStatus: 'queued' });
    await generateShortLink({ contentId: c.id, taskRecordId: rec.id }, {});
    const row = await getContent(c.id);
    expect(row.processingStatus).toBe('provider_pending');
    expect(row.lastError).toContain('PROVIDER_DISABLED');
    expect((await getTaskRecord(rec.id)).taskStatus).toBe('done');
    expect(await db.$count(shortLinks)).toBe(0);
    expect(mockState.enqueued).toHaveLength(0);
  });

  it('shortcuts to ready + publish when a link appeared before the task ran', async () => {
    await setupBase();
    const c = await seedContent({ processingStatus: 'shortening' });
    await seedShortLink(c.id);
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'generateShortLink', taskStatus: 'queued' });
    await generateShortLink({ contentId: c.id, taskRecordId: rec.id }, {});
    expect((await getContent(c.id)).processingStatus).toBe('ready');
    expect(enqueuedFor('publishContent')).toHaveLength(1);
    expect(await db.$count(shortLinks)).toBe(1);
  });

  it('skips when content is not in shortening state and fails when content is missing', async () => {
    await setupBase();
    const c = await seedContent({ processingStatus: 'ready' });
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'generateShortLink', taskStatus: 'queued' });
    await generateShortLink({ contentId: c.id, taskRecordId: rec.id }, {});
    expect((await getTaskRecord(rec.id)).lastError).toBe('SKIPPED:ready');

    const rec2 = await seedTaskRecord({ contentId: 88888, taskType: 'generateShortLink', taskStatus: 'queued' });
    await generateShortLink({ contentId: 88888, taskRecordId: rec2.id }, {});
    expect((await getTaskRecord(rec2.id)).lastError).toBe('CONTENT_NOT_FOUND');
    expect(await db.$count(shortLinks)).toBe(0);
  });
});

describe('syncEarnings task', () => {
  it('syncs nothing and fabricates no earnings when no approved verified provider exists', async () => {
    await setupBase();
    await ensureDefaultProviders();
    const summary = await syncEarnings({}, {});
    expect(summary).toEqual({ providersChecked: 2, providersSynced: 0, rowsWritten: 0 });
    expect(await db.$count(providerEarnings)).toBe(0);
  });

  it('handles an empty provider table', async () => {
    await setupBase();
    expect(await syncEarnings({}, {})).toEqual({ providersChecked: 0, providersSynced: 0, rowsWritten: 0 });
  });
});

// ---------------------------------------------------------------------------

describe('task persistence helpers', () => {
  it('queueTask persists a queued record then enqueues with taskRecordId', async () => {
    const res = await queueTask({ contentId: 5, taskType: 'processContent', input: { contentId: 5 } });
    expect(res.queued).toBe(true);
    expect(res.record.taskStatus).toBe('queued');
    expect(res.record.attempts).toBe(0);
    expect(mockState.enqueued).toHaveLength(1);
    expect(mockState.enqueued[0]).toEqual({ name: 'processContent', input: { contentId: 5, taskRecordId: res.record.id }, options: null });
  });

  it('queueTask keeps the record queued with TASK_QUEUE_ERROR when enqueue fails', async () => {
    failNextEnqueues(1);
    const res = await queueTask({ contentId: 5, taskType: 'generateShortLink', input: { contentId: 5 } });
    expect(res.queued).toBe(false);
    const row = await getTaskRecord(res.record.id);
    expect(row.taskStatus).toBe('queued');
    expect(row.lastError).toContain('TASK_QUEUE_ERROR');
    const logs = await db.select().from(errorLogs).all();
    expect(logs.some((l) => l.errorCode === 'TASK_QUEUE_ERROR' && l.module === 'task.queue')).toBe(true);
  });

  it('queueTask with a delay persists a scheduled record and uses { delay }', async () => {
    const res = await queueTask({ contentId: 6, taskType: 'retryPublication', input: { contentId: 6 }, delaySeconds: 120, maxAttempts: 2 });
    expect(res.record.taskStatus).toBe('scheduled');
    expect(res.record.maxAttempts).toBe(2);
    const delta = Math.round((res.record.nextRunAt.getTime() - Date.now()) / 1000);
    expect(delta).toBeGreaterThanOrEqual(119);
    expect(delta).toBeLessThanOrEqual(120);
    expect(mockState.enqueued[0].options).toEqual({ delay: 120 });
  });

  it('normalizeDelaySeconds clamps to the platform 24h limit', () => {
    expect(normalizeDelaySeconds(0)).toBe(0);
    expect(normalizeDelaySeconds(-10)).toBe(0);
    expect(normalizeDelaySeconds('abc')).toBe(0);
    expect(normalizeDelaySeconds(1.2)).toBe(2);
    expect(normalizeDelaySeconds(200000)).toBe(86400);
  });

  it('beginTaskRecord claims atomically once and enforces maxAttempts', async () => {
    const rec = await seedTaskRecord({ contentId: 1, taskType: 'processContent' });
    const first = await beginTaskRecord(rec.id, 'processContent');
    expect(first.ok).toBe(true);
    expect(first.record.attempts).toBe(1);
    const row = await getTaskRecord(rec.id);
    expect(row.taskStatus).toBe('running');
    expect(row.attempts).toBe(1);

    // A concurrent/duplicate delivery cannot claim the same record again.
    const second = await beginTaskRecord(rec.id, 'processContent');
    expect(second.ok).toBe(false);
    expect((await getTaskRecord(rec.id)).attempts).toBe(1);

    // Wrong task type is refused.
    const other = await seedTaskRecord({ contentId: 1, taskType: 'processContent' });
    expect((await beginTaskRecord(other.id, 'publishContent')).ok).toBe(false);

    // Exhausted budget → failed MAX_ATTEMPTS.
    const exhausted = await seedTaskRecord({ contentId: 1, taskType: 'publishContent', attempts: 4, maxAttempts: 4 });
    const res = await beginTaskRecord(exhausted.id, 'publishContent');
    expect(res.ok).toBe(false);
    expect(res.reason).toBe('max_attempts');
    const exRow = await getTaskRecord(exhausted.id);
    expect(exRow.taskStatus).toBe('failed');
    expect(exRow.lastError).toBe('MAX_ATTEMPTS');
    expect(exRow.attempts).toBe(4);
  });

  it('rescheduleTaskRecord reuses the same record, increments on next claim and refuses stale records', async () => {
    const rec = await seedTaskRecord({ contentId: 7, taskType: 'generateShortLink' });
    const claim = await beginTaskRecord(rec.id, 'generateShortLink');
    expect(claim.ok).toBe(true);
    const res = await rescheduleTaskRecord(claim.record, 'generateShortLink', { contentId: 7 }, 30);
    expect(res).toEqual({ scheduled: true, delaySeconds: 30 });
    const row = await getTaskRecord(rec.id);
    expect(row.taskStatus).toBe('scheduled');
    expect(row.attempts).toBe(1);
    expect(mockState.enqueued[0]).toEqual({
      name: 'generateShortLink',
      input: { contentId: 7, taskRecordId: rec.id },
      options: { delay: 30 },
    });

    // Stale handle (still thinks it is running) is refused.
    const stale = await rescheduleTaskRecord(claim.record, 'generateShortLink', { contentId: 7 }, 30);
    expect(stale).toEqual({ scheduled: false, error: 'task_record_changed' });
    expect(mockState.enqueued).toHaveLength(1);

    // Next claim consumes the next attempt.
    const claim2 = await beginTaskRecord(rec.id, 'generateShortLink');
    expect(claim2.ok).toBe(true);
    expect(claim2.record.attempts).toBe(2);
  });

  it('rescheduleTaskRecord leaves the scheduled record due for recovery when enqueue fails', async () => {
    const rec = await seedTaskRecord({ contentId: 8, taskType: 'generateShortLink' });
    const claim = await beginTaskRecord(rec.id, 'generateShortLink');
    failNextEnqueues(1);
    const res = await rescheduleTaskRecord(claim.record, 'generateShortLink', { contentId: 8 }, 30);
    expect(res.scheduled).toBe(false);
    expect(res.error).toContain('TASK_QUEUE_ERROR');
    const row = await getTaskRecord(rec.id);
    expect(row.taskStatus).toBe('scheduled');
    expect(row.lastError).toContain('TASK_QUEUE_ERROR');
    expect(row.nextRunAt).toBeInstanceOf(Date);
  });

  it('deferTaskRecord moves queued or scheduled records without consuming an attempt', async () => {
    const rec = await seedTaskRecord({ contentId: 9, taskType: 'publishContent' });
    const first = await deferTaskRecord(rec.id, 900);
    expect(first.updated).toBe(true);
    const row = await getTaskRecord(rec.id);
    expect(row.taskStatus).toBe('scheduled');
    expect(row.attempts).toBe(0);
    expect(row.nextRunAt.getTime()).toBeGreaterThan(Date.now() + 890 * 1000);

    const again = await deferTaskRecord(rec.id, 900);
    expect(again.updated).toBe(true);
    expect((await getTaskRecord(rec.id)).attempts).toBe(0);

    const missing = await deferTaskRecord(999999, 60);
    expect(missing.updated).toBe(false);
  });
});

// ---------------------------------------------------------------------------

describe('handleTaskCrash', () => {
  it('logs a redacted error, fails the record and does not reset publishing content', async () => {
    await setupBase();
    const c = await seedContent({ processingStatus: 'shortening' });
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'generateShortLink', taskStatus: 'running', attempts: 1 });
    await handleTaskCrash('generateShortLink', new Error('boom api_key=SECRETVALUE123'), { contentId: c.id, taskRecordId: rec.id });

    const row = await getContent(c.id);
    expect(row.processingStatus).toBe('failed');
    const after = await getTaskRecord(rec.id);
    expect(after.taskStatus).toBe('failed');
    expect(after.lastError).toContain('INTERNAL_ERROR');
    expect(after.lastError).not.toContain('SECRETVALUE123');
    const logs = await db.select().from(errorLogs).all();
    expect(logs.some((l) => l.errorCode === 'INTERNAL_ERROR' && l.contentId === c.id)).toBe(true);
    expect(JSON.stringify(logs)).not.toContain('SECRETVALUE123');
    expect(notes().some((n) => n.params.text.includes('Background task generateShortLink failed'))).toBe(true);

    // A crash while `publishing` must leave the state for recovery to reconcile.
    const c2 = await seedContent({ processingStatus: 'publishing' });
    await seedPublication(c2.id, { publicationStatus: 'publishing', attempts: 1 });
    await handleTaskCrash('publishContent', new Error('died'), { contentId: c2.id });
    expect((await getContent(c2.id)).processingStatus).toBe('publishing');
    expect((await getPublication(c2.id)).publicationStatus).toBe('publishing');
  });

  it('sanitizes unexpected errors at the endpoint boundary and logs them redacted', async () => {
    await setupBase();
    const { defineEndpoint } = await import('../tgcloud/lib/endpoint.js');
    const { invoke, ctxFor } = await import('./helpers.js');
    const boom = defineEndpoint('testBoom', async () => {
      throw new Error('unexpected internal detail api_key=SECRET123');
    });
    const res = await invoke(boom, {}, ctxFor(OWNER));
    expect(res.ok).toBe(false);
    expect(res.code).toBe('INTERNAL_ERROR');
    expect(res.message).toBe('An unexpected error occurred. Please try again.');
    expect(res.message).not.toContain('SECRET123');
    const logs = await db.select().from(errorLogs).all();
    const row = logs.find((l) => l.errorCode === 'INTERNAL_ERROR' && l.module === 'endpoint.testBoom');
    expect(row).toBeTruthy();
    expect(JSON.stringify(logs)).not.toContain('SECRET123');
  });
});

// ---------------------------------------------------------------------------

describe('recoverPending — stale tasks and reconciliation', () => {
  it('re-dispatches a crashed processContent that was only validating', async () => {
    await setupBase();
    const c = await seedContent({ processingStatus: 'validating' });
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'processContent', taskStatus: 'running', attempts: 1, updatedAt: minutesAgo(20) });

    const summary = await recoverPending({}, { task: { name: 'recoverPending' } });
    expect(summary.recovered).toBe(1);

    const oldRec = await getTaskRecord(rec.id);
    expect(oldRec.taskStatus).toBe('failed');
    expect(oldRec.lastError).toBe('STALE_RUNNING');
    expect((await getContent(c.id)).processingStatus).toBe('received');

    const enq = enqueuedFor('processContent');
    expect(enq).toHaveLength(1);
    expect(enq[0].input.contentId).toBe(c.id);
    expect(enq[0].input.taskRecordId).not.toBe(rec.id);
    const newRec = await getTaskRecord(enq[0].input.taskRecordId);
    expect(newRec).toMatchObject({ taskStatus: 'queued', attempts: 0, taskType: 'processContent' });
  });

  it('does not auto-retry link generation interrupted mid-flight; marks content failed for manual review', async () => {
    await setupBase();
    const c = await seedContent({ processingStatus: 'shortening' });
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'generateShortLink', taskStatus: 'running', attempts: 1, updatedAt: minutesAgo(20) });

    const summary = await recoverPending({}, {});
    expect(summary.reconciled).toBeGreaterThanOrEqual(1);
    expect((await getTaskRecord(rec.id)).taskStatus).toBe('failed');
    const row = await getContent(c.id);
    expect(row.processingStatus).toBe('failed');
    expect(row.lastError).toContain('PROVIDER_API_ERROR');
    expect(row.lastError).toContain('outcome is unknown');
    expect(await db.$count(shortLinks)).toBe(0);
    expect(enqueuedFor('generateShortLink')).toHaveLength(0);
    expect(notes().some((n) => n.params.text.includes('link generation was interrupted'))).toBe(true);
  });

  it('reconciles a publication stuck in publishing (stale > 15 min) to unknown_needs_reconciliation', async () => {
    await setupBase();
    const c = await seedContent({ processingStatus: 'publishing' });
    const pub = await seedPublication(c.id, { publicationStatus: 'publishing', attempts: 1, updatedAt: minutesAgo(20) });
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'publishContent', taskStatus: 'running', attempts: 1, updatedAt: minutesAgo(20) });

    const summary = await recoverPending({}, {});
    expect(summary.reconciled).toBeGreaterThanOrEqual(1);

    const pubAfter = await getPublication(c.id);
    expect(pubAfter.publicationStatus).toBe('unknown_needs_reconciliation');
    expect(pubAfter.attempts).toBe(1);
    expect(pubAfter.lastError).toContain('PUBLICATION_RECONCILIATION_REQUIRED');
    expect(pubAfter.destinationMessageId).toBeNull();
    expect(pub.id).toBe(pubAfter.id);

    const row = await getContent(c.id);
    expect(row.processingStatus).toBe('failed');
    expect(row.lastError).toContain('PUBLICATION_RECONCILIATION_REQUIRED');
    expect((await getTaskRecord(rec.id)).taskStatus).toBe('failed');

    expect(enqueuedFor('publishContent')).toHaveLength(0);
    expect(enqueuedFor('retryPublication')).toHaveLength(0);
    expect(mockState.apiCalls.filter((x) => String(x.params.chat_id) === DEST_CHAT)).toHaveLength(0);
    expect(notes().some((n) => n.params.text.includes('marked for reconciliation'))).toBe(true);
  });

  it('leaves fresh running tasks and fresh publishing publications alone', async () => {
    await setupBase();
    const c = await seedContent({ processingStatus: 'publishing' });
    await seedPublication(c.id, { publicationStatus: 'publishing', attempts: 1, updatedAt: new Date() });
    await seedTaskRecord({ contentId: c.id, taskType: 'publishContent', taskStatus: 'running', attempts: 1, updatedAt: new Date() });

    const summary = await recoverPending({}, {});
    expect(summary.reconciled).toBe(0);
    expect((await getPublication(c.id)).publicationStatus).toBe('publishing');
    expect((await getContent(c.id)).processingStatus).toBe('publishing');
    expect(mockState.enqueued).toHaveLength(0);
  });

  it('re-enqueues stale queued records, increments attempts and bounds re-enqueues', async () => {
    await setupBase();
    const records = [];
    for (let i = 0; i < 12; i += 1) {
      const c = await seedContent({ processingStatus: 'shortening' });
      // eslint-disable-next-line no-await-in-loop
      records.push(await seedTaskRecord({ contentId: c.id, taskType: 'generateShortLink', taskStatus: 'queued', attempts: 0, updatedAt: minutesAgo(10) }));
    }
    const summary = await recoverPending({}, {});
    expect(summary.enqueues).toBe(MAX_ENQUEUES_PER_RUN);
    expect(summary.recovered).toBe(MAX_ENQUEUES_PER_RUN);
    expect(mockState.enqueued).toHaveLength(MAX_ENQUEUES_PER_RUN);
    for (const item of mockState.enqueued) {
      expect(item.name).toBe('generateShortLink');
      expect(typeof item.input.taskRecordId).toBe('number');
    }

    const all = await db.select().from(taskRecords).all();
    const bumped = all.filter((r) => r.attempts === 1);
    const untouched = all.filter((r) => r.attempts === 0);
    expect(bumped).toHaveLength(MAX_ENQUEUES_PER_RUN);
    expect(untouched).toHaveLength(12 - MAX_ENQUEUES_PER_RUN);
    for (const r of bumped) {
      expect(r.taskStatus).toBe('queued');
      expect(r.nextRunAt).toBeNull();
    }
    for (const r of untouched) {
      expect(r.taskStatus).toBe('queued');
    }
  });

  it('marks stale queued records as failed when the attempt budget is exhausted', async () => {
    await setupBase();
    const c = await seedContent({ processingStatus: 'shortening' });
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'generateShortLink', taskStatus: 'queued', attempts: 3, maxAttempts: 4, updatedAt: minutesAgo(10) });
    const summary = await recoverPending({}, {});
    expect(summary.exhausted).toBe(1);
    const after = await getTaskRecord(rec.id);
    expect(after.taskStatus).toBe('failed');
    expect(after.lastError).toBe('RECOVERY_EXHAUSTED');
    expect(mockState.enqueued).toHaveLength(0);
  });

  it('re-enqueues a stale queued record at the last recoverable boundary so one claimed run remains', async () => {
    await setupBase();
    const c = await seedContent({ processingStatus: 'shortening' });
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'generateShortLink', taskStatus: 'queued', attempts: 2, maxAttempts: 4, updatedAt: minutesAgo(10) });
    const summary = await recoverPending({}, {});
    expect(summary.recovered).toBe(1);
    expect(summary.exhausted).toBe(0);
    expect(mockState.enqueued).toHaveLength(1);
    const afterRecovery = await getTaskRecord(rec.id);
    expect(afterRecovery).toMatchObject({ taskStatus: 'queued', attempts: 3 });
    const claim = await beginTaskRecord(rec.id, 'generateShortLink');
    expect(claim.ok).toBe(true);
    expect(claim.record.attempts).toBe(4);
  });

  it('finishes stale queued records without re-enqueueing when the content state no longer needs them', async () => {
    await setupBase();
    const c = await seedContent({ processingStatus: 'published' });
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'publishContent', taskStatus: 'queued', attempts: 0, updatedAt: minutesAgo(10) });
    const summary = await recoverPending({}, {});
    expect(summary.skipped).toBeGreaterThanOrEqual(1);
    const after = await getTaskRecord(rec.id);
    expect(after.taskStatus).toBe('done');
    expect(after.lastError).toBe('RECOVERY_NOT_NEEDED');
    expect(mockState.enqueued).toHaveLength(0);
  });

  it('treats scheduled records as due only after the due time + 60s grace; fresh queued records are left alone', async () => {
    await setupBase();
    const c = await seedContent({ processingStatus: 'shortening' });
    const due = await seedTaskRecord({ contentId: c.id, taskType: 'generateShortLink', taskStatus: 'scheduled', attempts: 0, nextRunAt: minutesAgo(5), updatedAt: minutesAgo(10) });
    const grace = await seedTaskRecord({ contentId: c.id, taskType: 'generateShortLink', taskStatus: 'scheduled', attempts: 0, nextRunAt: secondsAgo(30), updatedAt: minutesAgo(10) });

    const summary = await recoverPending({}, {});
    expect(summary.enqueues).toBe(1);
    expect(mockState.enqueued).toHaveLength(1);
    expect(mockState.enqueued[0].input.taskRecordId).toBe(due.id);
    expect((await getTaskRecord(due.id)).attempts).toBe(1);
    const graceRow = await getTaskRecord(grace.id);
    expect(graceRow.taskStatus).toBe('scheduled');
    expect(graceRow.attempts).toBe(0);
  });

  it('skips stale queued publish records while automation is paused', async () => {
    await setupBase();
    await seedSetting('automation_paused', true);
    const c = await seedContent({ processingStatus: 'ready' });
    await seedPublication(c.id, { publicationStatus: 'pending' });
    const rec = await seedTaskRecord({ contentId: c.id, taskType: 'publishContent', taskStatus: 'queued', attempts: 0, updatedAt: minutesAgo(10) });

    const summary = await recoverPending({}, {});
    expect(summary.enqueues).toBe(0);
    const after = await getTaskRecord(rec.id);
    expect(after.taskStatus).toBe('queued');
    expect(after.attempts).toBe(0);
    expect(mockState.enqueued).toHaveLength(0);
    expect((await getPublication(c.id)).publicationStatus).toBe('pending');
  });

  it('queues ready content with a pending publication and no active task (unless recently failed)', async () => {
    await setupBase();
    const c1 = await seedContent({ processingStatus: 'ready' });
    await seedPublication(c1.id, { publicationStatus: 'pending' });

    const c2 = await seedContent({ processingStatus: 'ready' });
    await seedPublication(c2.id, { publicationStatus: 'pending' });
    await seedTaskRecord({ contentId: c2.id, taskType: 'publishContent', taskStatus: 'failed', attempts: 1, lastError: 'STATE_CHANGED', createdAt: new Date(), updatedAt: new Date() });

    const c3 = await seedContent({ processingStatus: 'ready' });
    await seedPublication(c3.id, { publicationStatus: 'pending' });
    await seedTaskRecord({ contentId: c3.id, taskType: 'publishContent', taskStatus: 'failed', attempts: 1, lastError: 'STALE_RUNNING', createdAt: new Date(), updatedAt: new Date() });

    const summary = await recoverPending({}, {});
    expect(summary.requeuedReady).toBe(2);
    const enq = enqueuedFor('publishContent');
    expect(enq).toHaveLength(2);
    const ids = enq.map((e) => e.input.contentId).sort((a, b) => a - b);
    expect(ids).toEqual([c1.id, c3.id].sort((a, b) => a - b));
    expect(ids).not.toContain(c2.id);
    for (const e of enq) {
      const rec = await getTaskRecord(e.input.taskRecordId);
      expect(rec).toMatchObject({ taskType: 'publishContent', taskStatus: 'queued', contentId: e.input.contentId });
    }
  });
});
