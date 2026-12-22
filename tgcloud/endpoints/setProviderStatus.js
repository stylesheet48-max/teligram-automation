// endpoints/setProviderStatus.js — Owner: enable/disable an approved provider.
// Enabling requires an approved provider, a verified adapter and verified
// secure credentials; otherwise it fails closed with a typed error.

import { db } from 'sdk';
import { eq } from 'sdk/db';
import { providers } from '../schema.js';
import { defineEndpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import { invalid, parseBoolean } from '../lib/validate.js';
import {
  ensureProviderCredentialRow,
  getProviderById,
  toPositiveInt,
} from '../lib/repository.js';
import { evaluateProviderEligibility } from '../lib/providers/selection.js';
import { getProviderView } from '../lib/providers/service.js';
import { dispatchProviderPendingContent } from '../lib/dispatch.js';
import { logActivity } from '../lib/logger.js';

export default defineEndpoint('setProviderStatus', { ownerOnly: true }, async (input, { admin }) => {
  const providerId = toPositiveInt(input.providerId !== undefined ? input.providerId : input.id);
  if (!providerId) throw invalid('providerId must be a positive integer.');
  if (input.enabled === undefined || input.enabled === null || input.enabled === '') {
    throw invalid('enabled must be true or false.');
  }
  const enabled = parseBoolean(input.enabled, 'enabled');

  const provider = await getProviderById(providerId);
  if (!provider) throw invalid('Provider not found.');
  const credential = await ensureProviderCredentialRow(provider.id);

  if (enabled) {
    const eligibility = evaluateProviderEligibility({ ...provider, enabled: true }, credential);
    if (!eligibility.eligible) {
      throw new AppError(eligibility.code, eligibility.message);
    }
  }

  const now = new Date();
  if (Boolean(provider.enabled) !== enabled) {
    await db.update(providers).set({ enabled, updatedAt: now }).where(eq(providers.id, provider.id)).run();
  }
  await logActivity({
    adminId: admin.id,
    action: enabled ? 'provider.enable' : 'provider.disable',
    targetType: 'provider',
    targetId: String(provider.id),
  });

  let dispatched = 0;
  if (enabled) {
    dispatched = await dispatchProviderPendingContent({ budget: 5 });
  }

  const view = await getProviderView(provider.id);
  return { provider: view, dispatchedPendingContent: dispatched };
});
