// ShrinkMe adapter (https://shrinkme.io/api).
//
// Official documentation (https://shrinkme.io/developers, retrieved 2026-12-19):
//   GET /api?api=<token>&url=<encoded url>
//   Optional: alias, format=text (not used here)
//   Success: {"status":"success","shortenedUrl":"https://shrinki.cc/..."}
//   Error:   {"status":"error","message":"..."|[...],"shortenedUrl":""} with HTTP 200
//   Short-link domain is always shrinki.cc; the same long URL returns the same short link.
//   Token errors and the 50,000/day account limit have documented messages.

import { AppError } from '../errors.js';
import { validateOriginalUrl } from '../urls.js';
import { readProviderCredential } from './credentials.js';
import { DAILY_QUOTA_RETRY_SECONDS, PROVIDER_TEST_REQUEST_ID, PROVIDER_TEST_URL, validateProviderShortUrl } from './common.js';
import { fetchProviderJson, providerMessageText } from './http.js';

const ID = 'shrinkme';
const DISPLAY_NAME = 'ShrinkMe';
const ENDPOINT = 'https://shrinkme.io/api';
const ALLOWED_SHORT_HOSTS = Object.freeze(['shrinki.cc']);

function credentialsUnavailable() {
  return new AppError('PROVIDER_CREDENTIALS_UNAVAILABLE', 'ShrinkMe API credentials are unavailable.');
}

function classifyProviderError(message) {
  const text = providerMessageText(message);
  if (text.includes('token') || text.includes('api key') || text.includes('unauthorized') || text.includes('authentication')) {
    return new AppError('PROVIDER_CREDENTIALS_UNAVAILABLE', 'ShrinkMe rejected the stored API token.');
  }
  if (text.includes('daily created short links limit') || text.includes('daily limit') || text.includes('quota')) {
    return new AppError('RATE_LIMITED', 'ShrinkMe daily link quota reached.', {
      retryAfter: DAILY_QUOTA_RETRY_SECONDS,
    });
  }
  if (text.includes('domain is not allowed') || text.includes('url is invalid')) {
    return new AppError('PROVIDER_API_ERROR', 'ShrinkMe rejected the destination URL.');
  }
  if (text.includes('alias')) {
    return new AppError('PROVIDER_API_ERROR', 'ShrinkMe rejected the link request.');
  }
  if (text.includes('limit') || text.includes('too many') || text.includes('rate')) {
    return new AppError('RATE_LIMITED', 'ShrinkMe rate limit reached.');
  }
  return new AppError('PROVIDER_API_ERROR', 'ShrinkMe rejected the link creation request.');
}

async function createShortLink({ originalUrl, requestId } = {}) {
  const token = await readProviderCredential(ID);
  if (!token) throw credentialsUnavailable();

  const urlCheck = validateOriginalUrl(originalUrl, { allowHttp: true });
  if (!urlCheck.ok) {
    throw new AppError('PROVIDER_API_ERROR', 'The original URL is not valid for ShrinkMe.');
  }

  // alias is intentionally omitted (no collision-safe alias scheme) and the
  // default JSON response format is used.
  const { body } = await fetchProviderJson({
    displayName: DISPLAY_NAME,
    endpoint: ENDPOINT,
    params: { api: token, url: urlCheck.value },
  });

  if (body.status === 'error') throw classifyProviderError(body.message);
  if (body.status !== 'success') {
    throw new AppError('PROVIDER_API_ERROR', 'ShrinkMe returned an unexpected response.');
  }

  const shortUrl = validateProviderShortUrl(body.shortenedUrl, {
    allowedHosts: ALLOWED_SHORT_HOSTS,
    originalUrl: urlCheck.value,
    displayName: DISPLAY_NAME,
  });
  return {
    success: true,
    shortUrl,
    providerLinkId: null,
    ...(requestId ? { requestId } : {}),
  };
}

async function validateConfiguration() {
  // ShrinkMe has no token-info endpoint; validation creates a link for a fixed
  // harmless URL. The provider documents that repeating the same URL returns
  // the same short link, so repeated tests are idempotent.
  await createShortLink({ originalUrl: PROVIDER_TEST_URL, requestId: PROVIDER_TEST_REQUEST_ID });
  return { ok: true };
}

async function getReport() {
  throw new AppError('PROVIDER_API_ERROR', 'ShrinkMe reporting is not available.');
}

export const shrinkmeAdapter = Object.freeze({
  id: ID,
  displayName: DISPLAY_NAME,
  verificationStatus: 'verified',
  verified: true,
  supportsReporting: false,
  allowAutomaticSelection: false,
  notes: 'Adapter implemented and mock-tested against official ShrinkMe API documentation. Live credential validation is required before activation; providers stay disabled until verified credentials exist and the owner enables them. Short links are pinned to shrinki.cc.',
  validateConfiguration,
  createShortLink,
  getReport,
});
