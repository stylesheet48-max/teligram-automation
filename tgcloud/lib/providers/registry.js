// Provider adapter contract and registry.
//
// Providers are DISABLED by default and fail closed. A provider can only be
// used when it is approved, its adapter is registered and verified, a verified
// credential reference exists in provider_credentials (backed by server-side
// kv storage), and the owner explicitly enables it. Live credential validation
// is required before persistence marks a credential verified.

import { AppError } from '../errors.js';
import { gplinksAdapter } from './gplinks.js';
import { shrinkmeAdapter } from './shrinkme.js';

export const ADAPTER_VERIFICATION_STATUS = Object.freeze({
  UNVERIFIED: 'unverified',
  VERIFIED: 'verified',
});

/**
 * Adapter contract (see ARCHITECTURE.md §5):
 * {
 *   id, displayName, verificationStatus, verified,
 *   supportsReporting, allowAutomaticSelection,
 *   async validateConfiguration(config) -> { ok: true } | throws AppError
 *   async createShortLink({ originalUrl, requestId }) -> { success: true, shortUrl, providerLinkId }
 *   async getReport({ from, to }) -> { rows: [...] }  // optional, only if officially supported
 * }
 *
 * Implementations must never log or return credentials/headers/request URLs.
 */
const ADAPTERS = new Map([
  [gplinksAdapter.id, gplinksAdapter],
  [shrinkmeAdapter.id, shrinkmeAdapter],
]);

export function getAdapter(adapterName) {
  if (typeof adapterName !== 'string') return null;
  return ADAPTERS.get(adapterName.trim().toLowerCase()) || null;
}

export function listAdapters() {
  return Array.from(ADAPTERS.values());
}

export function publicAdapterInfo(adapter) {
  if (!adapter) return null;
  return {
    adapterName: adapter.id,
    displayName: adapter.displayName,
    verificationStatus: adapter.verificationStatus,
    supportsReporting: Boolean(adapter.supportsReporting),
    allowAutomaticSelection: Boolean(adapter.allowAutomaticSelection),
    notes: adapter.notes || null,
  };
}

export function availableAdaptersDto() {
  return listAdapters().map(publicAdapterInfo);
}
