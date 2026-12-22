// tasks/processContent.js — orchestrates validation and provider selection.
// States: received → validating → validated → provider_pending | shortening
//         (→ ready + publish task when a short link already exists).

import { CONTENT_STATUS, TASK_STATUS, TASK_TYPE } from '../lib/constants.js';
import { beginTaskRecord, finishTaskRecord } from '../lib/task-store.js';
import {
  ensurePublication,
  getActiveShortLink,
  getContentRow,
  getMediaRow,
  setContentState,
} from '../lib/repository.js';
import { validateStoredContent } from '../lib/content-validation.js';
import { getSetting } from '../lib/settings.js';
import { resolveProviderSelection } from '../lib/providers/selection.js';
import { queueTaskForContent } from '../lib/dispatch.js';
import { notifyAdmins } from '../lib/notify.js';
import { handleTaskCrash } from '../lib/task-runner.js';

// States that mean validation/selection already finished or is owned by another task.
const SKIP_STATES = new Set([
  CONTENT_STATUS.SHORTENING,
  CONTENT_STATUS.READY,
  CONTENT_STATUS.PUBLISHING,
  CONTENT_STATUS.PUBLISHED,
  CONTENT_STATUS.RETRY_WAIT,
  CONTENT_STATUS.REJECTED,
]);

export default async function processContent(input) {
  const taskType = TASK_TYPE.PROCESS_CONTENT;
  const contentId = Number(input && input.contentId);
  const taskRecordId = input && input.taskRecordId;
  if (!Number.isInteger(contentId) || contentId <= 0) return;

  try {
    const claim = await beginTaskRecord(taskRecordId, taskType);
    if (!claim.ok) return;

    const content = await getContentRow(contentId);
    if (!content) {
      await finishTaskRecord(taskRecordId, TASK_STATUS.FAILED, 'CONTENT_NOT_FOUND');
      return;
    }
    if (SKIP_STATES.has(content.processingStatus)) {
      await finishTaskRecord(taskRecordId, TASK_STATUS.DONE, `SKIPPED:${content.processingStatus}`);
      return;
    }

    await setContentState(contentId, CONTENT_STATUS.VALIDATING, { lastError: null });
    const allowHttp = (await getSetting('allowHttpUrls')) === true;
    const allowHttpMedia = (await getSetting('allowHttpMedia')) === true;
    const mediaRow = await getMediaRow(contentId);
    const validation = validateStoredContent({ ...content, media: mediaRow || null }, { allowHttp, allowHttpMedia });
    if (!validation.ok) {
      const note = `${validation.code}: ${validation.message}`;
      await setContentState(contentId, CONTENT_STATUS.REJECTED, { lastError: note });
      await finishTaskRecord(taskRecordId, TASK_STATUS.DONE, null);
      await notifyAdmins(`❌ Content #${contentId} “${String(content.title).slice(0, 120)}” was rejected during validation: ${validation.message}`);
      return;
    }

    await setContentState(contentId, CONTENT_STATUS.VALIDATED, { lastError: null });
    await ensurePublication(contentId);

    // Resume path: a short link already exists (e.g. manual retry after a
    // publication failure) → skip provider selection entirely.
    const existingLink = await getActiveShortLink(contentId);
    if (existingLink) {
      await setContentState(contentId, CONTENT_STATUS.READY, { lastError: null });
      const queued = await queueTaskForContent({ contentId, taskType: TASK_TYPE.PUBLISH_CONTENT });
      await finishTaskRecord(
        taskRecordId,
        TASK_STATUS.DONE,
        queued.queued ? null : 'TASK_QUEUE_ERROR: publish enqueue failed; recovery pending',
      );
      return;
    }

    const selection = await resolveProviderSelection();
    if (!selection.ok) {
      const note = `${selection.code}: ${selection.message}`;
      await setContentState(contentId, CONTENT_STATUS.PROVIDER_PENDING, { lastError: note });
      await finishTaskRecord(taskRecordId, TASK_STATUS.DONE, note);
      return;
    }

    await setContentState(contentId, CONTENT_STATUS.SHORTENING, { lastError: null });
    const queued = await queueTaskForContent({ contentId, taskType: TASK_TYPE.GENERATE_SHORT_LINK });
    await finishTaskRecord(
      taskRecordId,
      TASK_STATUS.DONE,
      queued.queued ? null : 'TASK_QUEUE_ERROR: link enqueue failed; recovery pending',
    );
    return;
  } catch (err) {
    await handleTaskCrash(taskType, err, { contentId, taskRecordId });
  }
}
