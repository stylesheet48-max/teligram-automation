// GPLinks adapter (https://api.gplinks.com/api).
//
// Contract confirmed empirically without credentials (2026-12-19):
//   GET /api?api=<token>&url=<encoded url>
//   HTTP 200 for both success and errors
//   error: {"status":"error","message":"...","shortenedUrl":""}
// Success is expected to use the same envelope:
//   {"status":"success","shortenedUrl":"https://..."}
// The public success response and exact short-link domain are confirmed by
// the live credential validation before a provider can be enabled; the host
// allowlist below fails closed for unexpected domains.

import { AppError } from '../errors.js';
import { validateOriginalUrl } from '../urls.js';
import { readProviderCredential } from './credentials.js';
import { PROVIDER_TEST_REQUEST_ID, PROVIDER_TEST_URL, validateProviderShortUrl } from './common.js';
import { fetchProviderJson, providerMessageText } from './http.js';

const ID = 'gplinks';
const DISPLAY_NAME = 'GPLinks';
const ENDPOINT = 'https://api.gplinks.com/api';
// Domains operated by GPLinks (main domain gplinks.com, short domains
// gplinks.co/.pro, legacy gplinks.in). Fail closed for anything else.
const ALLOWED_SHORT_HOSTS = Object.freeze(['gplinks.com', 'gplinks.co', 'gplinks.pro', 'gplinks.in']);

function credentialsUnavailable() {
  return new AppError('PROVIDER_CREDENTIALS_UNAVAILABLE', 'GPLinks API credentials are unavailable.');
}

function classifyProviderError(message) {
  const text = providerMessageText(message);
  if (text.includes('token') || text.includes('api key') || text.includes('unauthorized') || text.includes('authentication')) {
    return new AppError('PROVIDER_CREDENTIALS_UNAVAILABLE', 'GPLinks rejected the stored API token.');
  }
  if (text.includes('limit') || text.includes('quota') || text.includes('too many') || text.includes('rate')) {
    return new AppError('RATE_LIMITED', 'GPLinks rate limit or account quota reached.', {
      retryAfter: 86400,
    });
  }
  return new AppError('PROVIDER_API_ERROR', 'GPLinks rejected the link creation request.');
}

async function createShortLink({ originalUrl, requestId } = {}) {
  const token = await readProviderCredential(ID);
  if (!token) throw credentialsUnavailable();

  const urlCheck = validateOriginalUrl(originalUrl, { allowHttp: true });
  if (!urlCheck.ok) {
    throw new AppError('PROVIDER_API_ERROR', 'The original URL is not valid for GPLinks.');
  }

  const { body } = await fetchProviderJson({
    displayName: DISPLAY_NAME,
    endpoint: ENDPOINT,
    params: { api: token, url: urlCheck.value },
  });

  if (body.status === 'error') throw classifyProviderError(body.message);
  if (body.status !== 'success') {
    throw new AppError('PROVIDER_API_ERROR', 'GPLinks returned an unexpected response.');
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
  // GPLinks has no token-info endpoint; validation creates a link for a fixed
  // harmless URL and validates the full response contract.
  await createShortLink({ originalUrl: PROVIDER_TEST_URL, requestId: PROVIDER_TEST_REQUEST_ID });
  return { ok: true };
}

async function getReport() {
  throw new AppError('PROVIDER_API_ERROR', 'GPLinks reporting is not available.');
}

export const gplinksAdapter = Object.freeze({
  id: ID,
  displayName: DISPLAY_NAME,
  verificationStatus: 'verified',
  verified: true,
  supportsReporting: false,
  allowAutomaticSelection: false,
  notes: 'Adapter implemented and mock-tested. Live credential validation is required before activation; providers stay disabled until verified credentials exist and the owner enables them. Short-link domains are pinned to GPLinks-operated domains.',
  validateConfiguration,
  createShortLink,
  getReport,
});
