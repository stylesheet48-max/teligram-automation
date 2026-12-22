// endpoints/getContentDetails.js — content, media, short links, publication,
// task timeline and redacted error details, plus safe-retry guidance.

import { defineEndpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import { CONTENT_STATUS, PUBLICATION_STATUS } from '../lib/constants.js';
import {
  contentDetailDto,
  getContentRow,
  getErrorLogsForContent,
  getMediaRow,
  getProviderNameMap,
  getPublicationRow,
  getShortLinksForContent,
  getTaskRecordsForContent,
  toPositiveInt,
} from '../lib/repository.js';
import {
  errorLogDto,
  mediaDto,
  publicationDto,
  shortLinkDto,
  taskRecordDto,
} from '../lib/serializers.js';
import { redact } from '../lib/redaction.js';

function retryInfoFor(row, publication) {
  if (row.processingStatus === CONTENT_STATUS.PUBLISHED
    || (publication && publication.publicationStatus === PUBLICATION_STATUS.PUBLISHED)) {
    return {
      canRetry: false,
      requiresReconciliation: false,
      reason: 'ALREADY_PUBLISHED',
      message: 'This content has already been published.',
    };
  }
  if (row.processingStatus === CONTENT_STATUS.REJECTED) {
    return {
      canRetry: false,
      requiresReconciliation: false,
      reason: 'REJECTED',
      message: 'Rejected content cannot be retried. Submit a corrected message.',
    };
  }
  if (row.processingStatus === CONTENT_STATUS.PUBLISHING
    || (publication && publication.publicationStatus === PUBLICATION_STATUS.PUBLISHING)) {
    return {
      canRetry: false,
      requiresReconciliation: false,
      reason: 'IN_PROGRESS',
      message: 'A publication attempt is currently in progress.',
    };
  }
  if (publication && publication.publicationStatus === PUBLICATION_STATUS.UNKNOWN_NEEDS_RECONCILIATION) {
    return {
      canRetry: true,
      requiresReconciliation: true,
      reason: 'UNKNOWN_NEEDS_RECONCILIATION',
      message: 'The previous Telegram send outcome is unknown. Check the destination channel, then confirm reconciliation to retry.',
    };
  }
  return { canRetry: true, requiresReconciliation: false, reason: null, message: null };
}

export default defineEndpoint('getContentDetails', async (input) => {
  const contentId = toPositiveInt(input.contentId);
  if (!contentId) throw new AppError('INVALID_INPUT', 'contentId must be a positive integer.');

  const row = await getContentRow(contentId);
  if (!row) throw new AppError('CONTENT_NOT_FOUND', 'Content was not found.');

  const mediaRow = await getMediaRow(row.id);
  const publication = await getPublicationRow(row.id);
  const links = await getShortLinksForContent(row.id);
  const tasks = await getTaskRecordsForContent(row.id, 20);
  const errors = await getErrorLogsForContent(row.id, 10);
  const providerNames = await getProviderNameMap(links.map((link) => link.providerId));

  const detail = contentDetailDto(row);
  detail.lastError = row.lastError ? redact(row.lastError, 490) : null;

  return {
    content: detail,
    media: mediaRow ? mediaDto(mediaRow) : null,
    publication: publication ? publicationDto(publication) : null,
    shortLinks: links.map((link) => shortLinkDto(link, providerNames.get(link.providerId) || null)),
    tasks: tasks.map(taskRecordDto),
    errors: errors.map(errorLogDto),
    retryInfo: retryInfoFor(row, publication),
  };
});
