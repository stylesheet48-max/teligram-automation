// tasks/recoverPending.js — scheduled every 10 minutes.
//
// Recovers stale work conservatively and never replays ambiguous sends:
// 1. RUNNING task records older than 15 minutes (crashed task):
//    - processContent: safe to retry only while no external call happened.
//    - generateShortLink: provider outcome unknown → content `failed` (no auto retry).
//    - publish/retry: reconciled through the stale-publication sweep below.
// 2. QUEUED / SCHEDULED task records whose delivery was lost:
//    re-enqueued within an enqueue budget (<= 8 per run); each recovery
//    consumes one attempt so a record cannot be re-enqueued forever.
// 3. PUBLISHING publications older than 15 minutes → unknown_needs_reconciliation
//    (content `failed`), never re-sent automatically.
// 4. READY content with a pending publication and no active task → queued for
//    publishContent (unless automation is paused).

import { db, tasks } from 'sdk';
import { and, asc, eq, inArray } from 'sdk/db';
import { content, publications, taskRecords } from '../schema.js';
import {
  CONTENT_STATUS,
  MAX_ENQUEUES_PER_RUN,
  PUBLICATION_STATUS,
  RECOVERY_BATCH_SIZE,
  STALE_PUBLISHING_SECONDS,
  STALE_QUEUED_TASK_SECONDS,
  STALE_RUNNING_TASK_SECONDS,
  TASK_STATUS,
  TASK_TYPE,
} from '../lib/constants.js';
import { finishTaskRecord } from '../lib/task-store.js';
import {
  countActiveTasksForContent,
  getContentRow,
  getLatestTaskRecordForContent,
  getPublicationRow,
  setContentState,
} from '../lib/repository.js';
import { getSetting } from '../lib/settings.js';
import { queueTaskForContent } from '../lib/dispatch.js';
import { notifyAdmins } from '../lib/notify.js';
import { logError, logInfo } from '../lib/logger.js';
import { redactError } from '../lib/redaction.js';

const PUB_TASK_TYPES = [TASK_TYPE.PUBLISH_CONTENT, TASK_TYPE.RETRY_PUBLICATION];
const WAITING_STATUSES = [TASK_STATUS.QUEUED, TASK_STATUS.SCHEDULED];
const SCHEDULED_GRACE_SECONDS = 60;
const READY_TASK_COOLDOWN_MS = 3600 * 1000;

function toMillis(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value * 1000;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

async function canResumeRecord(record) {
  if (!record.contentId) return false;
  const row = await getContentRow(record.contentId);
  if (!row) return false;
  const status = row.processingStatus;
  switch (record.taskType) {
    case TASK_TYPE.PROCESS_CONTENT:
      return status === CONTENT_STATUS.RECEIVED
        || status === CONTENT_STATUS.VALIDATING
        || status === CONTENT_STATUS.VALIDATED
        || status === CONTENT_STATUS.PROVIDER_PENDING;
    case TASK_TYPE.GENERATE_SHORT_LINK:
      return status === CONTENT_STATUS.SHORTENING;
    case TASK_TYPE.PUBLISH_CONTENT: {
      if (status !== CONTENT_STATUS.READY) return false;
      const pub = await getPublicationRow(row.id);
      return Boolean(pub) && pub.publicationStatus === PUBLICATION_STATUS.PENDING;
    }
    case TASK_TYPE.RETRY_PUBLICATION: {
      if (status !== CONTENT_STATUS.RETRY_WAIT) return false;
      const pub = await getPublicationRow(row.id);
      return Boolean(pub) && pub.publicationStatus === PUBLICATION_STATUS.RETRY_WAIT;
    }
    default:
      return false;
  }
}

async function handleStaleRunning(record, summary, nowMs) {
  const at = new Date(nowMs);
  if (record.taskType === TASK_TYPE.PROCESS_CONTENT) {
    await finishTaskRecord(record.id, TASK_STATUS.FAILED, 'STALE_RUNNING');
    const row = record.contentId ? await getContentRow(record.contentId) : null;
    if (row && (row.processingStatus === CONTENT_STATUS.VALIDATING || row.processingStatus === CONTENT_STATUS.VALIDATED)) {
      // Nothing external happened yet (validation only) → safe to queue again.
      if (summary.enqueues < MAX_ENQUEUES_PER_RUN) {
        await setContentState(row.id, CONTENT_STATUS.RECEIVED, { lastError: null });
        const queued = await queueTaskForContent({ contentId: row.id, taskType: TASK_TYPE.PROCESS_CONTENT });
        if (queued.queued) summary.enqueues += 1;
        summary.recovered += 1;
      }
    } else if (row && row.processingStatus === CONTENT_STATUS.RECEIVED) {
      if (summary.enqueues < MAX_ENQUEUES_PER_RUN) {
        const queued = await queueTaskForContent({ contentId: row.id, taskType: TASK_TYPE.PROCESS_CONTENT });
        if (queued.queued) summary.enqueues += 1;
        summary.recovered += 1;
      }
    } else {
      summary.skipped += 1;
    }
    return;
  }

  if (record.taskType === TASK_TYPE.GENERATE_SHORT_LINK) {
    await finishTaskRecord(record.id, TASK_STATUS.FAILED, 'STALE_RUNNING');
    const row = record.contentId ? await getContentRow(record.contentId) : null;
    if (row && row.processingStatus === CONTENT_STATUS.SHORTENING) {
      // The provider call may have created a link we never recorded. Do not
      // create another link automatically; require a manual decision.
      const message = 'PROVIDER_API_ERROR: link generation was interrupted and its outcome is unknown. Check the provider dashboard before retrying.';
      await setContentState(row.id, CONTENT_STATUS.FAILED, { lastError: message });
      await logError({ module: 'task.recoverPending', code: 'PROVIDER_API_ERROR', message, contentId: row.id });
      if (summary.reconciled < 5) {
        await notifyAdmins(`⚠️ Content #${row.id} “${String(row.title).slice(0, 120)}”: link generation was interrupted; check the provider before retrying.`);
      }
      summary.reconciled += 1;
    } else {
      summary.skipped += 1;
    }
    return;
  }

  if (PUB_TASK_TYPES.includes(record.taskType)) {
    // Publication record: finish the crashed record. If the publication was in
    // `publishing`, the stale-publication sweep in this run reconciles it.
    await finishTaskRecord(record.id, TASK_STATUS.FAILED, 'STALE_RUNNING');
    const pub = record.contentId ? await getPublicationRow(record.contentId) : null;
    if (pub && pub.publicationStatus === PUBLICATION_STATUS.PUBLISHING) {
      // handled below by reconciliation sweep (uses publication.updatedAt)
      summary.skipped += 1;
      return;
    }
    summary.skipped += 1;
    return;
  }

  await finishTaskRecord(record.id, TASK_STATUS.FAILED, 'STALE_RUNNING');
  summary.skipped += 1;
  void at;
}

export default async function recoverPending() {
  const summary = {
    scanned: 0,
    recovered: 0,
    skipped: 0,
    exhausted: 0,
    reconciled: 0,
    requeuedReady: 0,
    enqueues: 0,
    errors: 0,
  };

  try {
    const paused = (await getSetting('automationPaused')) === true;
    const nowMs = Date.now();

    // 1. Stale RUNNING records
    const running = await db.select().from(taskRecords)
      .where(eq(taskRecords.taskStatus, TASK_STATUS.RUNNING))
      .orderBy(asc(taskRecords.updatedAt), asc(taskRecords.id))
      .limit(RECOVERY_BATCH_SIZE)
      .all();
    for (const record of running) {
      summary.scanned += 1;
      if (nowMs - toMillis(record.updatedAt) < STALE_RUNNING_TASK_SECONDS * 1000) continue;
      await handleStaleRunning(record, summary, nowMs);
    }

    // 2. Stale QUEUED / SCHEDULED records that are due
    const waiting = await db.select().from(taskRecords)
      .where(inArray(taskRecords.taskStatus, WAITING_STATUSES))
      .orderBy(asc(taskRecords.updatedAt), asc(taskRecords.id))
      .limit(RECOVERY_BATCH_SIZE)
      .all();
    for (const record of waiting) {
      if (summary.enqueues >= MAX_ENQUEUES_PER_RUN) break;
      summary.scanned += 1;

      let due;
      if (record.taskStatus === TASK_STATUS.SCHEDULED && record.nextRunAt) {
        due = toMillis(record.nextRunAt) <= nowMs - SCHEDULED_GRACE_SECONDS * 1000;
      } else {
        due = nowMs - toMillis(record.updatedAt) >= STALE_QUEUED_TASK_SECONDS * 1000;
      }
      if (!due) continue;

      if (paused && PUB_TASK_TYPES.includes(record.taskType)) {
        summary.skipped += 1;
        continue;
      }

      if (record.attempts + 1 >= record.maxAttempts) {
        await finishTaskRecord(record.id, TASK_STATUS.FAILED, 'RECOVERY_EXHAUSTED');
        summary.exhausted += 1;
        continue;
      }

      if (!(await canResumeRecord(record))) {
        await finishTaskRecord(record.id, TASK_STATUS.DONE, 'RECOVERY_NOT_NEEDED');
        summary.skipped += 1;
        continue;
      }

      const claim = await db.update(taskRecords)
        .set({
          taskStatus: TASK_STATUS.QUEUED,
          nextRunAt: null,
          attempts: record.attempts + 1,
          updatedAt: new Date(nowMs),
        })
        .where(and(
          eq(taskRecords.id, record.id),
          eq(taskRecords.attempts, record.attempts),
          inArray(taskRecords.taskStatus, WAITING_STATUSES),
        ))
        .run();
      if (!claim || claim.rowsAffected !== 1) continue;

      try {
        await tasks.enqueue(record.taskType, { contentId: record.contentId, taskRecordId: record.id });
        summary.enqueues += 1;
        summary.recovered += 1;
      } catch (err) {
        summary.errors += 1;
        const message = `TASK_QUEUE_ERROR: ${redactError(err)}`;
        await db.update(taskRecords)
          .set({ lastError: message, updatedAt: new Date() })
          .where(eq(taskRecords.id, record.id))
          .run();
        await logError({ module: 'task.recoverPending', code: 'TASK_QUEUE_ERROR', error: err, contentId: record.contentId ?? null });
      }
    }

    // 3. Stale PUBLISHING publications → unknown_needs_reconciliation
    const publishing = await db.select().from(publications)
      .where(eq(publications.publicationStatus, PUBLICATION_STATUS.PUBLISHING))
      .orderBy(asc(publications.updatedAt), asc(publications.id))
      .limit(RECOVERY_BATCH_SIZE)
      .all();
    for (const pub of publishing) {
      if (nowMs - toMillis(pub.updatedAt) < STALE_PUBLISHING_SECONDS * 1000) continue;
      const at = new Date(nowMs);
      const sweep = await db.update(publications)
        .set({
          publicationStatus: PUBLICATION_STATUS.UNKNOWN_NEEDS_RECONCILIATION,
          lastError: 'PUBLICATION_RECONCILIATION_REQUIRED: Publication was interrupted while in progress. Telegram send outcome is unknown.',
          updatedAt: at,
        })
        .where(and(
          eq(publications.id, pub.id),
          eq(publications.publicationStatus, PUBLICATION_STATUS.PUBLISHING),
        ))
        .run();
      if (!sweep || sweep.rowsAffected !== 1) continue;

      await db.update(taskRecords)
        .set({ taskStatus: TASK_STATUS.FAILED, lastError: 'STALE_PUBLISHING', updatedAt: at })
        .where(and(
          eq(taskRecords.contentId, pub.contentId),
          eq(taskRecords.taskStatus, TASK_STATUS.RUNNING),
          inArray(taskRecords.taskType, PUB_TASK_TYPES),
        ))
        .run();

      const contentRow = await getContentRow(pub.contentId);
      if (contentRow) {
        await setContentState(contentRow.id, CONTENT_STATUS.FAILED, {
          lastError: 'PUBLICATION_RECONCILIATION_REQUIRED: Publication was interrupted while in progress. Telegram send outcome is unknown; check the destination channel before retrying.',
        });
        if (summary.reconciled < 5) {
          await notifyAdmins(`⚠️ Content #${contentRow.id} “${String(contentRow.title).slice(0, 120)}”: publication was interrupted mid-send. It is marked for reconciliation and will NOT be retried automatically.`);
        }
      }
      summary.reconciled += 1;
    }

    // 4. READY content with a pending publication and no active task
    if (!paused) {
      const ready = await db.select().from(content)
        .where(eq(content.processingStatus, CONTENT_STATUS.READY))
        .orderBy(asc(content.updatedAt), asc(content.id))
        .limit(25)
        .all();
      for (const row of ready) {
        if (summary.enqueues >= MAX_ENQUEUES_PER_RUN) break;
        const pub = await getPublicationRow(row.id);
        if (!pub || pub.publicationStatus !== PUBLICATION_STATUS.PENDING) continue;
        const active = await countActiveTasksForContent(row.id, PUB_TASK_TYPES);
        if (active > 0) continue;
        const latest = await getLatestTaskRecordForContent(row.id, PUB_TASK_TYPES);
        const justCrashed = latest && latest.taskStatus === TASK_STATUS.FAILED && latest.lastError === 'STALE_RUNNING';
        if (latest && !justCrashed && nowMs - toMillis(latest.createdAt) < READY_TASK_COOLDOWN_MS) continue;
        const queued = await queueTaskForContent({ contentId: row.id, taskType: TASK_TYPE.PUBLISH_CONTENT });
        if (queued.queued) {
          summary.enqueues += 1;
          summary.requeuedReady += 1;
        } else {
          summary.errors += 1;
        }
      }
    }

    logInfo('recoverPending completed', summary);
    return summary;
  } catch (err) {
    await logError({ module: 'task.recoverPending', code: 'INTERNAL_ERROR', error: err });
    return summary;
  }
}
