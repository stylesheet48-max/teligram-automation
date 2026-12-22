// Validates the untrusted response of a provider adapter before any short URL
// or provider link id is stored. Unknown/extra fields are ignored; only a
// success flag, a validated public HTTPS short URL and an optional scalar
// link id are accepted.

import { validateShortUrl } from '../urls.js';

export function validateProviderLinkResult(result, { requestId = null } = {}) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    return { ok: false, message: 'The provider returned an invalid response.' };
  }
  if (result.success !== true) {
    return { ok: false, message: 'The provider reported an unsuccessful link creation.' };
  }
  if (result.requestId !== undefined && result.requestId !== null && requestId && String(result.requestId) !== requestId) {
    return { ok: false, message: 'The provider response did not match this request.' };
  }
  if (typeof result.shortUrl !== 'string' || !result.shortUrl.trim()) {
    return { ok: false, message: 'The provider response did not include a short URL.' };
  }
  const check = validateShortUrl(result.shortUrl);
  if (!check.ok) {
    return { ok: false, message: `The provider returned an invalid short URL: ${check.message}` };
  }
  let providerLinkId = null;
  if (result.providerLinkId !== undefined && result.providerLinkId !== null) {
    const t = typeof result.providerLinkId;
    if (t !== 'string' && t !== 'number') {
      return { ok: false, message: 'The provider returned an invalid link identifier.' };
    }
    providerLinkId = String(result.providerLinkId).slice(0, 200);
  }
  return { ok: true, value: { shortUrl: check.value, providerLinkId } };
}
