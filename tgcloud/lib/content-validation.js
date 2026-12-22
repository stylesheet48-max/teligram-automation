// Validates persisted/edited content before link generation or publication
// (defense in depth against tampered/legacy rows and settings changes such as
// disabling HTTP).

import { CATEGORY_SLUG_PATTERN, CONTENT_TYPES, LIMITS } from './constants.js';
import { canonicalCategory } from './categories.js';
import { validateOriginalUrl, validateMediaUrl } from './urls.js';

export function validateTextFields({ title, description }) {
  const cleanTitle = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim() : '';
  const cleanDescription = typeof description === 'string' ? description.trim() : '';
  if (cleanTitle.length < LIMITS.TITLE_MIN_LENGTH) return { ok: false, code: 'INVALID_INPUT', message: 'Title is required.' };
  if (cleanTitle.length > LIMITS.MAX_TITLE_LENGTH) return { ok: false, code: 'INVALID_INPUT', message: `Title must be at most ${LIMITS.MAX_TITLE_LENGTH} characters.` };
  if (cleanDescription.length < LIMITS.DESCRIPTION_MIN_LENGTH) return { ok: false, code: 'INVALID_INPUT', message: 'Description is required.' };
  if (cleanDescription.length > LIMITS.MAX_DESCRIPTION_LENGTH) return { ok: false, code: 'INVALID_INPUT', message: `Description must be at most ${LIMITS.MAX_DESCRIPTION_LENGTH} characters.` };
  return { ok: true, title: cleanTitle, description: cleanDescription };
}

export function validateCategory(value) {
  const category = canonicalCategory(value ?? 'links');
  if (!category || category.length > LIMITS.MAX_CATEGORY_LENGTH || !CATEGORY_SLUG_PATTERN.test(category)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'Category must be a built-in or valid custom category slug.' };
  }
  return { ok: true, category };
}

export function validateMediaFields(media, { allowHttpMedia = false } = {}) {
  if (!media || typeof media !== 'object') return { ok: true, media: null };
  const mediaType = media.mediaType;
  if (mediaType !== 'photo' && mediaType !== 'video') {
    return { ok: false, code: 'INVALID_INPUT', message: 'Media type must be photo or video.' };
  }
  if (media.telegramFileId || media.fileUniqueId) {
    return { ok: false, code: 'INVALID_INPUT', message: 'Telegram file_id media is not accepted. Use an external HTTPS media URL.' };
  }
  const rawUrl = typeof media.mediaUrl === 'string' ? media.mediaUrl.trim() : '';
  if (!rawUrl) return { ok: false, code: 'INVALID_URL', message: 'A valid external media URL is required.' };
  const check = validateMediaUrl(rawUrl, { allowHttp: allowHttpMedia });
  if (!check.ok) return { ok: false, code: check.code, message: check.message };
  return { ok: true, media: { mediaType, mediaUrl: check.value, mediaHost: check.hostname } };
}

export function validateStoredContent(row, { allowHttp = false, allowHttpMedia = false } = {}) {
  if (!row) return { ok: false, code: 'CONTENT_NOT_FOUND', message: 'Content was not found.' };
  const text = validateTextFields(row);
  if (!text.ok) return text;
  if (!CONTENT_TYPES.includes(row.contentType)) return { ok: false, code: 'INVALID_INPUT', message: 'Unsupported content type.' };

  const urlResult = validateOriginalUrl(row.originalUrl, { allowHttp });
  if (!urlResult.ok) return { ok: false, code: urlResult.code, message: urlResult.message };

  const category = validateCategory(row.category ?? 'links');
  if (!category.ok) return category;

  let media = null;
  if (row.media && typeof row.media === 'object') {
    const mediaCheck = validateMediaFields(row.media, { allowHttpMedia });
    if (!mediaCheck.ok) return mediaCheck;
    media = mediaCheck.media;
  }

  return {
    ok: true,
    value: {
      title: text.title,
      description: text.description,
      originalUrl: urlResult.value,
      contentType: row.contentType,
      category: category.category,
      media,
    },
  };
}
