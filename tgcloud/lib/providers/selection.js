// Provider eligibility & selection. Fails closed: a provider must be
// registered, verified, approved, enabled, and have a verified credential
// reference before it can ever be used.

import { db } from 'sdk';
import { asc, eq } from 'sdk/db';
import { providerCredentials, providers } from '../../schema.js';
import { getAdapter } from './registry.js';
import { secretReferenceForAdapter, supportsProviderCredentials } from './credentials.js';
import { getProviderRules } from './rules.js';

export async function getProviderCredentials(providerId) {
  const row = await db.select().from(providerCredentials).where(eq(providerCredentials.providerId, providerId)).get();
  return row || null;
}

export function evaluateProviderEligibility(provider, credential) {
  if (!provider) {
    return { eligible: false, code: 'PROVIDER_DISABLED', message: 'No short-link provider is configured.' };
  }
  const adapter = getAdapter(provider.adapterName);
  if (!adapter) {
    return { eligible: false, code: 'PROVIDER_NOT_APPROVED', message: 'The provider adapter is not registered.' };
  }
  if (provider.approvalStatus !== 'approved') {
    return { eligible: false, code: 'PROVIDER_NOT_APPROVED', message: 'The provider is not approved.' };
  }
  if (!adapter.verified) {
    return { eligible: false, code: 'PROVIDER_NOT_APPROVED', message: 'The provider adapter has not been verified.' };
  }
  if (!credential || credential.credentialStatus !== 'verified' || !credential.secretReference) {
    return { eligible: false, code: 'PROVIDER_CREDENTIALS_UNAVAILABLE', message: 'Secure provider credentials are unavailable.' };
  }
  if (supportsProviderCredentials(adapter.id)) {
    const expectedReference = secretReferenceForAdapter(adapter.id);
    if (expectedReference && credential.secretReference !== expectedReference) {
      return { eligible: false, code: 'PROVIDER_CREDENTIALS_UNAVAILABLE', message: 'The stored credential reference does not match this provider adapter.' };
    }
  }
  if (!provider.enabled) {
    return { eligible: false, code: 'PROVIDER_DISABLED', message: 'The provider is disabled.' };
  }
  return { eligible: true, provider, adapter };
}

export async function getProviderEligibility(provider) {
  const credential = provider ? await getProviderCredentials(provider.id) : null;
  return { ...evaluateProviderEligibility(provider, credential), credential };
}

/**
 * Choose a provider for link generation. Selection happens once per content
 * item; there is no automatic failover between providers (avoids duplicate
 * links and untracked churn).
 */
export async function resolveProviderSelection() {
  const rules = await getProviderRules();
  const rows = await db.select().from(providers)
    .orderBy(asc(providers.selectionPriority), asc(providers.id))
    .all();
  if (rows.length === 0) {
    return {
      ok: false,
      code: 'PROVIDER_DISABLED',
      message: 'No short-link provider is configured. Providers stay disabled until verified and approved.',
      rules,
    };
  }

  const evaluated = [];
  for (const provider of rows) {
    const credential = await getProviderCredentials(provider.id);
    evaluated.push({ provider, credential, ...evaluateProviderEligibility(provider, credential) });
  }

  if (rules.selectionMode === 'automatic') {
    const eligible = evaluated.filter((item) => item.eligible && item.adapter.allowAutomaticSelection);
    if (eligible.length > 0) {
      return { ok: true, provider: eligible[0].provider, adapter: eligible[0].adapter, rules };
    }
    const firstFailure = evaluated.find((item) => !item.eligible) || evaluated[0];
    return {
      ok: false,
      code: firstFailure?.code || 'PROVIDER_NOT_APPROVED',
      message: firstFailure?.message || 'No eligible provider permits automatic selection.',
      rules,
    };
  }

  // manual / single selection uses the configured default provider.
  if (rules.defaultProviderId === null || rules.defaultProviderId === undefined) {
    return {
      ok: false,
      code: 'PROVIDER_DISABLED',
      message: 'No default provider is selected. Providers stay disabled until verified and approved.',
      rules,
    };
  }
  const chosen = evaluated.find((item) => item.provider.id === rules.defaultProviderId);
  if (!chosen) {
    return { ok: false, code: 'PROVIDER_DISABLED', message: 'The selected default provider no longer exists.', rules };
  }
  if (!chosen.eligible) {
    return { ok: false, code: chosen.code, message: chosen.message, rules };
  }
  return { ok: true, provider: chosen.provider, adapter: chosen.adapter, rules };
}

/**
 * Ordered eligible fallback providers for a failed link-generation attempt.
 * Strictly limited to providers that independently pass the same fail-closed
 * eligibility gate. The primary provider (excluded via excludeProviderIds) is
 * never retried in the same task attempt.
 */
export async function resolveFallbackProviderCandidates({ excludeProviderIds = [] } = {}) {
  const excluded = new Set((excludeProviderIds || []).map((id) => Number(id)));
  const rows = await db.select().from(providers)
    .orderBy(asc(providers.selectionPriority), asc(providers.id))
    .all();
  const out = [];
  for (const provider of rows) {
    if (excluded.has(Number(provider.id))) continue;
    const credential = await getProviderCredentials(provider.id);
    const eligibility = evaluateProviderEligibility(provider, credential);
    if (eligibility.eligible) {
      out.push({ provider, adapter: eligibility.adapter, credential });
    }
  }
  return out;
}
