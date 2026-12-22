// endpoints/testProvider.js — Owner: test the provider connection after
// secure credentials exist. Fails closed with typed errors when the adapter is
// unverified or no verified credential is configured. Neither provider exposes
// a token-info endpoint, so a successful test creates/reuses a real short link
// for the fixed harmless URL in the adapter's validateConfiguration().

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
import { getProviderView } from '../lib/providers/service.js';
import { logActivity, logError } from '../lib/logger.js';
import { redact } from '../lib/redaction.js';

export default defineEndpoint('testProvider', { ownerOnly: true }, async (input, { admin }) => {
  const providerId = toPositiveInt(input.providerId !== undefined ? input.providerId : input.id);
  if (!providerId) throw invalid('providerId must be a positive integer.');
  const provider = await getProviderById(providerId);
  if (!provider) throw invalid('Provider not found.');

  await logActivity({ adminId: admin.id, action: 'provider.test', targetType: 'provider', targetId: String(provider.id) });

  const credential = await ensureProviderCredentialRow(provider.id);
  const adapter = getAdapter(provider.adapterName);

  if (!adapter) {
    await insertProviderLog({ providerId: provider.id, contentId: null, requestStatus: 'failed', errorCode: 'PROVIDER_NOT_APPROVED' });
    throw new AppError('PROVIDER_NOT_APPROVED', 'No registered adapter matches this provider. No test request was sent.');
  }
  if (!adapter.verified) {
    await insertProviderLog({ providerId: provider.id, contentId: null, requestStatus: 'failed', errorCode: 'PROVIDER_NOT_APPROVED' });
    throw new AppError('PROVIDER_NOT_APPROVED', `${adapter.displayName} adapter is not verified. No test request was sent.`);
  }
  if (!credential || credential.credentialStatus !== 'verified' || !credential.secretReference) {
    await insertProviderLog({ providerId: provider.id, contentId: null, requestStatus: 'failed', errorCode: 'PROVIDER_CREDENTIALS_UNAVAILABLE' });
    throw new AppError('PROVIDER_CREDENTIALS_UNAVAILABLE', 'Secure provider credentials are not configured. No test request was sent.');
  }

  const testedAt = new Date();
  try {
    await adapter.validateConfiguration({ providerId: provider.id, adapterName: provider.adapterName });
    await insertProviderLog({ providerId: provider.id, contentId: null, requestStatus: 'success', errorCode: null });
    const view = await getProviderView(provider.id);
    return {
      ok: true,
      providerId: provider.id,
      testedAt: testedAt.toISOString(),
      message: 'Provider connection test succeeded.',
      provider: view,
    };
  } catch (err) {
    const code = err instanceof AppError ? err.code : 'PROVIDER_API_ERROR';
    await insertProviderLog({ providerId: provider.id, contentId: null, requestStatus: 'failed', errorCode: code });
    await logError({ module: 'endpoint.testProvider', code, error: err });
    const message = redact(err && err.message ? err.message : 'The provider connection test failed.', 200);
    throw new AppError(code, message);
  }
});
