// handlers/message.js — source-group intake for LinkFlow Bot.
//
// Platform contract: this module runs on every `message` update; the default
// export receives the Telegram Message payload and `ctx.update` is the full
// Update. Messages outside the configured active source group are ignored.
// Only messages from active administrators are accepted.

import { api, db } from 'sdk';
import { and, eq } from 'sdk/db';
import { admins, content, media, publications } from '../schema.js';
import { parseSubmission, SUBMISSION_FORMAT_HELP } from '../lib/parser.js';
import { getSetting } from '../lib/settings.js';
import { getActiveGroup } from '../lib/repository.js';
import { queueTaskForContent } from '../lib/dispatch.js';
import { logActivity, logError } from '../lib/logger.js';
import { redact } from '../lib/redaction.js';
import { CONTENT_STATUS, TASK_TYPE } from '../lib/constants.js';

async function replySafely(chatId, messageId, text) {
  try {
    await api.sendMessage({
      chat_id: chatId,
      text: redact(text, 1200),
      reply_parameters: { message_id: messageId, allow_sending_without_reply: true },
      link_preview_options: { is_disabled: true },
    });
  } catch (err) {
    console.warn('[linkflow] intake reply failed:', redact(err && err.message ? err.message : 'unknown error', 200));
  }
}

export default async function messageHandler(message) {
  let contentIdForError = null;
  try {
    if (!message || typeof message !== 'object') return;
    const chat = message.chat;
    const from = message.from;
    if (!chat || !from) return;
    if (chat.id === undefined || chat.id === null) return;
    if (from.id === undefined || from.id === null) return;
    if (from.is_bot === true) return;
    if (chat.type !== 'group' && chat.type !== 'supergroup') return;

    // 1. Exact source-group allowlist. Everything else is ignored silently.
    const sourceGroup = await getActiveGroup('source');
    if (!sourceGroup) return;
    const chatId = String(chat.id);
    if (sourceGroup.telegramGroupId !== chatId) return;

    // 2. Sender must be an active administrator.
    const senderId = String(from.id);
    const admin = await db.select().from(admins).where(eq(admins.telegramId, senderId)).get();
    if (!admin || admin.status !== 'active') {
      await replySafely(chat.id, message.message_id, '⛔ Only active LinkFlow administrators can submit content in this group.');
      return;
    }

    // Ignore bot commands in the admin group (e.g. /start, /help).
    if (typeof message.text === 'string' && message.text.trim().startsWith('/')) return;

    const rawText = typeof message.text === 'string'
      ? message.text
      : typeof message.caption === 'string'
        ? message.caption
        : '';
    if (!rawText.trim()) {
      await replySafely(chat.id, message.message_id, `Send Title:, Description: and URL: in one message to submit content.\n\n${SUBMISSION_FORMAT_HELP}`);
      return;
    }

    // 3. Parse + validate. Invalid submissions are rejected with a clear
    //    explanation and are not persisted (required columns are missing).
    const allowHttp = (await getSetting('allowHttpUrls')) === true;
    const allowHttpMedia = (await getSetting('allowHttpMedia')) === true;
    const parsed = parseSubmission(message, { allowHttp, allowHttpMedia });
    if (!parsed.ok) {
      await replySafely(chat.id, message.message_id, `❌ Submission rejected (${parsed.code}): ${parsed.message}`);
      return;
    }
    const { title, description, originalUrl, contentType, category, media: mediaInfo } = parsed.value;

    // 4. Deduplicate on source chat ID + message ID (unique idempotency key).
    const messageId = String(message.message_id);
    const idempotencyKey = `${chatId}:${messageId}`;
    const existing = await db.select().from(content)
      .where(and(eq(content.sourceChatId, chatId), eq(content.sourceMessageId, messageId)))
      .get();
    if (existing) return;

    const now = new Date();
    let inserted;
    try {
      inserted = await db.insert(content)
        .values({
          sourceChatId: chatId,
          sourceMessageId: messageId,
          senderTelegramId: senderId,
          title,
          description,
          originalUrl,
          contentType,
          category,
          processingStatus: CONTENT_STATUS.RECEIVED,
          idempotencyKey,
          lastError: null,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: content.idempotencyKey })
        .returning()
        .run();
    } catch (err) {
      // A unique-constraint race is treated as a duplicate.
      await logError({ module: 'handler.message', code: 'INTERNAL_ERROR', error: err });
      return;
    }
    if (!Array.isArray(inserted) || inserted.length === 0) return; // duplicate
    const contentRow = inserted[0];
    contentIdForError = contentRow.id;

    // 5. Persist external media URL metadata only (never a Telegram file_id)
    //    and create the publication slot.
    if (mediaInfo) {
      await db.insert(media).values({
        contentId: contentRow.id,
        telegramFileId: null,
        fileUniqueId: null,
        mediaType: mediaInfo.mediaType,
        mediaUrl: mediaInfo.mediaUrl,
        fileSize: null,
        createdAt: now,
      }).run();
    }
    await db.insert(publications).values({
      contentId: contentRow.id,
      destinationGroupId: null,
      destinationMessageId: null,
      publicationStatus: 'pending',
      attempts: 0,
      lastError: null,
      publishedAt: null,
      createdAt: now,
      updatedAt: now,
    }).onConflictDoNothing({ target: publications.contentId }).run();

    // 6. Queue background processing.
    const queued = await queueTaskForContent({ contentId: contentRow.id, taskType: TASK_TYPE.PROCESS_CONTENT });
    await logActivity({
      adminId: admin.id,
      action: 'content.received',
      targetType: 'content',
      targetId: String(contentRow.id),
    });

    const shortTitle = title.length > 60 ? `${title.slice(0, 59)}…` : title;
    const body = queued.queued
      ? `✅ Received “${shortTitle}” (#${contentRow.id}). Processing has been queued.`
      : `✅ Received “${shortTitle}” (#${contentRow.id}). Processing is saved and will start when the task queue is available.`;
    await replySafely(chat.id, message.message_id, body);
  } catch (err) {
    await logError({ module: 'handler.message', code: 'INTERNAL_ERROR', error: err, contentId: contentIdForError });
  }
}
