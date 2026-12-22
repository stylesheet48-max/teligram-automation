// Small helpers shared by the GPLinks and ShrinkMe adapters.

import { AppError } from '../errors.js';
import { validateShortUrl } from '../urls.js';

export const PROVIDER_TEST_URL = 'https://example.com/';
export const PROVIDER_TEST_REQUEST_ID = 'linkflow-provider-test';
export const DAILY_QUOTA_RETRY_SECONDS = 86400;

/**
 * Validate a provider-returned short URL and pin it to the provider's
 * documented short-link domain(s). Fails closed on any mismatch.
 */
export function validateProviderShortUrl(raw, { allowedHosts, originalUrl = null, displayName }) {
  const check = validateShortUrl(raw);
  if (!check.ok) {
    throw new AppError('PROVIDER_API_ERROR', `${displayName} returned an invalid short URL.`);
  }
  const host = check.hostname.toLowerCase();
  const allowed = allowedHosts.some((base) => host === base || host.endsWith(`.${base}`));
  if (!allowed) {
    throw new AppError('PROVIDER_API_ERROR', `${displayName} returned a short link on an unexpected domain.`);
  }
  if (originalUrl) {
    let normalizedOriginal = null;
    try {
      normalizedOriginal = new URL(originalUrl).href;
    } catch {
      normalizedOriginal = null;
    }
    if (normalizedOriginal && check.value === normalizedOriginal) {
      throw new AppError('PROVIDER_API_ERROR', `${displayName} did not shorten the URL.`);
    }
  }
  return check.value;
}
