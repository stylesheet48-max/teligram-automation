// Server-side provider credential storage using the Telegram Serverless
// persistent kv store. This is the owner-approved interim mechanism (see
// PROVIDER_SECURITY_AUDIT.md §4): tokens are written only by an owner-only
// endpoint, read only inside server-side adapters, never returned to clients,
// and never written to database columns, settings, logs, or source files.
//
// kv is NOT a dedicated KMS/vault: the SDK documents no at-rest encryption or
// access audit. Do not log or serialize the values handled here.

import { kv } from 'sdk';
import { AppError } from '../errors.js';

const ALLOWED_ADAPTERS = Object.freeze(new Set(['gplinks', 'shrinkme']));
const KEY_PREFIX = 'provider:';
const KEY_SUFFIX = ':api_token';
const REFERENCE_PREFIX = 'kv:';

export function supportsProviderCredentials(adapterName) {
  if (typeof adapterName !== 'string') return false;
  return ALLOWED_ADAPTERS.has(adapterName.trim().toLowerCase());
}

export function credentialKeyForAdapter(adapterName) {
  if (!supportsProviderCredentials(adapterName)) return null;
  const name = adapterName.trim().toLowerCase();
  return `${KEY_PREFIX}${name}${KEY_SUFFIX}`;
}

export function secretReferenceForAdapter(adapterName) {
  const key = credentialKeyForAdapter(adapterName);
  return key ? `${REFERENCE_PREFIX}${key}` : null;
}

/** Store (or rotate) the provider token. Returns the opaque DB reference only. */
export async function storeProviderCredential(adapterName, apiToken) {
  const key = credentialKeyForAdapter(adapterName);
  if (!key) {
    throw new AppError('PROVIDER_NOT_APPROVED', 'This provider adapter does not support secure credential storage.');
  }
  if (typeof apiToken !== 'string' || !apiToken) {
    throw new AppError('INVALID_INPUT', 'A provider API token is required.');
  }
  try {
    await kv.set(key, apiToken);
  } catch {
    throw new AppError('INTERNAL_ERROR', 'The provider credential could not be stored securely.');
  }
  return `${REFERENCE_PREFIX}${key}`;
}

/** Read the provider token inside server-side code. Returns null when absent. */
export async function readProviderCredential(adapterName) {
  const key = credentialKeyForAdapter(adapterName);
  if (!key) return null;
  let value;
  try {
    // Credential reads are rare and correctness-critical: a stale read after
    // rotation or removal must never use a previous token.
    value = await kv.get(key, { consistent: true });
  } catch {
    throw new AppError('PROVIDER_CREDENTIALS_UNAVAILABLE', 'Provider credentials could not be read securely.');
  }
  if (typeof value !== 'string') return null;
  const token = value.trim();
  return token ? token : null;
}

/** Remove the stored provider token (used when verification fails). */
export async function deleteProviderCredential(adapterName) {
  const key = credentialKeyForAdapter(adapterName);
  if (!key) return false;
  try {
    return Boolean(await kv.delete(key));
  } catch {
    return false;
  }
}
