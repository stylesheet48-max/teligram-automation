// endpoints/saveSettings.js — Owner: update validated non-secret settings,
// including provider selection rules (stored in provider_rules).

import { defineEndpoint } from '../lib/endpoint.js';
import {
  invalid,
  parseBoolean,
  parseEnum,
  parsePositiveInt,
} from '../lib/validate.js';
import { SELECTION_MODES } from '../lib/constants.js';
import { getSettingsMap, writeSetting } from '../lib/settings.js';
import { getProviderRules, saveProviderRules } from '../lib/providers/rules.js';
import {
  ensureDefaultProviders,
  getProviderById,
  toPositiveInt,
} from '../lib/repository.js';
import { dispatchProviderPendingContent } from '../lib/dispatch.js';
import { logActivity } from '../lib/logger.js';
import { viewerDto } from '../lib/serializers.js';
import { toIso } from '../lib/dates.js';

export default defineEndpoint('saveSettings', { ownerOnly: true }, async (input, { admin }) => {
  await ensureDefaultProviders();
  const currentMap = await getSettingsMap();
  const currentRules = await getProviderRules();

  const booleanUpdates = {};
  for (const key of ['automationPaused', 'notifyOnFailure', 'allowHttpUrls', 'allowHttpMedia']) {
    if (input[key] !== undefined) {
      booleanUpdates[key] = parseBoolean(input[key], key);
    }
  }

  let retriesUpdate = null;
  if (input.maxPublicationRetries !== undefined) {
    const n = parsePositiveInt(input.maxPublicationRetries, 'maxPublicationRetries', { min: 0, max: 2 });
    retriesUpdate = Math.min(2, n);
  }

  let nextMode = currentRules.selectionMode;
  let modeProvided = false;
  if (input.providerSelectionMode !== undefined && input.providerSelectionMode !== null && input.providerSelectionMode !== '') {
    nextMode = parseEnum(input.providerSelectionMode, SELECTION_MODES, 'providerSelectionMode');
    modeProvided = true;
  }

  let nextDefault = currentRules.defaultProviderId === undefined ? null : currentRules.defaultProviderId;
  let defaultProvided = false;
  if (Object.prototype.hasOwnProperty.call(input, 'defaultProviderId')) {
    defaultProvided = true;
    if (input.defaultProviderId === null || input.defaultProviderId === '') {
      nextDefault = null;
    } else {
      const providerId = toPositiveInt(input.defaultProviderId);
      if (!providerId) throw invalid('defaultProviderId must be a positive integer or null.');
      const provider = await getProviderById(providerId);
      if (!provider) throw invalid('defaultProviderId does not match a configured provider.');
      nextDefault = providerId;
    }
  }

  const changed = [];
  for (const [key, value] of Object.entries(booleanUpdates)) {
    if (Boolean(currentMap[key]) !== value) {
      await writeSetting(key, value);
      changed.push(key);
    }
  }

  if (retriesUpdate !== null && Number(currentMap.maxPublicationRetries) !== retriesUpdate) {
    await writeSetting('maxPublicationRetries', retriesUpdate);
    changed.push('maxPublicationRetries');
  }

  if (modeProvided || defaultProvided) {
    await saveProviderRules({
      selectionMode: modeProvided ? nextMode : undefined,
      defaultProviderId: defaultProvided ? nextDefault : undefined,
    });
    if (modeProvided && currentRules.selectionMode !== nextMode) changed.push('providerSelectionMode');
    if (defaultProvided && (currentRules.defaultProviderId ?? null) !== (nextDefault ?? null)) changed.push('defaultProviderId');
  }

  if (changed.length > 0) {
    await logActivity({
      adminId: admin.id,
      action: 'settings.update',
      targetType: 'settings',
      targetId: changed.join(',').slice(0, 120),
    });
  }

  let dispatched = 0;
  if (changed.includes('providerSelectionMode') || changed.includes('defaultProviderId')) {
    dispatched = await dispatchProviderPendingContent({ budget: 5 });
  }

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
    changed,
    dispatchedPendingContent: dispatched,
    generatedAt: toIso(new Date()),
  };
});
