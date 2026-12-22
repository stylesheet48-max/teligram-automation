// endpoints/getDashboard.js — summary counts, recent content, recent activity,
// processing status summary, provider status and provider-reported earnings.

import { db } from 'sdk';
import { desc, eq, sql } from 'sdk/db';
import { activityLogs, content, publications, shortLinks } from '../schema.js';
import { defineEndpoint } from '../lib/endpoint.js';
import { CONTENT_STATUS, CONTENT_STATUSES, PUBLICATION_STATUS } from '../lib/constants.js';
import { getAdminMap, presentContentList } from '../lib/repository.js';
import { listProviderViews } from '../lib/providers/service.js';
import { getEarningsSummary } from '../lib/earnings.js';
import { activityLogDto, viewerDto } from '../lib/serializers.js';
import { toIso } from '../lib/dates.js';
import { countUnreadNotifications } from '../lib/notifications.js';

export default defineEndpoint('getDashboard', async (input, { admin }) => {
  const statusRows = await db.select({
    status: content.processingStatus,
    n: sql`count(*)`,
  }).from(content).groupBy(content.processingStatus).all();

  const byStatus = {};
  for (const row of statusRows) byStatus[row.status] = Number(row.n) || 0;
  const totalContent = Object.values(byStatus).reduce((a, b) => a + b, 0);

  const published = byStatus[CONTENT_STATUS.PUBLISHED] || 0;
  const failed = byStatus[CONTENT_STATUS.FAILED] || 0;
  const rejected = byStatus[CONTENT_STATUS.REJECTED] || 0;
  const retryWait = byStatus[CONTENT_STATUS.RETRY_WAIT] || 0;
  const pending = Math.max(0, totalContent - published - failed - rejected);

  const linksGenerated = await db.$count(shortLinks);
  const unknownPublication = await db.$count(publications, eq(publications.publicationStatus, PUBLICATION_STATUS.UNKNOWN_NEEDS_RECONCILIATION));

  const processingSummary = CONTENT_STATUSES.map((status) => ({ status, count: byStatus[status] || 0 }));

  const recentRows = await db.select().from(content)
    .orderBy(desc(content.createdAt), desc(content.id))
    .limit(5)
    .all();
  const recentContent = await presentContentList(recentRows);

  const activityRows = await db.select().from(activityLogs)
    .orderBy(desc(activityLogs.createdAt), desc(activityLogs.id))
    .limit(8)
    .all();
  const adminMap = await getAdminMap(activityRows.map((row) => row.adminId));
  const recentActivity = activityRows.map((row) => activityLogDto(row, adminMap.get(row.adminId) || null));

  const providerViews = await listProviderViews();
  const providers = {
    items: providerViews.map((view) => ({
      id: view.id,
      providerName: view.providerName,
      enabled: view.enabled,
      approvalStatus: view.approvalStatus,
      adapterStatus: view.adapterStatus,
      credentialStatus: view.credentialStatus,
      usable: view.usable,
      blockReason: view.blockReason,
    })),
    readyCount: providerViews.filter((view) => view.usable).length,
    total: providerViews.length,
  };

  const unreadAlerts = await countUnreadNotifications();
  const earningsSummary = await getEarningsSummary({ limit: 50 });
  const earnings = {
    available: earningsSummary.available,
    message: earningsSummary.message,
    totals: earningsSummary.totals,
    lastSyncedAt: earningsSummary.lastSyncedAt,
  };

  return {
    generatedAt: toIso(new Date()),
    viewer: viewerDto(admin),
    counts: {
      totalContent,
      linksGenerated,
      published,
      pending,
      failed,
      rejected,
      retryWait,
      unknownPublication,
    },
    processingSummary,
    recentContent,
    recentActivity,
    providers,
    earnings,
    alerts: { unreadCount: unreadAlerts },
  };
});
