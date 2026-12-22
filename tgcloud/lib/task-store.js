// Task record persistence and enqueue helpers. The task platform has no task
// IDs, no automatic retries and no list API, so task_records is our durable
// state: created before enqueue, claimed atomically at start, finished after.
//
// Attempt accounting:
// - `attempts` counts dispatches that were claimed for execution (incremented
//   by beginTaskRecord) plus recovery re-dispatches. `max_attempts` bounds it.
// - A retryable failure re-schedules the SAME record with a delay. The next
//   run claims it again (attempts + 1) until max_attempts is reached.
// - An enqueue failure leaves the record queued/scheduled with last_error; the
//   recoverPending schedule re-enqueues it later.

import { tasks, db } from 'sdk';
import { and, eq, inArray } from 'sdk/db';
import { taskRecords } from '../schema.js';
import { TASK_STATUS } from './constants.js';
import { logError } from './logger.js';
import { redactError } from './redaction.js';

export async function createTaskRecord({
  contentId = null,
  taskType,
  maxAttempts = 4,
  taskStatus = TASK_STATUS.QUEUED,
  nextRunAt = null,
  lastError = null,
}) {
  const now = new Date();
  const rows = await db.insert(taskRecords)
    .values({
      contentId,
      taskType,
      taskStatus,
      attempts: 0,
      maxAttempts,
      nextRunAt: nextRunAt || null,
      lastError,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .run();
  return Array.isArray(rows) ? rows[0] : null;
}

export async function getTaskRecord(taskRecordId) {
  if (taskRecordId === null || taskRecordId === undefined) return null;
  const id = Number(taskRecordId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const row = await db.select().from(taskRecords).where(eq(taskRecords.id, id)).get();
  return row || null;
}

/**
 * Atomically claim a queued/scheduled task record for execution.
 * Returns { ok: true, record } or { ok: false, reason } (duplicate/stale run).
 */
export async function beginTaskRecord(taskRecordId, taskType) {
  if (taskRecordId === null || taskRecordId === undefined) {
    return { ok: true, record: null };
  }
  const row = await getTaskRecord(taskRecordId);
  if (!row) return { ok: false, reason: 'task_record_missing' };
  if (row.taskType !== taskType) return { ok: false, reason: 'task_type_mismatch' };
  if (row.taskStatus !== TASK_STATUS.QUEUED && row.taskStatus !== TASK_STATUS.SCHEDULED) {
    return { ok: false, reason: `task_status_${row.taskStatus}` };
  }
  if (row.attempts >= row.maxAttempts) {
    await finishTaskRecord(row.id, TASK_STATUS.FAILED, 'MAX_ATTEMPTS');
    return { ok: false, reason: 'max_attempts' };
  }
  const nextAttempts = row.attempts + 1;
  const now = new Date();
  const result = await db.update(taskRecords)
    .set({ taskStatus: TASK_STATUS.RUNNING, attempts: nextAttempts, nextRunAt: null, updatedAt: now })
    .where(and(
      eq(taskRecords.id, row.id),
      eq(taskRecords.attempts, row.attempts),
      inArray(taskRecords.taskStatus, [TASK_STATUS.QUEUED, TASK_STATUS.SCHEDULED]),
    ))
    .run();
  if (!result || result.rowsAffected !== 1) {
    return { ok: false, reason: 'task_claim_conflict' };
  }
  return { ok: true, record: { ...row, taskStatus: TASK_STATUS.RUNNING, attempts: nextAttempts, updatedAt: now } };
}

export async function finishTaskRecord(taskRecordId, status = TASK_STATUS.DONE, lastError = null) {
  if (taskRecordId === null || taskRecordId === undefined) return;
  const id = Number(taskRecordId);
  if (!Number.isInteger(id) || id <= 0) return;
  await db.update(taskRecords)
    .set({
      taskStatus: status,
      nextRunAt: null,
      lastError: lastError === null || lastError === undefined ? null : redactError(lastError),
      updatedAt: new Date(),
    })
    .where(eq(taskRecords.id, id))
    .run();
}

/**
 * Persist a task record then enqueue the task. If enqueue fails, a delayed
 * record keeps its scheduled due time; an immediate record stays queued with
 * last_error so recoverPending can re-enqueue it safely.
 */
export async function queueTask({ contentId = null, taskType, input = {}, delaySeconds = null, maxAttempts = 4 }) {
  const delayed = delaySeconds !== null && delaySeconds !== undefined;
  const delaySec = delayed ? normalizeDelaySeconds(delaySeconds) : null;
  const record = await createTaskRecord({
    contentId,
    taskType,
    maxAttempts,
    taskStatus: delayed ? TASK_STATUS.SCHEDULED : TASK_STATUS.QUEUED,
    nextRunAt: delayed ? new Date(Date.now() + delaySec * 1000) : null,
  });
  const payload = { ...input, taskRecordId: record.id };
  try {
    if (delayed) await tasks.enqueue(taskType, payload, { delay: delaySec });
    else await tasks.enqueue(taskType, payload);
    return { record, queued: true };
  } catch (err) {
    const message = `TASK_QUEUE_ERROR: ${redactError(err)}`;
    const set = { lastError: message, updatedAt: new Date() };
    if (!delayed) set.nextRunAt = null;
    await db.update(taskRecords).set(set).where(eq(taskRecords.id, record.id)).run();
    await logError({ module: 'task.queue', code: 'TASK_QUEUE_ERROR', error: err, contentId });
    return { record, queued: false, error: message };
  }
}

/** Parse a delay option to whole seconds, clamped to the 24h platform limit. */
export function normalizeDelaySeconds(delaySeconds) {
  const n = Number(delaySeconds);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(86400, Math.ceil(n));
}

/**
 * Re-enqueue the SAME task record after a retryable failure or while paused.
 * The record moves to `scheduled` with next_run_at = now + delay. The next run
 * increments attempts. If the enqueue call itself fails the record still has
 * its due time and recoverPending will re-enqueue it when due.
 */
export async function rescheduleTaskRecord(record, taskType, input = {}, delaySeconds = 0) {
  const delay = normalizeDelaySeconds(delaySeconds);
  const now = new Date();
  const dueAt = new Date(now.getTime() + delay * 1000);
  const updated = await db.update(taskRecords)
    .set({ taskStatus: TASK_STATUS.SCHEDULED, nextRunAt: dueAt, updatedAt: now })
    .where(and(
      eq(taskRecords.id, record.id),
      eq(taskRecords.attempts, record.attempts),
      eq(taskRecords.taskStatus, TASK_STATUS.RUNNING),
    ))
    .run();
  if (!updated || updated.rowsAffected !== 1) {
    return { scheduled: false, error: 'task_record_changed' };
  }
  try {
    await tasks.enqueue(taskType, { ...input, taskRecordId: record.id }, { delay });
    return { scheduled: true, delaySeconds: delay };
  } catch (err) {
    const message = `TASK_QUEUE_ERROR: ${redactError(err)}`;
    await db.update(taskRecords).set({ lastError: message, updatedAt: new Date() }).where(eq(taskRecords.id, record.id)).run();
    await logError({ module: 'task.queue', code: 'TASK_QUEUE_ERROR', error: err, contentId: record.contentId ?? null });
    return { scheduled: false, error: message, delaySeconds: delay };
  }
}

/**
 * While automation is paused, we defer a queued/scheduled publication task
 * without consuming an attempt. The record stays `scheduled` with a future
 * due time, so recovery does not pick it up early.
 */
export async function deferTaskRecord(recordId, delaySeconds) {
  const delay = normalizeDelaySeconds(delaySeconds);
  const now = new Date();
  const dueAt = new Date(now.getTime() + delay * 1000);
  const rows = await db.update(taskRecords)
    .set({ taskStatus: TASK_STATUS.SCHEDULED, nextRunAt: dueAt, updatedAt: now })
    .where(and(
      eq(taskRecords.id, recordId),
      inArray(taskRecords.taskStatus, [TASK_STATUS.QUEUED, TASK_STATUS.SCHEDULED]),
    ))
    .run();
  return { updated: Boolean(rows && rows.rowsAffected === 1), dueAt };
}
