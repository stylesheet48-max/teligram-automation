// endpoints/saveProviderCredential.js — Owner-only credential provisioning.
//
// Accepts a provider API token in the request body only from a verified owner,
// stores it server-side in the persistent kv store under a per-provider key,
// runs a live validation call, and records only an opaque secret reference and
// status in provider_credentials. The token is never returned to any client,
// never logged, and deleted again if live validation fails. Removal clears the
// kv entry, marks the credential missing and disables the provider.

import { db } from 'sdk';
import { eq } from 'sdk/db';
import { providerCredentials, providers } from '../schema.js';
import { defineEndpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import { invalid } from '../lib/validate.js';
import {
  ensureProviderCredentialRow,
  getProviderById,
  insertProviderLog,
  toPositiveInt,
} from '../lib/repository.js';
import { getAdapter } from '../lib/providers/registry.js';
import {
  deleteProviderCredential,
  storeProviderCredential,
  supportsProviderCredentials,
} from '../lib/providers/credentials.js';
import { getProviderView } from '../lib/providers/service.js';
import { logActivity } from '../lib/logger.js';
import { redact } from '../lib/redaction.js';

// Provider API tokens are opaque printable ASCII values without whitespace.
const API_TOKEN_PATTERN = /^[\x21-\x7e]{8,512}$/;

async function disableProviderIfEnabled(provider) {
  if (!provider || !provider.enabled) return;
  await db.update(providers)
    .set({ enabled: false, updatedAt: new Date() })
    .where(eq(providers.id, provider.id))
    .run();
}

export default defineEndpoint('saveProviderCredential', { ownerOnly: true }, async (input, { admin }) => {
  const providerId = toPositiveInt(input.providerId !== undefined ? input.providerId : input.id);
  if (!providerId) throw invalid('providerId must be a positive integer.');
  const provider = await getProviderById(providerId);
  if (!provider) throw invalid('Provider not found.');

  const adapter = getAdapter(provider.adapterName);
  if (!adapter || !adapter.verified || !supportsProviderCredentials(provider.adapterName)) {
    throw new AppError(
      'PROVIDER_NOT_APPROVED',
      'This provider adapter does not support secure credential storage. No credential was stored.',
    );
  }

  const action = input.action === undefined || input.action === null || input.action === ''
    ? 'store'
    : String(input.action).trim().toLowerCase();
  if (action !== 'store' && action !== 'remove') {
    throw invalid('action must be "store" or "remove".');
  }

  await ensureProviderCredentialRow(provider.id);

  if (action === 'remove') {
    await deleteProviderCredential(provider.adapterName);
    await db.update(providerCredentials)
      .set({ credentialStatus: 'missing', secretReference: null, updatedAt: new Date() })
      .where(eq(providerCredentials.providerId, provider.id))
      .run();
    await disableProviderIfEnabled(provider);
    await logActivity({
      adminId: admin.id,
      action: 'provider.credential.remove',
      targetType: 'provider',
      targetId: String(provider.id),
    });
    const view = await getProviderView(provider.id);
    return {
      provider: view,
      removed: true,
      message: 'Provider credential removed. The provider was disabled.',
    };
  }

  if (typeof input.apiToken !== 'string') {
    throw invalid('apiToken is required.');
  }
  const apiToken = input.apiToken.trim();
  if (!API_TOKEN_PATTERN.test(apiToken)) {
    throw invalid('apiToken must be 8-512 visible characters without whitespace.');
  }

  let secretReference;
  try {
    secretReference = await storeProviderCredential(provider.adapterName, apiToken);
  } catch (err) {
    const code = err instanceof AppError ? err.code : 'INTERNAL_ERROR';
    throw new AppError(code, 'The provider credential could not be stored securely.');
  }

  const testedAt = new Date();
  try {
    await adapter.validateConfiguration({ providerId: provider.id, adapterName: provider.adapterName });
    await db.update(providerCredentials)
      .set({ credentialStatus: 'verified', secretReference, updatedAt: new Date() })
      .where(eq(providerCredentials.providerId, provider.id))
      .run();
    await insertProviderLog({ providerId: provider.id, contentId: null, requestStatus: 'success', errorCode: null });
    await logActivity({
      adminId: admin.id,
      action: 'provider.credential.save',
      targetType: 'provider',
      targetId: String(provider.id),
    });
    const view = await getProviderView(provider.id);
    return {
      provider: view,
      testedAt: testedAt.toISOString(),
      message: 'Provider credential stored and verified with a live API test.',
    };
  } catch (err) {
    const code = err instanceof AppError ? err.code : 'PROVIDER_API_ERROR';
    await deleteProviderCredential(provider.adapterName);
    await db.update(providerCredentials)
      .set({ credentialStatus: 'rejected', secretReference: null, updatedAt: new Date() })
      .where(eq(providerCredentials.providerId, provider.id))
      .run();
    await disableProviderIfEnabled(provider);
    await insertProviderLog({ providerId: provider.id, contentId: null, requestStatus: 'failed', errorCode: code });
    const message = redact(err && err.message ? err.message : 'The provider credential could not be verified.', 200);
    throw new AppError(code, message);
  }
});
