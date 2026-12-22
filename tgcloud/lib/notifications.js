// In-app dashboard notifications. Secret-free by construction: callers pass
// already-redacted text and a short title. Telegram delivery is best-effort.

import { db } from 'sdk';
import { and, desc, eq, isNull } from 'sdk/db';
import { notifications } from '../schema.js';
import { redact } from './redaction.js';

export async function createNotification({
  title,
  body,
  notificationType = 'system',
  severity = 'info',
  contentId = null,
  audience = 'owner',
}) {
  try {
    const rows = await db.insert(notifications).values({
      audience,
      notificationType: String(notificationType || 'system').slice(0, 40),
      title: redact(title || 'LinkFlow alert', 120) || 'LinkFlow alert',
      body: redact(body || '', 800) || 'No details available.',
      contentId: contentId === null || contentId === undefined ? null : contentId,
      severity: ['info', 'success', 'warning', 'danger'].includes(severity) ? severity : 'info',
      readAt: null,
      createdAt: new Date(),
    }).returning().run();
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  } catch {
    return null;
  }
}

export async function listNotifications({ limit = 50, unreadOnly = false } = {}) {
  const where = unreadOnly ? isNull(notifications.readAt) : undefined;
  let query = db.select().from(notifications);
  if (where) query = query.where(where);
  return query.orderBy(desc(notifications.createdAt), desc(notifications.id)).limit(limit).all();
}

export async function countUnreadNotifications() {
  return db.$count(notifications, isNull(notifications.readAt));
}

export async function markNotificationRead(id) {
  const now = new Date();
  await db.update(notifications).set({ readAt: now }).where(eq(notifications.id, id)).run();
}

export async function markAllNotificationsRead() {
  const now = new Date();
  await db.update(notifications).set({ readAt: now }).where(isNull(notifications.readAt)).run();
}
