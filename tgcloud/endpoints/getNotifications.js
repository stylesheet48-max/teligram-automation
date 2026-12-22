// endpoints/getNotifications.js — Alerts tab data: unread count and recent
// redacted notifications. Owner/admin read access.

import { defineEndpoint } from '../lib/endpoint.js';
import { parseLimit, parseBoolean } from '../lib/validate.js';
import { toIso } from '../lib/dates.js';
import { countUnreadNotifications, listNotifications } from '../lib/notifications.js';

export default defineEndpoint('getNotifications', async (input) => {
  const limit = parseLimit(input.limit, 30, 100);
  const unreadOnly = input.unreadOnly === undefined ? false : parseBoolean(input.unreadOnly, 'unreadOnly');
  const rows = await listNotifications({ limit, unreadOnly });
  const unreadCount = await countUnreadNotifications();
  return {
    unreadCount,
    items: rows.map((row) => ({
      id: row.id,
      audience: row.audience,
      notificationType: row.notificationType,
      title: row.title,
      body: row.body,
      severity: row.severity,
      contentId: row.contentId ?? null,
      readAt: toIso(row.readAt),
      createdAt: toIso(row.createdAt),
    })),
    generatedAt: toIso(new Date()),
  };
});
