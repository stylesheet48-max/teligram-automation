// Provider selection rules persisted in the provider_rules table
// (single logical row; no foreign keys, so defaultProviderId is validated in
// application code).

import { db } from 'sdk';
import { asc, eq } from 'sdk/db';
import { providerRules } from '../../schema.js';
import { SELECTION_MODES } from '../constants.js';

export async function getProviderRules() {
  const row = await db.select().from(providerRules).orderBy(asc(providerRules.id)).get();
  if (!row) {
    return { id: null, selectionMode: 'manual', defaultProviderId: null };
  }
  return {
    id: row.id,
    selectionMode: SELECTION_MODES.includes(row.selectionMode) ? row.selectionMode : 'manual',
    defaultProviderId: row.defaultProviderId ?? null,
  };
}

export async function saveProviderRules({ selectionMode, defaultProviderId }) {
  const current = await getProviderRules();
  const next = {
    selectionMode: selectionMode === undefined ? current.selectionMode : selectionMode,
    defaultProviderId: defaultProviderId === undefined ? current.defaultProviderId : defaultProviderId,
  };
  const now = new Date();
  if (current.id) {
    await db.update(providerRules)
      .set({ selectionMode: next.selectionMode, defaultProviderId: next.defaultProviderId, updatedAt: now })
      .where(eq(providerRules.id, current.id))
      .run();
  } else {
    await db.insert(providerRules)
      .values({ selectionMode: next.selectionMode, defaultProviderId: next.defaultProviderId, updatedAt: now })
      .run();
  }
  return { ...current, ...next };
}
