// endpoints/retryContent.js — Admin: queue a safe retry after status checks.
// Ambiguous publications require explicit reconciliation confirmation and are
// never retried automatically.

import { defineEndpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import { CONTENT_STATUS, PUBLICATION_STATUS } from '../lib/constants.js';
import {
  ensurePublication,
  getContentRow,
  getPublicationRow,
  toPositiveInt,
} from '../lib/repository.js';
import { resetForManualRetry } from '../lib/publisher.js';
import { logActivity } from '../lib/logger.js';

export default defineEndpoint('retryContent', async (input, { admin }) => {
  const contentId = toPositiveInt(input.contentId);
  if (!contentId) throw new AppError('INVALID_INPUT', 'contentId must be a positive integer.');
  const confirmReconciliation = input.confirmReconciliation === true || input.confirmReconciliation === 'true';

  const contentRow = await getContentRow(contentId);
  if (!contentRow) throw new AppError('CONTENT_NOT_FOUND', 'Content was not found.');
  const publication = await ensurePublication(contentRow.id);

  if (contentRow.processingStatus === CONTENT_STATUS.PUBLISHED
    || (publication && publication.publicationStatus === PUBLICATION_STATUS.PUBLISHED)) {
    throw new AppError('ALREADY_PUBLISHED', 'This content has already been published.');
  }
  if (contentRow.processingStatus === CONTENT_STATUS.REJECTED) {
    throw new AppError('INVALID_INPUT', 'Rejected content cannot be retried. Submit a corrected message.');
  }
  if (contentRow.processingStatus === CONTENT_STATUS.PUBLISHING
    || (publication && publication.publicationStatus === PUBLICATION_STATUS.PUBLISHING)) {
    throw new AppError('INVALID_INPUT', 'A publication attempt is currently in progress. Wait for it to finish or for recovery to reconcile it.');
  }

  const result = await resetForManualRetry({
    content: contentRow,
    publication,
    confirmReconciliation,
  });
  if (!result.ok) {
    throw new AppError(result.code, result.message);
  }

  await logActivity({
    adminId: admin.id,
    action: 'content.retry',
    targetType: 'content',
    targetId: String(contentRow.id),
  });

  if (!result.queued) {
    throw new AppError('TASK_QUEUE_ERROR', 'The retry was saved but the task queue is currently unavailable; recovery will dispatch it.');
  }

  const updatedContent = await getContentRow(contentRow.id);
  const updatedPublication = await getPublicationRow(contentRow.id);
  return {
    queued: true,
    stage: result.stage,
    taskRecordId: result.taskRecordId,
    contentId: contentRow.id,
    processingStatus: updatedContent ? updatedContent.processingStatus : null,
    publicationStatus: updatedPublication ? updatedPublication.publicationStatus : null,
  };
});
