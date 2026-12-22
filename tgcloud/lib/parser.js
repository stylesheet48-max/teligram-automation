// Parses one Telegram submission message into LinkFlow content fields.
// Supported format (labels are case-insensitive, one field per message):
//
//   Title: Example title
//   Description: Longer explanation of the content.
//   URL: https://example.com/watch/123
//   Media: https://cdn.example.com/photo.jpg   (optional, external URL only)
//   Category: links                            (optional; built-in or custom)
//
// Telegram attachments (photo/video/document/file_id) are rejected. Unlabeled
// content is rejected with a clear explanation rather than guessed.

import { CONTENT_CATEGORIES, CONTENT_CATEGORY_LABELS, CATEGORY_ALIASES, DEFAULT_CONTENT_CATEGORY, LIMITS } from './constants.js';
import { validateOriginalUrl, validateMediaUrl } from './urls.js';

const LABEL_ALIASES = new Map([
  ['title', 'title'],
  ['description', 'description'],
  ['url', 'url'],
  ['original url', 'url'],
  ['link', 'url'],
  ['media', 'media'],
  ['media url', 'media'],
  ['image', 'media'],
  ['image url', 'media'],
  ['photo', 'media'],
  ['photo url', 'media'],
  ['video', 'media'],
  ['video url', 'media'],
  ['category', 'category'],
]);

const LABEL_DISPLAY = { title: 'Title', description: 'Description', url: 'URL', media: 'Media URL', category: 'Category' };

const VIDEO_EXTENSION_RE = /\.(mp4|webm|mov|m4v|mkv|avi)(?:$|[?#])/i;

export const SUBMISSION_FORMAT_HELP =
  'Send one message with these labels:\n' +
  'Title: <required>\n' +
  'Description: <required>\n' +
  'URL: https://example.com/page\n' +
  'Optional: Media: https://example.com/photo.jpg (external URL only; Telegram attachments are rejected).\n' +
  `Optional: Category: ${CONTENT_CATEGORIES.join(' | ')} | <custom category>`;

export const SUBMISSION_CATEGORY_LABEL_HELP = CONTENT_CATEGORIES.map((slug) => `${CONTENT_CATEGORY_LABELS[slug]} (${slug})`).join(', ');

function reject(code, message) {
  return { ok: false, code, message };
}

function extractSupportedMedia(message) {
  // External-URL-only policy: never persist or accept Telegram file_id values.
  const attachmentKeys = ['photo', 'video', 'document', 'animation', 'audio', 'voice', 'video_note', 'sticker', 'contact', 'location', 'venue', 'poll', 'dice', 'story', 'paid_media'];
  for (const key of attachmentKeys) {
    if (message[key] !== undefined && message[key] !== null) {
      if (key === 'document' || key === 'animation' || key === 'audio' || key === 'voice' || key === 'video_note' || key === 'sticker' || key === 'contact' || key === 'location' || key === 'venue' || key === 'poll' || key === 'dice' || key === 'story' || key === 'paid_media') {
        return reject('INVALID_INPUT', 'Only text, photo, or video submissions using external URLs are supported. Telegram attachments are not accepted; remove the attachment and send a Media: https://... URL.');
      }
      return reject('INVALID_INPUT', 'Telegram photo/video attachments are not accepted. Remove the attachment and provide an external Media: https://... URL instead.');
    }
  }
  return { ok: true, media: null };
}

function mediaTypeFor(labelKey, url) {
  if (labelKey === 'video') return 'video';
  if (labelKey === 'photo' || labelKey === 'image' || labelKey === 'photo url' || labelKey === 'image url') return 'photo';
  return VIDEO_EXTENSION_RE.test(url) ? 'video' : 'photo';
}

export function parseSubmission(message, { allowHttp = false, allowHttpMedia = false, customCategories = [] } = {}) {
  if (!message || typeof message !== 'object') {
    return reject('INVALID_INPUT', 'No message content was received.');
  }

  const attachmentCheck = extractSupportedMedia(message);
  if (!attachmentCheck.ok) return attachmentCheck;

  const rawText = typeof message.text === 'string'
    ? message.text
    : typeof message.caption === 'string'
      ? message.caption
      : '';
  const text = rawText.replace(/\r\n?/g, '\n').trim();
  if (!text) {
    return reject('INVALID_INPUT', `Title, Description and URL are required.\n${SUBMISSION_FORMAT_HELP}`);
  }

  const fields = { title: '', description: '', url: '', media: '', category: '' };
  const seen = new Set();
  let current = null;
  let mediaLabelKey = null;

  for (const line of text.split('\n')) {
    const match = /^\s*(title|description|url|original\s+url|link|media|media\s+url|image|image\s+url|photo|photo\s+url|video|video\s+url|category)\s*:\s*(.*)$/i.exec(line);
    if (match) {
      const key = match[1].toLowerCase().replace(/\s+/g, ' ');
      const field = LABEL_ALIASES.get(key);
      if (seen.has(field)) {
        return reject('INVALID_INPUT', `The ${LABEL_DISPLAY[field]} field is specified more than once. Please send one Title, one Description and one URL.`);
      }
      seen.add(field);
      current = field;
      if (field === 'media') mediaLabelKey = key;
      fields[field] = match[2].trim();
      continue;
    }

    if (line.trim() === '') continue;

    if (current) {
      fields[current] = `${fields[current]}\n${line}`.trim();
    } else {
      return reject('INVALID_INPUT', `The message must use Title:, Description: and URL: labels.\n${SUBMISSION_FORMAT_HELP}`);
    }
  }

  if (!seen.has('title') || !fields.title.trim()) {
    return reject('INVALID_INPUT', `Title is required.\n${SUBMISSION_FORMAT_HELP}`);
  }
  if (!seen.has('description') || !fields.description.trim()) {
    return reject('INVALID_INPUT', `Description is required.\n${SUBMISSION_FORMAT_HELP}`);
  }
  if (!seen.has('url') || !fields.url.trim()) {
    return reject('INVALID_INPUT', `URL is required.\n${SUBMISSION_FORMAT_HELP}`);
  }

  const title = fields.title.replace(/\s+/g, ' ').trim();
  const description = fields.description.trim();
  if (title.length < LIMITS.TITLE_MIN_LENGTH) {
    return reject('INVALID_INPUT', 'Title is required.');
  }
  if (title.length > LIMITS.MAX_TITLE_LENGTH) {
    return reject('INVALID_INPUT', `Title must be at most ${LIMITS.MAX_TITLE_LENGTH} characters.`);
  }
  if (description.length < LIMITS.DESCRIPTION_MIN_LENGTH) {
    return reject('INVALID_INPUT', 'Description is required.');
  }
  if (description.length > LIMITS.MAX_DESCRIPTION_LENGTH) {
    return reject('INVALID_INPUT', `Description must be at most ${LIMITS.MAX_DESCRIPTION_LENGTH} characters.`);
  }

  const rawUrl = fields.url.trim();
  if (/[\s\n]/.test(rawUrl)) {
    return reject('INVALID_URL', 'URL must be a single valid web address.');
  }
  const urlResult = validateOriginalUrl(rawUrl, { allowHttp });
  if (!urlResult.ok) {
    return reject(urlResult.code, urlResult.message);
  }

  let category = DEFAULT_CONTENT_CATEGORY;
  const rawCategory = fields.category.trim().toLowerCase();
  if (rawCategory) {
    const customSet = new Set((Array.isArray(customCategories) ? customCategories : []).map((item) => String(item).toLowerCase()));
    let candidate = rawCategory;
    if (!CONTENT_CATEGORIES.includes(candidate)) {
      if (Object.prototype.hasOwnProperty.call(CATEGORY_ALIASES, candidate)) candidate = CATEGORY_ALIASES[candidate];
      else if (!customSet.has(candidate)) {
        return reject('INVALID_INPUT', `Category must be one of: ${CONTENT_CATEGORIES.join(', ')} or a configured custom category.`);
      }
    }
    category = candidate;
  }

  let media = null;
  const rawMediaUrl = fields.media.trim();
  if (rawMediaUrl) {
    if (/[\s\n]/.test(rawMediaUrl)) {
      return reject('INVALID_URL', 'Media URL must be a single valid web address.');
    }
    const mediaResult = validateMediaUrl(rawMediaUrl, { allowHttp: allowHttpMedia });
    if (!mediaResult.ok) {
      return reject(mediaResult.code, mediaResult.message);
    }
    media = {
      mediaType: mediaTypeFor(mediaLabelKey, mediaResult.value),
      mediaUrl: mediaResult.value,
      mediaHost: mediaResult.hostname,
      telegramFileId: null,
      fileUniqueId: null,
      fileSize: null,
    };
  }

  return {
    ok: true,
    value: {
      title,
      description,
      originalUrl: urlResult.value,
      contentType: media && media.mediaType === 'video' ? 'video' : 'website',
      category,
      media,
    },
  };
}
