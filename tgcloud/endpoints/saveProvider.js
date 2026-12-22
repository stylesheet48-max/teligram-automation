// endpoints/saveProvider.js — Owner: configure provider metadata only.
// Credential values are rejected here; use the owner-only
// saveProviderCredential endpoint, which stores tokens server-side in kv.

import { db } from 'sdk';
import { eq } from 'sdk/db';
import { providerCredentials, providers } from '../schema.js';
import { defineEndpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import { PROVIDER_APPROVAL_STATUSES } from '../lib/constants.js';
import { invalid, parseBoolean } from '../lib/validate.js';
import {
  ensureDefaultProviders,
  ensureProviderCredentialRow,
  getProviderById,
  toPositiveInt,
} from '../lib/repository.js';
import { evaluateProviderEligibility } from '../lib/providers/selection.js';
import { getProviderView } from '../lib/providers/service.js';
import { logActivity } from '../lib/logger.js';

const SECRET_KEYS = new Set([
  'apikey', 'api_key', 'secret', 'token', 'password', 'passwd',
  'credentials', 'credential', 'secretreference', 'secret_reference',
  'clientsecret', 'client_secret', 'key', 'auth', 'authorization', 'bearer',
  'apitoken', 'api_token', 'accesstoken', 'access_token', 'providertoken', 'provider_token',
]);

export default defineEndpoint('saveProvider', { ownerOnly: true }, async (input, { admin }) => {
  for (const key of Object.keys(input)) {
    if (SECRET_KEYS.has(String(key).toLowerCase())) {
      throw invalid('Credentials must not be submitted to this endpoint. Use the owner-only credential storage endpoint instead.');
    }
  }
  await ensureDefaultProviders();

  const id = input.id === undefined || input.id === null || input.id === '' ? null : toPositiveInt(input.id);
  if (input.id !== undefined && input.id !== null && input.id !== '' && !id) throw invalid('id must be a positive integer.');
  let current = null;
  if (id) {
    current = await getProviderById(id);
    if (!current) throw invalid('Provider not found.');
  }

  const providerNameRaw = input.providerName !== undefined && input.providerName !== null && input.providerName !== ''
    ? String(input.providerName).trim().toLowerCase()
    : null;
  const providerName = providerNameRaw || (current ? current.providerName : null);
  if (!providerName) throw invalid('providerName is required.');
  if (!/^[a-z0-9][a-z0-9_-]{1,62}$/.test(providerName)) {
    throw invalid('providerName must be 2-63 lowercase letters, digits, hyphens or underscores.');
  }

  const adapterNameRaw = input.adapterName !== undefined && input.adapterName !== null && input.adapterName !== ''
    ? String(input.adapterName).trim().toLowerCase()
    : null;
  const adapterName = adapterNameRaw || (current ? current.adapterName : null);
  if (!adapterName) throw invalid('adapterName is required.');
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(adapterName)) throw invalid('adapterName must be an adapter identifier.');

  let approvalStatus = current ? current.approvalStatus : 'pending';
  if (input.approvalStatus !== undefined && input.approvalStatus !== null && input.approvalStatus !== '') {
    if (!PROVIDER_APPROVAL_STATUSES.includes(input.approvalStatus)) {
      throw invalid(`approvalStatus must be one of: ${PROVIDER_APPROVAL_STATUSES.join(', ')}.`);
    }
    approvalStatus = input.approvalStatus;
  }

  let selectionPriority = current ? current.selectionPriority : 0;
  if (input.selectionPriority !== undefined && input.selectionPriority !== null && input.selectionPriority !== '') {
    const n = Number(input.selectionPriority);
    if (!Number.isInteger(n) || n < 0 || n > 1000) throw invalid('selectionPriority must be an integer between 0 and 1000.');
    selectionPriority = n;
  }

  const requestedEnabled = input.enabled === undefined || input.enabled === null || input.enabled === ''
    ? null
    : parseBoolean(input.enabled, 'enabled');

  const clash = await db.select().from(providers).where(eq(providers.providerName, providerName)).get();
  if (clash && (!current || clash.id !== current.id)) {
    throw invalid('A provider with this providerName already exists.');
  }

  let nextEnabled = requestedEnabled === null ? (current ? current.enabled : false) : requestedEnabled;
  let autoDisabled = false;
  const prospective = {
    ...(current || {}),
    providerName,
    adapterName,
    approvalStatus,
    selectionPriority,
    enabled: nextEnabled,
  };
  let credential = current ? await ensureProviderCredentialRow(current.id) : null;
  const adapterChanged = Boolean(current && adapterName !== current.adapterName);
  if (adapterChanged && credential && (credential.credentialStatus === 'verified' || credential.secretReference)) {
    throw invalid('Remove the stored provider credential before changing adapterName.');
  }
  if (adapterChanged) {
    // No verified credential may carry over to a different adapter. Any old
    // missing/rejected status is reset so the new adapter starts clean.
    credential = null;
  }
  if (nextEnabled) {
    const eligibility = evaluateProviderEligibility(prospective, credential);
    if (!eligibility.eligible) {
      if (requestedEnabled === true) {
        throw new AppError(eligibility.code, eligibility.message);
      }
      // The provider was enabled before, but this metadata change makes it
      // ineligible: fail closed by disabling it.
      nextEnabled = false;
      autoDisabled = true;
    }
  }

  const now = new Date();
  let savedId;
  if (current) {
    await db.update(providers)
      .set({ providerName, adapterName, approvalStatus, selectionPriority, enabled: nextEnabled, updatedAt: now })
      .where(eq(providers.id, current.id))
      .run();
    savedId = current.id;
  } else {
    const rows = await db.insert(providers).values({
      providerName,
      adapterName,
      enabled: nextEnabled,
      approvalStatus,
      selectionPriority,
      createdAt: now,
      updatedAt: now,
    }).returning().run();
    savedId = Array.isArray(rows) && rows[0] ? rows[0].id : null;
    if (!savedId) throw new AppError('INTERNAL_ERROR', 'The provider could not be saved.');
  }
  if (adapterChanged) {
    await db.update(providerCredentials)
      .set({ credentialStatus: 'missing', secretReference: null, updatedAt: now })
      .where(eq(providerCredentials.providerId, savedId))
      .run();
  }
  await ensureProviderCredentialRow(savedId);
  await logActivity({ adminId: admin.id, action: 'provider.save', targetType: 'provider', targetId: String(savedId) });

  const view = await getProviderView(savedId);
  return { provider: view, autoDisabled };
});
