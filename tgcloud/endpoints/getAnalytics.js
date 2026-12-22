// endpoints/getAnalytics.js — verified activity aggregates only. Provider
// clicks/visits/earnings come solely from provider_earnings; when none exist
// the response says Not available instead of estimating.

import { db } from 'sdk';
import { and, eq, gte, sql } from 'sdk/db';
import { content, publications, shortLinks } from '../schema.js';
import { defineEndpoint } from '../lib/endpoint.js';
import { CONTENT_STATUS, CONTENT_STATUSES } from '../lib/constants.js';
import { parseOptionalEnum } from '../lib/validate.js';
import { getEarningsSummary } from '../lib/earnings.js';
import { toIso } from '../lib/dates.js';

const RANGES = ['daily', 'weekly', 'monthly'];
const PERIOD_MS = {
  daily: 24 * 3600 * 1000,
  weekly: 7 * 24 * 3600 * 1000,
  monthly: 30 * 24 * 3600 * 1000,
};

export default defineEndpoint('getAnalytics', async (input) => {
  const range = parseOptionalEnum(input.range, RANGES, 'range') || 'daily';
  const now = new Date();
  const since = new Date(now.getTime() - PERIOD_MS[range]);

  const statusRows = await db.select({
    status: content.processingStatus,
    n: sql`count(*)`,
  }).from(content).groupBy(content.processingStatus).all();
  const byStatus = {};
  for (const row of statusRows) byStatus[row.status] = Number(row.n) || 0;
  const totalContent = Object.values(byStatus).reduce((a, b) => a + b, 0);
  const publishedTotal = byStatus[CONTENT_STATUS.PUBLISHED] || 0;
  const failedTotal = byStatus[CONTENT_STATUS.FAILED] || 0;
  const rejectedTotal = byStatus[CONTENT_STATUS.REJECTED] || 0;

  const linksTotal = await db.$count(shortLinks);
  const linksInPeriod = await db.$count(shortLinks, gte(shortLinks.createdAt, since));
  const submissionsInPeriod = await db.$count(content, gte(content.createdAt, since));
  const publishedInPeriod = await db.$count(publications, gte(publications.publishedAt, since));
  const failedInPeriod = await db.$count(content, and(eq(content.processingStatus, CONTENT_STATUS.FAILED), gte(content.updatedAt, since)));
  const rejectedInPeriod = await db.$count(content, and(eq(content.processingStatus, CONTENT_STATUS.REJECTED), gte(content.updatedAt, since)));
  const unknownPublications = await db.$count(publications, eq(publications.publicationStatus, 'unknown_needs_reconciliation'));

  const earnings = await getEarningsSummary({ limit: 100 });

  return {
    range,
    generatedAt: now.toISOString(),
    periodStart: since.toISOString(),
    periodEnd: now.toISOString(),
    activity: {
      submissions: submissionsInPeriod,
      linksGenerated: linksInPeriod,
      published: publishedInPeriod,
      failed: failedInPeriod,
      rejected: rejectedInPeriod,
    },
    totals: {
      totalContent,
      linksGenerated: linksTotal,
      published: publishedTotal,
      failed: failedTotal,
      rejected: rejectedTotal,
      pending: Math.max(0, totalContent - publishedTotal - failedTotal - rejectedTotal),
      unknownPublications,
    },
    statusBreakdown: CONTENT_STATUSES.map((status) => ({ status, count: byStatus[status] || 0 })),
    providerMetrics: {
      available: earnings.available,
      message: earnings.message,
      totals: earnings.totals,
      lastSyncedAt: earnings.lastSyncedAt,
    },
    lastEarningsSyncAt: earnings.lastSyncedAt,
  };
});
