// endpoints/updateContent.js — edit title, description, category, original URL
// and external media URL. When the content is already published, the existing
// Telegram destination message is edited in place (editMessageText /
// editMessageCaption) and the sync result is reported without hiding the fact
// that the database update succeeded.

import { api, db } from 'sdk';
import { eq } from 'sdk/db';
import { content, media, publications, shortLinks } from '../schema.js';
import { defineEndpoint } from '../lib/endpoint.js';
import { AppError, asAppError } from '../lib/errors.js';
import {
  CONTENT_CATEGORIES,
  CONTENT_STATUS,
  PUBLICATION_STATUS,
  TASK_TYPE,
} from '../lib/constants.js';
import {
  invalid,
  parseOptionalEnum,
  parseRequiredString,
  parseOptionalString,
} from '../lib/validate.js';
import {
  ensurePublication,
  getActiveShortLink,
  getContentRow,
  getMediaRow,
  getPublicationRow,
  toPositiveInt,
} from '../lib/repository.js';
import { validateTextFields, validateCategory } from '../lib/content-validation.js';
import { validateOriginalUrl, validateMediaUrl } from '../lib/urls.js';
import { getSetting } from '../lib/settings.js';
import { buildPostText } from '../lib/telegram-post.js';
import { redact } from '../lib/redaction.js';
import { logActivity, logError } from '../lib/logger.js';
import { queueTaskForContent } from '../lib/dispatch.js';
import { ensurePublishTaskQueued } from '../lib/dispatch.js';
import { toIso } from '../lib/dates.js';

async function syncPublishedMessage({ contentRow, mediaRow, publication, shortLink }) {
  if (!publication || publication.publicationStatus !== PUBLICATION_STATUS.PUBLISHED) {
    return { attempted: false, updated: false, reason: 'NOT_PUBLISHED' };
  }
  if (!publication.destinationGroupId || !publication.destinationMessageId) {
    return { attempted: false, updated: false, reason: 'NO_TELEGRAM_MESSAGE' };
  }
  if (!shortLink) {
    return { attempted: false, updated: false, reason: 'NO_SHORT_LINK' };
  }
  const hasMedia = Boolean(mediaRow && (mediaRow.mediaType === 'photo' || mediaRow.mediaType === 'video'));
  const postText = buildPostText(
    { title: contentRow.title, description: contentRow.description },
    shortLink.shortUrl,
    { caption: hasMedia },
  );
  try {
    if (hasMedia) {
      await api.editMessageCaption({
        chat_id: publication.destinationGroupId,
        message_id: Number(publication.destinationMessageId),
        caption: postText,
      });
    } else {
      await api.editMessageText({
        chat_id: publication.destinationGroupId,
        message_id: Number(publication.destinationMessageId),
        text: postText,
        link_preview_options: { is_disabled: false },
      });
    }
    return { attempted: true, updated: true };
  } catch (err) {
    const safe = redact(err && err.message ? err.message : 'Telegram message edit failed.', 200);
    await logError({ module: 'endpoint.updateContent', code: 'TELEGRAM_API_ERROR', message: safe, contentId: contentRow.id });
    return { attempted: true, updated: false, error: safe };
  }
}

export default defineEndpoint('updateContent', async (input, { admin }) => {
  const contentId = toPositiveInt(input.contentId !== undefined ? input.contentId : input.id);
  if (!contentId) throw invalid('contentId must be a positive integer.');
  const row = await getContentRow(contentId);
  if (!row) throw new AppError('CONTENT_NOT_FOUND', 'Content was not found.');

  const mediaRow = await getMediaRow(row.id);
  const publication = await getPublicationRow(row.id);

  const nextTitle = input.title !== undefined ? parseRequiredString(input.title, 'title', { max: 300 }) : row.title;
  const nextDescription = input.description !== undefined
    ? parseRequiredString(input.description, 'description', { max: 3000 })
    : row.description;
  const textCheck = validateTextFields({ title: nextTitle, description: nextDescription });
  if (!textCheck.ok) throw new AppError(textCheck.code, textCheck.message);

  const nextCategory = input.category !== undefined
    ? parseOptionalEnum(input.category, CONTENT_CATEGORIES, 'category') || 'general'
    : (row.category || 'general');
  const categoryCheck = validateCategory(nextCategory);
  if (!categoryCheck.ok) throw new AppError(categoryCheck.code, categoryCheck.message);

  const allowHttp = (await getSetting('allowHttpUrls')) === true;
  const allowHttpMedia = (await getSetting('allowHttpMedia')) === true;
  let nextOriginalUrl = row.originalUrl;
  const urlChanged = input.originalUrl !== undefined && String(input.originalUrl).trim() !== row.originalUrl;
  if (urlChanged) {
    const check = validateOriginalUrl(String(input.originalUrl), { allowHttp });
    if (!check.ok) throw new AppError(check.code, check.message);
    nextOriginalUrl = check.value;
    if (publication && publication.publicationStatus === PUBLICATION_STATUS.PUBLISHED) {
      throw new AppError('ALREADY_PUBLISHED', 'The original URL cannot be changed after publishing. Edit the title, description or category, or delete and resubmit the content.');
    }
  }

  let mediaChanged = false;
  let nextMedia = null;
  const mediaProvided = input.mediaUrl !== undefined;
  if (mediaProvided) {
    const rawMediaUrl = typeof input.mediaUrl === 'string' ? input.mediaUrl.trim() : '';
    if (rawMediaUrl) {
      const mediaTypeInput = input.mediaType !== undefined
        ? String(input.mediaType).trim().toLowerCase()
        : (mediaRow?.mediaType === 'photo' || mediaRow?.mediaType === 'video' ? mediaRow.mediaType : 'photo');
      if (mediaTypeInput !== 'photo' && mediaTypeInput !== 'video') throw invalid('mediaType must be photo or video.');
      const check = validateMediaUrl(rawMediaUrl, { allowHttp: allowHttpMedia });
      if (!check.ok) throw new AppError(check.code, check.message);
      const existingUrl = mediaRow?.mediaUrl || '';
      if (existingUrl !== check.value || mediaRow?.mediaType !== mediaTypeInput) {
        if (publication && publication.publicationStatus === PUBLICATION_STATUS.PUBLISHED) {
          throw new AppError('ALREADY_PUBLISHED', 'Media cannot be changed after publishing. Delete and resubmit the content to change media.');
        }
        mediaChanged = true;
        nextMedia = { mediaType: mediaTypeInput, mediaUrl: check.value };
      }
    } else if (mediaRow) {
      if (publication && publication.publicationStatus === PUBLICATION_STATUS.PUBLISHED) {
        throw new AppError('ALREADY_PUBLISHED', 'Media cannot be removed after publishing. Delete and resubmit the content to change media.');
      }
      mediaChanged = true;
      nextMedia = null;
    }
  }

  const now = new Date();
  const updates = {
    title: textCheck.title,
    description: textCheck.description,
    category: categoryCheck.category,
    originalUrl: nextOriginalUrl,
    updatedAt: now,
  };
  if (mediaChanged) {
    updates.contentType = nextMedia && nextMedia.mediaType === 'video' ? 'video' : 'website';
  }

  // If the destination URL changed, retire the old short link and re-run the
  // pipeline. Publication rows are reset only for non-published content.
  let requeueProcessing = false;
  if (urlChanged) {
    await db.update(shortLinks)
      .set({ status: 'inactive' })
      .where(eq(shortLinks.contentId, row.id))
      .run();
    updates.processingStatus = CONTENT_STATUS.RECEIVED;
    updates.lastError = null;
    requeueProcessing = true;
  }

  await db.update(content).set(updates).where(eq(content.id, row.id)).run();

  if (mediaChanged) {
    if (nextMedia) {
      if (mediaRow) {
        await db.update(media).set({
          mediaType: nextMedia.mediaType,
          mediaUrl: nextMedia.mediaUrl,
          telegramFileId: null,
          fileUniqueId: null,
          fileSize: null,
        }).where(eq(media.id, mediaRow.id)).run();
      } else {
        await db.insert(media).values({
          contentId: row.id,
          telegramFileId: null,
          fileUniqueId: null,
          mediaType: nextMedia.mediaType,
          mediaUrl: nextMedia.mediaUrl,
          fileSize: null,
          createdAt: now,
        }).run();
      }
    } else if (mediaRow) {
      await db.delete(media).where(eq(media.id, mediaRow.id)).run();
    }
  }

  let telegram = { attempted: false, updated: false, reason: null };
  let requeued = false;
  if (urlChanged) {
    if (publication) {
      await db.update(publications).set({
        publicationStatus: PUBLICATION_STATUS.PENDING,
        attempts: 0,
        lastError: null,
        destinationMessageId: null,
        destinationGroupId: null,
        publishedAt: null,
        updatedAt: now,
      }).where(eq(publications.id, publication.id)).run();
    } else {
      await ensurePublication(row.id);
    }
    const queued = await queueTaskForContent({ contentId: row.id, taskType: TASK_TYPE.PROCESS_CONTENT });
    requeued = Boolean(queued.queued);
    telegram = { attempted: false, updated: false, reason: 'REPROCESSING_REQUIRED' };
  } else if (publication && publication.publicationStatus === PUBLICATION_STATUS.PUBLISHED) {
    const updatedRow = await getContentRow(row.id);
    const updatedMedia = await getMediaRow(row.id);
    const activeLink = await getActiveShortLink(row.id);
    telegram = await syncPublishedMessage({
      contentRow: updatedRow,
      mediaRow: updatedMedia,
      publication,
      shortLink: activeLink,
    });
  }

  await logActivity({
    adminId: admin.id,
    action: 'content.update',
    targetType: 'content',
    targetId: String(row.id),
  });

  const updated = await getContentRow(row.id);
  const updatedMedia = await getMediaRow(row.id);
  const updatedPublication = await getPublicationRow(row.id);
  return {
    content: {
      id: updated.id,
      title: updated.title,
      description: updated.description,
      originalUrl: updated.originalUrl,
      contentType: updated.contentType,
      category: updated.category ?? 'general',
      processingStatus: updated.processingStatus,
      updatedAt: toIso(updated.updatedAt),
    },
    media: updatedMedia ? {
      mediaType: updatedMedia.mediaType,
      mediaUrl: updatedMedia.mediaUrl ?? null,
    } : null,
    publication: updatedPublication ? {
      id: updatedPublication.id,
      publicationStatus: updatedPublication.publicationStatus,
      attempts: updatedPublication.attempts,
      destinationMessageId: updatedPublication.destinationMessageId ?? null,
      publishedAt: toIso(updatedPublication.publishedAt),
    } : null,
    telegram,
    requeuedForProcessing: requeueProcessing,
    queued: requeued,
  };
});
