// Publication delivery with duplicate-safe state transitions.
//
// Safety rules implemented here:
// - Never send unless publication is `pending` (initial) or `retry_wait` (retry).
// - Destination must be the configured Telegram channel (verified on save).
// - Persist `publishing` (and increment attempts) BEFORE calling the Bot API,
//   using a conditional UPDATE so only one task can win the transition.
// - Confirmed success → persist destination message id + `published`.
// - HTTP 429 → bounded retry (30s / 2m / 10m, max 4 attempts, respecting
//   Telegram `retry_after`).
// - Confirmed 4xx rejection → terminal `failed` (no retry).
// - Ambiguous outcome (5xx, network error, unknown) → `unknown_needs_reconciliation`;
//   never retried automatically.
// - Automation paused → defer the task 15 minutes without consuming an attempt.

import { api, tasks, db } from 'sdk';
import { and, eq } from 'sdk/db';
import { publications, taskRecords } from '../schema.js';
import {
  CONTENT_STATUS,
  MAX_PUBLICATION_ATTEMPTS,
  PUBLICATION_RETRY_DELAYS,
  PUBLICATION_STATUS,
  TASK_STATUS,
  TASK_TYPE,
} from './constants.js';
import { logError } from './logger.js';
import { notifyAdmins } from './notify.js';
import { redact, redactError } from './redaction.js';
import {
  ensurePublication,
  getActiveGroup,
  getActiveShortLink,
  getContentRow,
  getMediaRow,
  getPublicationRow,
  setContentState,
  updateContentFields,
} from './repository.js';
import { getSetting } from './settings.js';
import { queueTaskForContent } from './dispatch.js';
import { deferTaskRecord, finishTaskRecord } from './task-store.js';
import { buildPostText, classifyTelegramSendError } from './telegram-post.js';
import { validateShortUrl, validateMediaUrl } from './urls.js';

export const PAUSE_DEFER_SECONDS = 900;
const RETRY_TASK_MAX_ATTEMPTS = 2;
const PLATFORM_MAX_DELAY_SECONDS = 86400;

/**
 * Called by publication tasks BEFORE claiming the task record. While
 * automation is paused, the queued/scheduled record is pushed 15 minutes into
 * the future without incrementing attempts, so no attempt budget is consumed.
 */
export async function deferIfPaused({ contentId, taskRecordId, taskType }) {
  let paused = false;
  try {
    paused = (await getSetting('automationPaused')) === true;
  } catch {
    paused = false;
  }
  if (!paused) return false;
  const deferred = await deferTaskRecord(taskRecordId, PAUSE_DEFER_SECONDS);
  if (!deferred.updated) return true; // record already claimed or terminal; nothing else to do
  try {
    await tasks.enqueue(taskType, { contentId, taskRecordId }, { delay: PAUSE_DEFER_SECONDS });
  } catch (err) {
    const message = `TASK_QUEUE_ERROR: ${redactError(err)}`;
    try {
      await db.update(taskRecords)
        .set({ lastError: message, updatedAt: new Date() })
        .where(eq(taskRecords.id, taskRecordId))
        .run();
    } catch {
      // ignore
    }
    await logError({ module: 'task.pause', code: 'TASK_QUEUE_ERROR', error: err, contentId });
  }
  return true;
}

function retryDelayFor(attemptNumber, retryAfter) {
  const backoff = PUBLICATION_RETRY_DELAYS[Math.min(attemptNumber - 1, PUBLICATION_RETRY_DELAYS.length - 1)];
  const requested = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.ceil(retryAfter) : 0;
  return Math.min(PLATFORM_MAX_DELAY_SECONDS, Math.max(backoff, requested));
}

async function failPublication({ content, publication, code, reason, taskRecordId, notify, moduleName }) {
  const safe = redact(`${code}: ${reason}`, 480);
  const at = new Date();
  await db.update(publications)
    .set({ publicationStatus: PUBLICATION_STATUS.FAILED, lastError: safe, updatedAt: at })
    .where(eq(publications.id, publication.id))
    .run();
  await setContentState(content.id, CONTENT_STATUS.FAILED, { lastError: safe });
  await logError({ module: moduleName, code, message: safe, contentId: content.id });
  await finishTaskRecord(taskRecordId, TASK_STATUS.FAILED, safe);
  if (notify) {
    await notifyAdmins(`❌ Publication of content #${content.id} “${String(content.title).slice(0, 120)}” failed: ${safe}`);
  }
}

/**
 * Perform one publication attempt. The task record has already been claimed.
 * `mode` is 'initial' (publication pending) or 'retry' (publication retry_wait).
 */
export async function runPublicationAttempt({ contentId, taskRecordId, taskType, mode }) {
  const expectedPubStatus = mode === 'retry' ? PUBLICATION_STATUS.RETRY_WAIT : PUBLICATION_STATUS.PENDING;
  const expectedContentStatus = mode === 'retry' ? CONTENT_STATUS.RETRY_WAIT : CONTENT_STATUS.READY;
  const moduleName = `task.${taskType || 'publishContent'}`;

  const content = await getContentRow(contentId);
  if (!content) {
    await finishTaskRecord(taskRecordId, TASK_STATUS.FAILED, 'CONTENT_NOT_FOUND');
    return;
  }
  const publication = await getPublicationRow(content.id);
  if (!publication) {
    await finishTaskRecord(taskRecordId, TASK_STATUS.FAILED, 'PUBLICATION_NOT_FOUND');
    return;
  }

  if (publication.publicationStatus === PUBLICATION_STATUS.PUBLISHED || content.processingStatus === CONTENT_STATUS.PUBLISHED) {
    await finishTaskRecord(taskRecordId, TASK_STATUS.DONE, 'ALREADY_PUBLISHED');
    return;
  }
  if (publication.publicationStatus === PUBLICATION_STATUS.UNKNOWN_NEEDS_RECONCILIATION) {
    await finishTaskRecord(taskRecordId, TASK_STATUS.DONE, 'RECONCILIATION_REQUIRED');
    return;
  }
  if (publication.publicationStatus !== expectedPubStatus || content.processingStatus !== expectedContentStatus) {
    await finishTaskRecord(taskRecordId, TASK_STATUS.DONE, `STATE_CHANGED:${publication.publicationStatus}`);
    return;
  }

  // Pre-send configuration checks (no retry budget consumed on success paths).
  const destination = await getActiveGroup('destination');
  if (!destination) {
    await failPublication({
      content, publication, code: 'INVALID_INPUT',
      reason: 'No active destination channel is configured.',
      taskRecordId, notify: true, moduleName,
    });
    return;
  }

  const shortLink = await getActiveShortLink(content.id);
  if (!shortLink) {
    await failPublication({
      content, publication, code: 'INVALID_URL',
      reason: 'No active short link exists for this content.',
      taskRecordId, notify: true, moduleName,
    });
    return;
  }
  const linkCheck = validateShortUrl(shortLink.shortUrl);
  if (!linkCheck.ok) {
    await failPublication({
      content, publication, code: 'INVALID_URL',
      reason: 'The stored short URL is not a valid public HTTPS URL.',
      taskRecordId, notify: true, moduleName,
    });
    return;
  }

  const mediaRow = await getMediaRow(content.id);
  let mediaType = 'none';
  let mediaPayload = null;
  if (mediaRow && (mediaRow.mediaType === 'photo' || mediaRow.mediaType === 'video')) {
    if (mediaRow.mediaUrl) {
      const mediaCheck = validateMediaUrl(mediaRow.mediaUrl, { allowHttp: false });
      if (!mediaCheck.ok) {
        await failPublication({
          content, publication, code: mediaCheck.code || 'INVALID_URL',
          reason: 'The stored external media URL is not a valid public HTTPS URL.',
          taskRecordId, notify: true, moduleName,
        });
        return;
      }
      mediaType = mediaRow.mediaType;
      mediaPayload = mediaCheck.value;
    } else {
      // External-URL-only policy: persistent Telegram file_id media is
      // rejected; new intake never stores file IDs.
      await failPublication({
        content, publication, code: 'INVALID_URL',
        reason: 'The stored media has no valid external URL. Telegram file_id media is not accepted.',
        taskRecordId, notify: true, moduleName,
      });
      return;
    }
  }

  let postText;
  try {
    postText = buildPostText({ title: content.title, description: content.description }, linkCheck.value, { caption: mediaType !== 'none' });
  } catch (err) {
    const code = err && err.code ? err.code : 'INTERNAL_ERROR';
    await failPublication({
      content, publication, code,
      reason: err && err.message ? err.message : 'The post text could not be built.',
      taskRecordId, notify: true, moduleName,
    });
    return;
  }

  // Persist `publishing` before sending. Conditional update: only one winner.
  const claimAt = new Date();
  const claim = await db.update(publications)
    .set({
      publicationStatus: PUBLICATION_STATUS.PUBLISHING,
      attempts: publication.attempts + 1,
      lastError: null,
      updatedAt: claimAt,
    })
    .where(and(
      eq(publications.id, publication.id),
      eq(publications.publicationStatus, expectedPubStatus),
      eq(publications.attempts, publication.attempts),
    ))
    .run();
  if (!claim || claim.rowsAffected !== 1) {
    await finishTaskRecord(taskRecordId, TASK_STATUS.DONE, 'STATE_CHANGED_AT_CLAIM');
    return;
  }
  const attemptNumber = publication.attempts + 1;
  await setContentState(content.id, CONTENT_STATUS.PUBLISHING, { lastError: null });

  let sent = null;
  let sendError = null;
  try {
    if (mediaType === 'photo') {
      sent = await api.sendPhoto({
        chat_id: destination.telegramGroupId,
        photo: mediaPayload,
        caption: postText,
      });
    } else if (mediaType === 'video') {
      sent = await api.sendVideo({
        chat_id: destination.telegramGroupId,
        video: mediaPayload,
        caption: postText,
      });
    } else {
      sent = await api.sendMessage({
        chat_id: destination.telegramGroupId,
        text: postText,
        link_preview_options: { is_disabled: false },
      });
    }
  } catch (err) {
    sendError = err;
  }

  // Confirmed success: a Message with a message_id.
  if (!sendError && sent && (typeof sent.message_id === 'number' || typeof sent.message_id === 'string')) {
    const doneAt = new Date();
    const messageId = String(sent.message_id);
    const chatId = sent.chat && sent.chat.id !== undefined ? String(sent.chat.id) : destination.telegramGroupId;
    await db.update(publications)
      .set({
        publicationStatus: PUBLICATION_STATUS.PUBLISHED,
        destinationGroupId: chatId,
        destinationMessageId: messageId,
        publishedAt: doneAt,
        lastError: null,
        updatedAt: doneAt,
      })
      .where(eq(publications.id, publication.id))
      .run();
    await updateContentFields(content.id, {
      processingStatus: CONTENT_STATUS.PUBLISHED,
      lastError: null,
      updatedAt: doneAt,
    });
    await finishTaskRecord(taskRecordId, TASK_STATUS.DONE, null);
    return;
  }

  const classified = sendError
    ? classifyTelegramSendError(sendError)
    : { kind: 'ambiguous', code: 'TELEGRAM_API_ERROR', message: 'Telegram returned an unexpected send result.', retryAfter: null };

  // 429 rate limit: bounded retry respecting retry_after.
  if (classified.kind === 'retryable') {
    const shortMessage = redact(`${classified.code}: ${classified.message}`, 260)
      || 'RATE_LIMITED: Telegram rate limit reached.';
    if (attemptNumber < MAX_PUBLICATION_ATTEMPTS) {
      const delay = retryDelayFor(attemptNumber, classified.retryAfter);
      const at = new Date();
      const retryNote = `${shortMessage} (retry scheduled in ${delay}s)`;
      await db.update(publications)
        .set({ publicationStatus: PUBLICATION_STATUS.RETRY_WAIT, lastError: retryNote, updatedAt: at })
        .where(eq(publications.id, publication.id))
        .run();
      await setContentState(content.id, CONTENT_STATUS.RETRY_WAIT, { lastError: retryNote });
      const queued = await queueTaskForContent({
        contentId: content.id,
        taskType: TASK_TYPE.RETRY_PUBLICATION,
        delaySeconds: delay,
        maxAttempts: RETRY_TASK_MAX_ATTEMPTS,
      });
      await finishTaskRecord(
        taskRecordId,
        TASK_STATUS.DONE,
        `RATE_LIMITED: retry scheduled in ${delay}s${queued.queued ? '' : '; enqueue failed and is pending recovery'}`,
      );
      return;
    }
    await failPublication({
      content, publication, code: 'RATE_LIMITED',
      reason: `Retry attempts exhausted after repeated Telegram rate limits (${classified.message}).`,
      taskRecordId, notify: true, moduleName,
    });
    return;
  }

  // Ambiguous outcome: never auto-retry.
  if (classified.kind === 'ambiguous') {
    const at = new Date();
    const telegramText = redact(`${classified.code}: ${classified.message}`, 260)
      || 'TELEGRAM_API_ERROR: unknown send outcome';
    const contentMessage = 'PUBLICATION_RECONCILIATION_REQUIRED: The Telegram send outcome is unknown. Check the destination channel history and confirm reconciliation before retrying.';
    await db.update(publications)
      .set({
        publicationStatus: PUBLICATION_STATUS.UNKNOWN_NEEDS_RECONCILIATION,
        lastError: telegramText,
        updatedAt: at,
      })
      .where(eq(publications.id, publication.id))
      .run();
    await setContentState(content.id, CONTENT_STATUS.FAILED, { lastError: contentMessage });
    await logError({ module: moduleName, code: 'TELEGRAM_API_ERROR', message: telegramText, contentId: content.id });
    await finishTaskRecord(taskRecordId, TASK_STATUS.FAILED, telegramText);
    await notifyAdmins(
      `⚠️ Content #${content.id} “${String(content.title).slice(0, 120)}”: Telegram send outcome is unknown (${telegramText}). ` +
      'It is marked for reconciliation and will NOT be retried automatically. Verify the destination channel before confirming a retry.',
    );
    return;
  }

  // Confirmed 4xx rejection: terminal, no automatic retry.
  await failPublication({
    content, publication, code: classified.code || 'TELEGRAM_API_ERROR',
    reason: classified.message || 'Telegram rejected the message.',
    taskRecordId, notify: true, moduleName,
  });
}

/**
 * Reset publication/content state for a manual retry (used by retryContent).
 * Exported for reuse and tests.
 */
export async function resetForManualRetry({ content, publication, confirmReconciliation }) {
  const now = new Date();
  const publicationRow = publication || await ensurePublication(content.id);
  if (publicationRow.publicationStatus === PUBLICATION_STATUS.UNKNOWN_NEEDS_RECONCILIATION && !confirmReconciliation) {
    return { ok: false, code: 'PUBLICATION_RECONCILIATION_REQUIRED', message: 'The previous Telegram send outcome is unknown. Confirm reconciliation before retrying.' };
  }
  const hasLink = Boolean(await getActiveShortLink(content.id));
  await db.update(publications)
    .set({
      publicationStatus: PUBLICATION_STATUS.PENDING,
      attempts: 0,
      lastError: null,
      destinationMessageId: null,
      destinationGroupId: null,
      publishedAt: null,
      updatedAt: now,
    })
    .where(eq(publications.id, publicationRow.id))
    .run();
  if (hasLink) {
    await setContentState(content.id, CONTENT_STATUS.READY, { lastError: null });
    const queued = await queueTaskForContent({ contentId: content.id, taskType: TASK_TYPE.PUBLISH_CONTENT });
    return { ok: true, queued: queued.queued, taskRecordId: queued.record.id, stage: 'publish', error: queued.error || null };
  }
  await setContentState(content.id, CONTENT_STATUS.RECEIVED, { lastError: null });
  const queued = await queueTaskForContent({ contentId: content.id, taskType: TASK_TYPE.PROCESS_CONTENT });
  return { ok: true, queued: queued.queued, taskRecordId: queued.record.id, stage: 'process', error: queued.error || null };
}
