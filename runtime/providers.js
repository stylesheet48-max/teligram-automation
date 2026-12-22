// Real HTTPS short-link provider adapters (ShrinkMe & GPLinks) for Termux.
// Enforces pinned HTTPS endpoints, URL validation, pinned short-link domains,
// request timeouts, and redacted error messages.

import { redactError, validateHttpUrl, validatePinnedShortUrl } from './security.js';

export const PROVIDER_SPECS = Object.freeze({
  shrinkme: Object.freeze({
    id: 'shrinkme',
    displayName: 'ShrinkMe',
    endpoint: 'https://shrinkme.io/api',
    allowedHosts: Object.freeze(['shrinki.cc']),
  }),
  gplinks: Object.freeze({
    id: 'gplinks',
    displayName: 'GPLinks',
    endpoint: 'https://api.gplinks.com/api',
    allowedHosts: Object.freeze(['gplinks.com', 'gplinks.co', 'gplinks.pro', 'gplinks.in']),
  }),
});

const TEST_URL = 'https://example.com/';

function classifyError(displayName, rawMessage) {
  const text = String(rawMessage || '').toLowerCase();
  if (text.includes('token') || text.includes('api key') || text.includes('unauthorized') || text.includes('authentication')) {
    return { code: 'PROVIDER_CREDENTIALS_UNAVAILABLE', message: `${displayName} rejected the API token.` };
  }
  if (text.includes('daily limit') || text.includes('quota')) {
    return { code: 'RATE_LIMITED', message: `${displayName} daily link quota reached.` };
  }
  if (text.includes('limit') || text.includes('too many') || text.includes('rate')) {
    return { code: 'RATE_LIMITED', message: `${displayName} rate limit reached.` };
  }
  if (text.includes('invalid') && text.includes('url')) {
    return { code: 'PROVIDER_API_ERROR', message: `${displayName} rejected the URL.` };
  }
  return { code: 'PROVIDER_API_ERROR', message: `${displayName} rejected the link request.` };
}

export async function callProviderShorten(adapterName, apiToken, originalUrl, { fetchImpl = globalThis.fetch } = {}) {
  const spec = PROVIDER_SPECS[String(adapterName || '').toLowerCase()];
  if (!spec) {
    return { ok: false, code: 'PROVIDER_NOT_APPROVED', message: 'Unsupported short-link provider.' };
  }
  if (typeof apiToken !== 'string' || !apiToken.trim()) {
    return { ok: false, code: 'PROVIDER_CREDENTIALS_UNAVAILABLE', message: `${spec.displayName} API token is not configured.` };
  }
  const urlCheck = validateHttpUrl(originalUrl, { allowHttp: true });
  if (!urlCheck.ok) {
    return { ok: false, code: 'INVALID_URL', message: urlCheck.error };
  }

  const reqUrl = new URL(spec.endpoint);
  reqUrl.searchParams.set('api', apiToken.trim());
  reqUrl.searchParams.set('url', urlCheck.value);

  let response;
  try {
    response = await fetchImpl(reqUrl.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(12000),
    });
  } catch (err) {
    return {
      ok: false,
      code: 'PROVIDER_NETWORK_ERROR',
      httpStatus: null,
      message: `${spec.displayName} could not be reached: ${redactError(err, 120)}`,
    };
  }

  let body;
  try {
    body = await response.json();
  } catch {
    return {
      ok: false,
      code: 'PROVIDER_API_ERROR',
      httpStatus: response.status,
      message: `${spec.displayName} returned an invalid JSON response (HTTP ${response.status}).`,
    };
  }

  if (!body || typeof body !== 'object') {
    return {
      ok: false,
      code: 'PROVIDER_API_ERROR',
      httpStatus: response.status,
      message: `${spec.displayName} returned an empty response.`,
    };
  }

  if (body.status === 'error') {
    const classified = classifyError(spec.displayName, Array.isArray(body.message) ? body.message.join(' ') : body.message);
    return { ok: false, httpStatus: response.status, ...classified };
  }

  if (body.status !== 'success') {
    return {
      ok: false,
      code: 'PROVIDER_API_ERROR',
      httpStatus: response.status,
      message: `${spec.displayName} returned an unexpected status.`,
    };
  }

  const pinned = validatePinnedShortUrl(body.shortenedUrl, spec.allowedHosts, urlCheck.value);
  if (!pinned.ok) {
    return {
      ok: false,
      code: 'PROVIDER_API_ERROR',
      httpStatus: response.status,
      message: pinned.error,
    };
  }

  return {
    ok: true,
    httpStatus: response.status,
    shortUrl: pinned.value,
    provider: spec.id,
  };
}

export async function verifyProviderToken(adapterName, apiToken, opts = {}) {
  return callProviderShorten(adapterName, apiToken, TEST_URL, opts);
}

export function selectReadyProvider(store) {
  const mode = store.getMeta('provider_selection_mode', 'manual');
  const defaultId = store.getMeta('default_provider_id', null);
  const rows = store.raw.prepare(`
    SELECT * FROM providers
    WHERE enabled = 1 AND approval_status = 'approved' AND credential_status = 'verified' AND api_token IS NOT NULL AND api_token <> ''
    ORDER BY selection_priority ASC, id ASC
  `).all();
  if (rows.length === 0) return null;

  if (mode === 'single' && defaultId) {
    return rows.find((r) => r.id === Number(defaultId)) || rows[0];
  }
  if (defaultId) {
    const preferred = rows.find((r) => r.id === Number(defaultId));
    if (preferred) return preferred;
  }
  return rows[0];
}
