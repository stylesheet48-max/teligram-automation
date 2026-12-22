// Provider-reported earnings summary. Only rows that a verified provider
// reporting API actually returned are stored in provider_earnings; when there
// are none, the result is explicitly unavailable (the UI shows "Not available").

import { db } from 'sdk';
import { and, desc, eq, gte } from 'sdk/db';
import { providerEarnings, providers } from '../schema.js';
import { toIso } from './dates.js';

export const EARNINGS_UNAVAILABLE_MESSAGE =
  'Not available — no approved provider with a verified reporting API is configured.';

export async function getEarningsSummary({ sinceDate = null, providerId = null, limit = 200 } = {}) {
  const conditions = [];
  if (typeof sinceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sinceDate)) {
    conditions.push(gte(providerEarnings.reportDate, sinceDate));
  }
  if (Number.isInteger(providerId) && providerId > 0) {
    conditions.push(eq(providerEarnings.providerId, providerId));
  }
  let query = db.select().from(providerEarnings);
  if (conditions.length > 0) query = query.where(and(...conditions));
  const rows = await query.orderBy(desc(providerEarnings.reportDate), desc(providerEarnings.id)).limit(limit).all();

  if (!rows || rows.length === 0) {
    return {
      available: false,
      message: EARNINGS_UNAVAILABLE_MESSAGE,
      rows: [],
      totals: [],
      lastSyncedAt: null,
    };
  }

  const providerRows = await db.select().from(providers).all();
  const providerMap = new Map(providerRows.map((p) => [p.id, p.providerName]));
  const totalsMap = new Map();
  let lastSyncedMs = 0;
  const items = rows.map((row) => {
    const syncedMs = row.syncedAt instanceof Date ? row.syncedAt.getTime() : new Date(row.syncedAt).getTime();
    if (Number.isFinite(syncedMs) && syncedMs > lastSyncedMs) lastSyncedMs = syncedMs;
    const key = `${row.providerId}:${row.currency || ''}`;
    const entry = totalsMap.get(key) || {
      providerId: row.providerId,
      providerName: providerMap.get(row.providerId) || null,
      currency: row.currency || null,
      reportedClicks: 0,
      validVisits: 0,
      reportedEarnings: 0,
    };
    if (Number.isFinite(row.reportedClicks)) entry.reportedClicks += row.reportedClicks;
    if (Number.isFinite(row.validVisits)) entry.validVisits += row.validVisits;
    if (Number.isFinite(row.reportedEarnings)) entry.reportedEarnings += row.reportedEarnings;
    totalsMap.set(key, entry);
    return {
      id: row.id,
      providerId: row.providerId,
      providerName: providerMap.get(row.providerId) || null,
      reportDate: row.reportDate,
      reportedClicks: row.reportedClicks ?? null,
      validVisits: row.validVisits ?? null,
      reportedEarnings: row.reportedEarnings ?? null,
      currency: row.currency ?? null,
      syncedAt: toIso(row.syncedAt),
    };
  });

  return {
    available: true,
    message: null,
    rows: items,
    totals: Array.from(totalsMap.values()),
    lastSyncedAt: lastSyncedMs > 0 ? new Date(lastSyncedMs).toISOString() : null,
  };
}

export function rangeToSinceDate(range) {
  const days = range === 'weekly' ? 7 : range === 'monthly' ? 30 : 1;
  const since = new Date(Date.now() - days * 86400 * 1000);
  return since.toISOString().slice(0, 10);
}
