// tasks/publishContent.js — initial publication of ready content.

import { TASK_TYPE } from '../lib/constants.js';
import { beginTaskRecord } from '../lib/task-store.js';
import { deferIfPaused, runPublicationAttempt } from '../lib/publisher.js';
import { handleTaskCrash } from '../lib/task-runner.js';

const TASK_TYPE_NAME = TASK_TYPE.PUBLISH_CONTENT;

export default async function publishContent(input) {
  const contentId = Number(input && input.contentId);
  const taskRecordId = input && input.taskRecordId;
  if (!Number.isInteger(contentId) || contentId <= 0) return;

  try {
    // Pause check happens before claiming so paused deferrals never consume an attempt.
    if (await deferIfPaused({ contentId, taskRecordId, taskType: TASK_TYPE_NAME })) return;
    const claim = await beginTaskRecord(taskRecordId, TASK_TYPE_NAME);
    if (!claim.ok) return;
    await runPublicationAttempt({ contentId, taskRecordId, taskType: TASK_TYPE_NAME, mode: 'initial' });
  } catch (err) {
    await handleTaskCrash(TASK_TYPE_NAME, err, { contentId, taskRecordId });
  }
}
