// Queue helpers that standardize task payloads. Every content task receives
// { contentId, taskRecordId } and loads the rest of its state from the DB.

import { db } from 'sdk';
import { and, asc, eq } from 'sdk/db';
import { content } from '../schema.js';
import { CONTENT_STATUS, TASK_TYPE } from './constants.js';
import { queueTask } from './task-store.js';
import { countActiveTasksForContent } from './repository.js';

export async function queueTaskForContent({ contentId, taskType, delaySeconds = null, maxAttempts = 4 }) {
  return queueTask({
    contentId,
    taskType,
    input: { contentId },
    delaySeconds,
    maxAttempts,
  });
}

/**
 * Re-dispatch content that is waiting for a provider configuration change
 * (for example after the owner enables an eligible provider). Bounded by
 * `budget` enqueues and skips content that already has an active task.
 */
export async function dispatchProviderPendingContent({ budget = 5 } = {}) {
  const candidates = await db.select().from(content)
    .where(eq(content.processingStatus, CONTENT_STATUS.PROVIDER_PENDING))
    .orderBy(asc(content.updatedAt), asc(content.id))
    .limit(50)
    .all();
  let enqueued = 0;
  for (const row of candidates) {
    if (enqueued >= budget) break;
    const active = await countActiveTasksForContent(row.id, [TASK_TYPE.PROCESS_CONTENT]);
    if (active > 0) continue;
    const result = await queueTaskForContent({ contentId: row.id, taskType: TASK_TYPE.PROCESS_CONTENT });
    if (result.queued) enqueued += 1;
  }
  return enqueued;
}

/**
 * Content that is ready with a pending publication but no active task is
 * picked up by recovery. This helper is used by endpoints after manual state
 * changes so the admin does not wait for the next recovery run.
 */
export async function ensurePublishTaskQueued(contentId) {
  const active = await countActiveTasksForContent(contentId, [TASK_TYPE.PUBLISH_CONTENT, TASK_TYPE.RETRY_PUBLICATION]);
  if (active > 0) return { queued: false, alreadyActive: true };
  const result = await queueTaskForContent({ contentId, taskType: TASK_TYPE.PUBLISH_CONTENT });
  return { queued: result.queued, taskRecordId: result.record.id, error: result.error || null };
}

export async function hasPendingProviderWork() {
  const count = await db.$count(
    content,
    and(eq(content.processingStatus, CONTENT_STATUS.PROVIDER_PENDING)),
  );
  return count > 0;
}
