// Provider presentation & metadata helpers shared by endpoints.
// Credential values and secret references are never included in any view.

import { db } from 'sdk';
import { asc } from 'sdk/db';
import { providers } from '../../schema.js';
import {
  ensureDefaultProviders,
  ensureProviderCredentialRow,
  getLatestProviderLog,
  getProviderById,
} from '../repository.js';
import { evaluateProviderEligibility } from './selection.js';
import { getProviderRules } from './rules.js';
import { providerDto, availableAdaptersDto } from '../serializers.js';
import { toIso } from '../dates.js';

export const CREDENTIAL_STORAGE_INFO = Object.freeze({
  available: true,
  mechanism: 'kv',
  message:
    'Provider API tokens are stored server-side in the Telegram Serverless persistent kv store under per-provider keys. '
    + 'Tokens are accepted only by an owner-only endpoint, verified with a live API call, never returned to clients, '
    + 'and never written to database columns, settings, logs, or source files. kv is an owner-approved interim store, '
    + 'not a dedicated KMS: the SDK documents no at-rest encryption or access audit. Providers stay disabled until '
    + 'credential verification succeeds and the owner explicitly enables them.',
});

export function describeCredentialStatus(status) {
  switch (status) {
    case 'verified': return { status, label: 'Verified (stored server-side in kv)' };
    case 'rejected': return { status, label: 'Rejected' };
    default: return { status: 'missing', label: 'Missing — no verified credential stored' };
  }
}

export function buildProviderView(row, credential, lastRequest = null) {
  if (!row) return null;
  const cred = credential || null;
  const credentialStatus = cred && cred.credentialStatus ? cred.credentialStatus : 'missing';
  const dto = providerDto(row, { credentialStatus, lastRequest });
  const eligibility = evaluateProviderEligibility(row, cred);
  return {
    ...dto,
    usable: Boolean(eligibility.eligible),
    blockReason: eligibility.eligible ? null : eligibility.code,
    blockMessage: eligibility.eligible ? null : eligibility.message || null,
    credentialStatusLabel: describeCredentialStatus(credentialStatus).label,
  };
}

export async function getProviderView(providerId) {
  const row = await getProviderById(providerId);
  if (!row) return null;
  const cred = await ensureProviderCredentialRow(row.id);
  const lastLog = await getLatestProviderLog(row.id);
  return buildProviderView(row, cred, lastLog || null);
}

export async function listProviderViews() {
  await ensureDefaultProviders();
  const rows = await db.select().from(providers)
    .orderBy(asc(providers.selectionPriority), asc(providers.id))
    .all();
  const views = [];
  for (const row of rows) {
    const cred = await ensureProviderCredentialRow(row.id);
    const lastLog = await getLatestProviderLog(row.id);
    views.push(buildProviderView(row, cred, lastLog || null));
  }
  return views;
}

export async function getProviderMetadata() {
  const rules = await getProviderRules();
  return {
    rules: {
      selectionMode: rules.selectionMode,
      defaultProviderId: rules.defaultProviderId ?? null,
    },
    adapters: availableAdaptersDto(),
    credentialStorage: { ...CREDENTIAL_STORAGE_INFO },
    generatedAt: toIso(new Date()),
  };
}
