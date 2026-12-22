// Non-secret settings stored in the `settings` table as JSON strings.
// Secrets are never stored here (see SECURITY.md).

import { db } from 'sdk';
import { eq } from 'sdk/db';
import { settings } from '../schema.js';
import { SETTING_API_TO_DB, SETTING_DEFAULTS } from './constants.js';

function parseStored(value, fallback) {
  if (value === null || value === undefined) return fallback;
  try {
    const parsed = JSON.parse(value);
    return parsed === null ? fallback : parsed;
  } catch {
    return fallback;
  }
}

export async function getSetting(apiKey) {
  const dbKey = SETTING_API_TO_DB[apiKey];
  if (!dbKey) return undefined;
  const row = await db.select().from(settings).where(eq(settings.settingKey, dbKey)).get();
  const fallback = SETTING_DEFAULTS[apiKey];
  if (!row) return fallback;
  return parseStored(row.settingValue, fallback);
}

export async function getSettingsMap() {
  const rows = await db.select().from(settings).all();
  const byKey = new Map(rows.map((row) => [row.settingKey, row.settingValue]));
  const out = { ...SETTING_DEFAULTS };
  for (const [apiKey, dbKey] of Object.entries(SETTING_API_TO_DB)) {
    out[apiKey] = parseStored(byKey.get(dbKey), SETTING_DEFAULTS[apiKey]);
  }
  return out;
}

export async function writeSetting(apiKey, value) {
  if (apiKey === 'maxPublicationRetries') {
    value = Math.max(0, Math.min(2, Math.trunc(Number(value))));
    if (!Number.isFinite(value)) value = 2;
  }
  const dbKey = SETTING_API_TO_DB[apiKey];
  if (!dbKey) throw new Error(`Unknown setting: ${apiKey}`);
  const encoded = JSON.stringify(value ?? null);
  const now = new Date();
  const existing = await db.select().from(settings).where(eq(settings.settingKey, dbKey)).get();
  if (existing) {
    await db.update(settings).set({ settingValue: encoded, updatedAt: now }).where(eq(settings.id, existing.id)).run();
  } else {
    await db.insert(settings).values({ settingKey: dbKey, settingValue: encoded, updatedAt: now }).run();
  }
}
