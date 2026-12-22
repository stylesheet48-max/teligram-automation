// Admin notifications for terminal failures and important events. Notices are
// persisted in `notifications` (dashboard Alerts), sent to the active source
// group when configured, and sent to active owners as a best-effort Telegram
// direct message. Never includes secrets; all text is redacted and truncated.

import { api, db } from 'sdk';
import { and, eq } from 'sdk/db';
import { admins } from '../schema.js';
import { getSetting } from './settings.js';
import { getActiveGroup } from './repository.js';
import { redact, redactError } from './redaction.js';
import { createNotification } from './notifications.js';

export async function notifyAdmins(text, options = {}) {
  const body = redact(text, 800);
  let recorded = false;
  try {
    const enabled = await getSetting('notifyOnFailure');
    if (enabled === false) return false;

    await createNotification({
      title: options.title || 'LinkFlow alert',
      body,
      notificationType: options.notificationType || 'failure',
      severity: options.severity || 'danger',
      contentId: options.contentId ?? null,
      audience: 'owner',
    });
    recorded = true;

    const group = await getActiveGroup('source');
    if (group) {
      try {
        await api.sendMessage({
          chat_id: group.telegramGroupId,
          text: body,
          link_preview_options: { is_disabled: true },
        });
      } catch (err) {
        console.warn('[linkflow] source-group notification failed:', redactError(err));
      }
    }

    // Owner DM is best-effort: a bot can only message users who started it.
    try {
      const owners = await db.select().from(admins)
        .where(and(eq(admins.role, 'owner'), eq(admins.status, 'active')))
        .all();
      for (const owner of owners.slice(0, 5)) {
        try {
          await api.sendMessage({
            chat_id: owner.telegramId,
            text: body,
            link_preview_options: { is_disabled: true },
          });
        } catch (err) {
          console.warn('[linkflow] owner notification failed:', redactError(err));
        }
      }
    } catch {
      // Notification delivery never blocks task state transitions.
    }
    return recorded;
  } catch (err) {
    console.warn('[linkflow] admin notification failed:', redactError(err));
    return false;
  }
}
