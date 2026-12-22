// Telegram post formatting and send-error classification helpers.

import { BotApiError } from 'sdk';
import { POST_FIXED_FOOTER, TELEGRAM_MAX_CAPTION_LENGTH, TELEGRAM_MAX_TEXT_LENGTH } from './constants.js';
import { AppError } from './errors.js';

/**
 * Build the plain-text post shared by text messages and media captions.
 * Plain text avoids parse-mode injection and entity-size surprises. The
 * description is truncated if needed; the short URL is always kept intact and
 * the fixed LinkFlow footer is always appended last.
 */
export function buildPostText({ title, description }, shortUrl, { caption = false } = {}) {
  const limit = caption ? TELEGRAM_MAX_CAPTION_LENGTH : TELEGRAM_MAX_TEXT_LENGTH;
  const url = String(shortUrl || '').trim();
  if (!url) throw new AppError('INTERNAL_ERROR', 'A short URL is required before publishing.');
  const cleanTitle = String(title || '').replace(/\s+/g, ' ').trim() || 'Untitled';
  const cleanDescription = String(description || '').trim();
  const footerBlock = `\n\n${POST_FIXED_FOOTER}`;
  const bodyLimit = limit - footerBlock.length;
  if (bodyLimit < url.length + 5) {
    throw new AppError('INVALID_INPUT', 'The link is too long to publish in a Telegram caption or message.');
  }

  // title + "\n\n" + description + "\n\n" + url (+ fixed footer)
  const separators = 4;
  let maxDescription = bodyLimit - cleanTitle.length - separators - url.length;
  if (maxDescription < 0) {
    // Title does not fit with the URL; shorten the title before giving up.
    const availableTitle = bodyLimit - separators - url.length;
    if (availableTitle < 3) {
      throw new AppError('INVALID_INPUT', 'The link is too long to publish in a Telegram caption or message.');
    }
    const cutTitle = cleanTitle.slice(0, availableTitle).replace(/\s+\S*$/, '').trim() || cleanTitle.slice(0, availableTitle).trim();
    return `${cutTitle}\n\n${url}${footerBlock}`;
  }

  let text;
  if (maxDescription === 0) {
    text = `${cleanTitle}\n\n${url}`;
  } else if (cleanDescription.length > maxDescription) {
    const cut = maxDescription >= 2
      ? `${cleanDescription.slice(0, maxDescription - 1).trimEnd()}…`
      : '';
    text = cut ? `${cleanTitle}\n\n${cut}\n\n${url}` : `${cleanTitle}\n\n${url}`;
  } else {
    text = cleanDescription
      ? `${cleanTitle}\n\n${cleanDescription}\n\n${url}`
      : `${cleanTitle}\n\n${url}`;
  }
  const finalText = `${text}${footerBlock}`;
  if (finalText.length > limit) {
    // Defensive final guard; should be unreachable.
    throw new AppError('INVALID_INPUT', 'The post exceeds Telegram length limits.');
  }
  return finalText;
}

/**
 * Classify a Bot API send failure:
 * - 429: definitely not sent -> retryable, respecting retry_after.
 * - 5xx: outcome uncertain (server may have accepted) -> ambiguous.
 * - other 4xx: definitely rejected -> confirmed failure.
 * - non-BotApiError (network/timeout/unknown): outcome uncertain -> ambiguous.
 */
export function classifyTelegramSendError(err) {
  const isBotApiError = err instanceof BotApiError || (err && typeof err.code === 'number' && typeof err.method === 'string');
  if (!isBotApiError) {
    return { kind: 'ambiguous', code: 'TELEGRAM_API_ERROR', message: 'Telegram send outcome is unknown.' };
  }
  const code = Number(err.code);
  if (code === 429) {
    const raw = err.parameters && err.parameters.retry_after;
    const retryAfter = Number.isFinite(Number(raw)) && Number(raw) > 0 ? Math.ceil(Number(raw)) : null;
    return { kind: 'retryable', code: 'RATE_LIMITED', message: err.description || 'Telegram rate limit reached.', retryAfter };
  }
  if (code >= 500) {
    return { kind: 'ambiguous', code: 'TELEGRAM_API_ERROR', message: err.description || 'Telegram server error.' };
  }
  return { kind: 'failed', code: 'TELEGRAM_API_ERROR', message: err.description || 'Telegram rejected the request.' };
}

export function describeTelegramErrorForAdmin(errorText) {
  const text = String(errorText || '').trim();
  if (!text) return 'No further details are available.';
  return text.length > 300 ? `${text.slice(0, 299)}…` : text;
}
