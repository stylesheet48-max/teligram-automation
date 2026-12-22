// Shared crash handling for background tasks. Tasks run at most once with no
// automatic retries; an unexpected exception is logged and the record and
// content are moved to a safe, admin-visible state.

import { CONTENT_STATUS, TASK_STATUS } from './constants.js';
import { AppError } from './errors.js';
import { logError } from './logger.js';
import { notifyAdmins } from './notify.js';
import { redact } from './redaction.js';
import { getContentRow, setContentState } from './repository.js';
import { finishTaskRecord } from './task-store.js';

export async function handleTaskCrash(taskName, err, { contentId = null, taskRecordId = null } = {}) {
  const code = err instanceof AppError ? err.code : 'INTERNAL_ERROR';
  const message = redact(err && err.message ? `${code}: ${err.message}` : code, 480);
  try {
    await logError({ module: `task.${taskName}`, code, error: err, contentId });
  } catch {
    // ignore logging failures
  }
  if (taskRecordId !== null && taskRecordId !== undefined) {
    try {
      await finishTaskRecord(taskRecordId, TASK_STATUS.FAILED, message);
    } catch {
      // ignore
    }
  }
  if (contentId !== null && contentId !== undefined) {
    try {
      const row = await getContentRow(contentId);
      if (row && row.processingStatus !== CONTENT_STATUS.PUBLISHED && row.processingStatus !== CONTENT_STATUS.REJECTED) {
        if (row.processingStatus === CONTENT_STATUS.PUBLISHING) {
          // A send may have reached Telegram. Leave the row in `publishing` so
          // recoverPending reconciles it to unknown_needs_reconciliation; never
          // convert an in-flight send into a retryable failure here.
        } else {
          await setContentState(row.id, CONTENT_STATUS.FAILED, { lastError: message });
        }
      }
    } catch {
      // ignore
    }
  }
  try {
    await notifyAdmins(`❌ Background task ${taskName} failed${contentId !== null && contentId !== undefined ? ` for content #${contentId}` : ''}: ${message}`);
  } catch {
    // ignore
  }
}
