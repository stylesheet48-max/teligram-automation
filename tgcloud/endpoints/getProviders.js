// endpoints/getProviders.js — provider list, approval/enabled status,
// credential status (never values), adapters and selection rules.

import { defineEndpoint } from '../lib/endpoint.js';
import { getProviderMetadata, listProviderViews } from '../lib/providers/service.js';

export default defineEndpoint('getProviders', async () => {
  const providers = await listProviderViews();
  const meta = await getProviderMetadata();
  return {
    providers,
    adapters: meta.adapters,
    rules: meta.rules,
    credentialStorage: meta.credentialStorage,
    generatedAt: meta.generatedAt,
  };
});
