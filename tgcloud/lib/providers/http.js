// Shared outbound HTTP helper for provider adapters.
//
// Security rules:
// - Fixed HTTPS endpoint per adapter; request URLs are never logged.
// - Every query parameter (including the API token) is URL-encoded.
// - Responses are size-bounded, parsed in try/catch and normalized to safe,
//   typed AppErrors. Raw provider bodies, request URLs, and tokens never
//   appear in thrown messages.
//
// Timeouts: the documented Telegram Serverless fetch API exposes no
// AbortSignal/signal option and the runtime has no timers, so a client-side
// request timeout cannot be implemented here. Tasks rely on the platform task
// timeout plus the conservative recovery sweep in tasks/recoverPending.js.

import { fetch } from 'sdk';
import { AppError } from '../errors.js';
import { validateRedirectTarget } from '../urls.js';

export const PROVIDER_MAX_RESPONSE_CHARS = 8192;

export function encodeQuery(params) {
  const parts = [];
  for (const [key, value] of Object.entries(params || {})) {
    if (value === undefined || value === null) continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return parts.join('&');
}

function parseRetryAfterSeconds(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!/^\d{1,7}$/.test(text)) return null;
  const seconds = Number(text);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.min(86400, seconds);
}

function safeHeader(res, name) {
  try {
    if (res && res.headers && typeof res.headers.get === 'function') return res.headers.get(name);
  } catch {
    return null;
  }
  return null;
}

/**
 * GET a fixed provider endpoint with URL-encoded query parameters and parse a
 * bounded JSON response.
 */
export async function fetchProviderJson({ displayName, endpoint, params }) {
  const query = encodeQuery(params);
  const requestUrl = query ? `${endpoint}?${query}` : endpoint;

  let res;
  try {
    res = await fetch(requestUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
  } catch {
    // Never include the caught error: it may contain the credential-bearing URL.
    throw new AppError('PROVIDER_API_ERROR', `${displayName} request failed before receiving a response.`);
  }

  // Provider endpoints are fixed HTTPS hosts. If the runtime exposes a final
  // response URL and it differs from the pinned endpoint host, fail closed.
  if (res && typeof res.url === 'string' && res.url) {
    const redirectCheck = validateRedirectTarget(endpoint, res.url);
    if (!redirectCheck.ok) {
      throw new AppError('PROVIDER_API_ERROR', `${displayName} returned an unexpected redirect.`);
    }
  }

  const status = Number(res && res.status);
  if (status === 429) {
    const retryAfter = parseRetryAfterSeconds(safeHeader(res, 'retry-after'));
    throw new AppError('RATE_LIMITED', `${displayName} rate limit reached.`, retryAfter ? { retryAfter } : null);
  }
  if (!(status >= 200 && status < 300)) {
    throw new AppError('PROVIDER_API_ERROR', `${displayName} returned an unexpected HTTP status.`);
  }

  let text;
  try {
    text = await res.text();
  } catch {
    throw new AppError('PROVIDER_API_ERROR', `${displayName} response could not be read.`);
  }
  if (typeof text !== 'string' || text.length > PROVIDER_MAX_RESPONSE_CHARS) {
    throw new AppError('PROVIDER_API_ERROR', `${displayName} returned an invalid response.`);
  }
  if (!text.trim()) {
    throw new AppError('PROVIDER_API_ERROR', `${displayName} returned an empty response.`);
  }

  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new AppError('PROVIDER_API_ERROR', `${displayName} returned an unreadable response.`);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('PROVIDER_API_ERROR', `${displayName} returned an invalid response.`);
  }
  return { status, body };
}

/** Normalize a provider `message` field (string or array) for classification only. */
export function providerMessageText(message) {
  if (typeof message === 'string') return message.trim().slice(0, 300).toLowerCase();
  if (Array.isArray(message)) {
    return message
      .filter((item) => typeof item === 'string')
      .join(' ')
      .trim()
      .slice(0, 300)
      .toLowerCase();
  }
  return '';
}
