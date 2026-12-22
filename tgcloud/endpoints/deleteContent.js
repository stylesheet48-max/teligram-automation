// endpoints/deleteContent.js — deletes content and related rows. If the content
// was published, the Telegram destination message is deleted first; a failed
// deletion keeps the local record so the admin can retry safely.

import { api, db } from 'sdk';
import { eq } from 'sdk/db';
import { content, media, publications, shortLinks, taskRecords } from '../schema.js';
import { defineEndpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import { invalid } from '../lib/validate.js';
import { getContentRow, getPublicationRow, toPositiveInt } from '../lib/repository.js';
import { CONTENT_STATUS, PUBLICATION_STATUS } from '../lib/constants.js';
import { logActivity, logError } from '../lib/logger.js';
import { redact } from '../lib/redaction.js';

function isAlreadyDeleted(err) {
  const text = String(err && (err.description || err.message) || '').toLowerCase();
  return Number(err && err.code) === 400 && /message to delete not found|message_id_invalid/.test(text);
}

export default defineEndpoint('deleteContent', async (input, { admin }) => {
  const contentId = toPositiveInt(input.contentId !== undefined ? input.contentId : input.id);
  if (!contentId) throw invalid('contentId must be a positive integer.');
  const row = await getContentRow(contentId);
  if (!row) throw new AppError('CONTENT_NOT_FOUND', 'Content was not found.');
  const publication = await getPublicationRow(row.id);

  if (row.processingStatus === CONTENT_STATUS.PUBLISHING
    || (publication && publication.publicationStatus === PUBLICATION_STATUS.PUBLISHING)) {
    throw invalid('Content publication is in progress and cannot be deleted. Wait for it to finish first.');
  }

  if (!input.skipTelegram && publication
    && publication.publicationStatus === PUBLICATION_STATUS.PUBLISHED
    && publication.destinationGroupId && publication.destinationMessageId) {
    try {
      await api.deleteMessage({
        chat_id: publication.destinationGroupId,
        message_id: Number(publication.destinationMessageId),
      });
    } catch (err) {
      if (!isAlreadyDeleted(err)) {
        const safe = redact(err && err.message ? err.message : 'Telegram message deletion failed.', 200);
        await logError({ module: 'endpoint.deleteContent', code: 'TELEGRAM_API_ERROR', message: safe, contentId: row.id });
        throw new AppError('TELEGRAM_API_ERROR', 'Telegram did not confirm deletion of the published message. The content record was kept; try again.');
      }
    }
  }

  // Delete child rows first (no foreign keys exist).
  await db.delete(taskRecords).where(eq(taskRecords.contentId, row.id)).run();
  await db.delete(shortLinks).where(eq(shortLinks.contentId, row.id)).run();
  await db.delete(publications).where(eq(publications.contentId, row.id)).run();
  await db.delete(media).where(eq(media.contentId, row.id)).run();
  await db.delete(content).where(eq(content.id, row.id)).run();

  await logActivity({
    adminId: admin.id,
    action: 'content.delete',
    targetType: 'content',
    targetId: String(row.id),
  });

  return {
    deleted: true,
    contentId: row.id,
    telegramDeleted: Boolean(publication && publication.publicationStatus === PUBLICATION_STATUS.PUBLISHED),
  };
});
