// endpoints/getSettings.js — non-secret settings and viewer information.

import { defineEndpoint } from '../lib/endpoint.js';
import { getSettingsMap } from '../lib/settings.js';
import { getProviderRules } from '../lib/providers/rules.js';
import { CREDENTIAL_STORAGE_INFO } from '../lib/providers/service.js';
import { LIMITS } from '../lib/constants.js';
import { isInitialOwnerConfigured } from '../lib/owner-config.js';
import { viewerDto } from '../lib/serializers.js';
import { toIso } from '../lib/dates.js';
import { AUTO_LOCK_MINUTES, SESSION_TTL_HOURS } from '../lib/constants.js';

export default defineEndpoint('getSettings', { skipPinGate: true }, async (input, { admin }) => {
  const map = await getSettingsMap();
  const rules = await getProviderRules();
  return {
    settings: {
      automationPaused: map.automationPaused === true,
      notifyOnFailure: map.notifyOnFailure !== false,
      allowHttpUrls: map.allowHttpUrls === true,
      allowHttpMedia: map.allowHttpMedia === true,
      maxPublicationRetries: Number.isInteger(map.maxPublicationRetries) ? map.maxPublicationRetries : 2,
      providerSelectionMode: rules.selectionMode,
      defaultProviderId: rules.defaultProviderId ?? null,
    },
    viewer: viewerDto(admin),
    system: {
      secureCredentialStorage: CREDENTIAL_STORAGE_INFO.available,
      providerActivationAvailable: CREDENTIAL_STORAGE_INFO.available,
      ownerInitializationConfigured: isInitialOwnerConfigured(),
      ownerInitializationNote: 'First-owner setup is disabled by default. It requires the intended Telegram user ID to be configured server-side before deployment and can only be completed by that verified account while no administrator exists.',
      limits: { defaultPageSize: LIMITS.DEFAULT_PAGE_SIZE, maxPageSize: LIMITS.MAX_PAGE_SIZE },
      sessionTtlHours: SESSION_TTL_HOURS,
      autoLockMinutes: AUTO_LOCK_MINUTES,
      timezone: 'UTC',
    },
    generatedAt: toIso(new Date()),
  };
});
