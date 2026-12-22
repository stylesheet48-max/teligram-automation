// tasks/retryPublication.js — one bounded retry attempt after a confirmed
// retryable failure (Telegram 429). Runs only when publication is retry_wait.

import { TASK_TYPE } from '../lib/constants.js';
import { beginTaskRecord } from '../lib/task-store.js';
import { deferIfPaused, runPublicationAttempt } from '../lib/publisher.js';
import { handleTaskCrash } from '../lib/task-runner.js';

const TASK_TYPE_NAME = TASK_TYPE.RETRY_PUBLICATION;

export default async function retryPublication(input) {
  const contentId = Number(input && input.contentId);
  const taskRecordId = input && input.taskRecordId;
  if (!Number.isInteger(contentId) || contentId <= 0) return;

  try {
    if (await deferIfPaused({ contentId, taskRecordId, taskType: TASK_TYPE_NAME })) return;
    const claim = await beginTaskRecord(taskRecordId, TASK_TYPE_NAME);
    if (!claim.ok) return;
    await runPublicationAttempt({ contentId, taskRecordId, taskType: TASK_TYPE_NAME, mode: 'retry' });
  } catch (err) {
    await handleTaskCrash(TASK_TYPE_NAME, err, { contentId, taskRecordId });
  }
}
