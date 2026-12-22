// tasks/generateShortLink.js — calls eligible provider adapters in priority
// order with bounded automatic fallback and stores the short link. Provider
// selection fails closed: no unverified, unapproved, disabled or credential-less
// adapter is ever called. Failures are typed, logged without secrets, and
// retried only within a bounded budget (30s / 2m, max 3 attempts).

import { db } from 'sdk';
import { shortLinks } from '../schema.js';
import {
  CONTENT_STATUS,
  PUBLICATION_RETRY_DELAYS,
  TASK_STATUS,
  TASK_TYPE,
} from '../lib/constants.js';
import { beginTaskRecord, finishTaskRecord, rescheduleTaskRecord } from '../lib/task-store.js';
import {
  ensurePublication,
  getActiveShortLink,
  getContentRow,
  insertProviderLog,
  setContentState,
} from '../lib/repository.js';
import {
  resolveProviderSelection,
  resolveFallbackProviderCandidates,
} from '../lib/providers/selection.js';
import { validateProviderLinkResult } from '../lib/providers/response.js';
import { AppError } from '../lib/errors.js';
import { redact } from '../lib/redaction.js';
import { logError } from '../lib/logger.js';
import { notifyAdmins } from '../lib/notify.js';
import { queueTaskForContent } from '../lib/dispatch.js';
import { handleTaskCrash } from '../lib/task-runner.js';

const CONFIG_ERROR_CODES = new Set([
  'PROVIDER_DISABLED',
  'PROVIDER_NOT_APPROVED',
  'PROVIDER_CREDENTIALS_UNAVAILABLE',
]);
const RETRYABLE_PROVIDER_CODES = new Set(['RATE_LIMITED', 'PROVIDER_API_ERROR']);
const PLATFORM_MAX_DELAY_SECONDS = 86400;

export default async function generateShortLink(input) {
  const taskType = TASK_TYPE.GENERATE_SHORT_LINK;
  const contentId = Number(input && input.contentId);
  const taskRecordId = input && input.taskRecordId;
  if (!Number.isInteger(contentId) || contentId <= 0) return;

  try {
    const claim = await beginTaskRecord(taskRecordId, taskType);
    if (!claim.ok) return;
    const record = claim.record;

    const content = await getContentRow(contentId);
    if (!content) {
      await finishTaskRecord(taskRecordId, TASK_STATUS.FAILED, 'CONTENT_NOT_FOUND');
      return;
    }
    if (content.processingStatus !== CONTENT_STATUS.SHORTENING) {
      await finishTaskRecord(taskRecordId, TASK_STATUS.DONE, `SKIPPED:${content.processingStatus}`);
      return;
    }

    const existing = await getActiveShortLink(contentId);
    if (existing) {
      await setContentState(contentId, CONTENT_STATUS.READY, { lastError: null });
      const queued = await queueTaskForContent({ contentId, taskType: TASK_TYPE.PUBLISH_CONTENT });
      await finishTaskRecord(
        taskRecordId,
        TASK_STATUS.DONE,
        queued.queued ? null : 'TASK_QUEUE_ERROR: publish enqueue failed; recovery pending',
      );
      return;
    }

    const selection = await resolveProviderSelection();
    if (!selection.ok) {
      const note = `${selection.code}: ${selection.message}`;
      await setContentState(contentId, CONTENT_STATUS.PROVIDER_PENDING, { lastError: note });
      await finishTaskRecord(taskRecordId, TASK_STATUS.DONE, note);
      return;
    }

    const fallbacks = await resolveFallbackProviderCandidates({
      excludeProviderIds: [selection.provider.id],
    });
    const candidates = [
      { provider: selection.provider, adapter: selection.adapter },
      ...fallbacks.map((item) => ({ provider: item.provider, adapter: item.adapter })),
    ];

    const attempts = record && Number.isFinite(record.attempts) ? record.attempts : 1;
    const maxAttempts = record && Number.isFinite(record.maxAttempts) ? record.maxAttempts : 1;
    let lastError = null;
    let storedLink = false;
    const failoverNotes = [];

    for (let index = 0; index < candidates.length; index += 1) {
      const { provider, adapter } = candidates[index];
      try {
        const requestId = `linkflow-content-${contentId}-attempt-${attempts}-provider-${provider.id}`;
        const result = await adapter.createShortLink({
          originalUrl: content.originalUrl,
          requestId,
        });
        const linkCheck = validateProviderLinkResult(result, { requestId });
        if (!linkCheck.ok) {
          throw new AppError('PROVIDER_API_ERROR', linkCheck.message);
        }

        // Persist the link once; re-check to avoid duplicates from a race.
        const latestExisting = await getActiveShortLink(contentId);
        if (!latestExisting) {
          await db.insert(shortLinks).values({
            contentId,
            providerId: provider.id,
            originalUrl: content.originalUrl,
            shortUrl: linkCheck.value.shortUrl,
            providerLinkId: linkCheck.value.providerLinkId,
            status: 'active',
            createdAt: new Date(),
          }).run();
        }
        await insertProviderLog({
          providerId: provider.id,
          contentId,
          requestStatus: 'success',
          errorCode: null,
          metadata: { fallbackAttempt: index, previousFailures: failoverNotes },
        });
        storedLink = true;
        break;
      } catch (err) {
        const appErr = err instanceof AppError ? err : new AppError('PROVIDER_API_ERROR', 'The provider request failed.');
        const safeMessage = redact(`${appErr.code}: ${appErr.message}`, 300);
        await insertProviderLog({
          providerId: provider.id,
          contentId,
          requestStatus: 'failed',
          errorCode: appErr.code,
          metadata: { fallbackAttempt: index },
        });
        lastError = appErr;
        failoverNotes.push(`${provider.providerName}:${appErr.code}`);
        // Try the next independently eligible provider; if none remain the
        // final error is handled below with the normal retry/failure policy.
      }
    }

    if (storedLink) {
      await ensurePublication(contentId);
      await setContentState(contentId, CONTENT_STATUS.READY, { lastError: null });
      const queued = await queueTaskForContent({ contentId, taskType: TASK_TYPE.PUBLISH_CONTENT });
      await finishTaskRecord(
        taskRecordId,
        TASK_STATUS.DONE,
        queued.queued ? null : 'TASK_QUEUE_ERROR: publish enqueue failed; recovery pending',
      );
      return;
    }

    const appErr = lastError || new AppError('PROVIDER_API_ERROR', 'No eligible provider succeeded.');
    const safeMessage = redact(`${appErr.code}: ${appErr.message}`, 300);

    if (CONFIG_ERROR_CODES.has(appErr.code)) {
      await setContentState(contentId, CONTENT_STATUS.PROVIDER_PENDING, { lastError: safeMessage });
      await finishTaskRecord(taskRecordId, TASK_STATUS.DONE, safeMessage);
      return;
    }

    await logError({ module: 'task.generateShortLink', code: appErr.code, message: safeMessage, contentId });

    const requested = appErr.details && Number.isFinite(Number(appErr.details.retryAfter))
      ? Math.ceil(Number(appErr.details.retryAfter))
      : 0;
    if (RETRYABLE_PROVIDER_CODES.has(appErr.code) && record && attempts < maxAttempts) {
      const backoff = PUBLICATION_RETRY_DELAYS[Math.min(attempts - 1, PUBLICATION_RETRY_DELAYS.length - 1)];
      const delay = Math.min(PLATFORM_MAX_DELAY_SECONDS, Math.max(backoff, requested));
      await setContentState(contentId, CONTENT_STATUS.SHORTENING, {
        lastError: `${safeMessage} (retry scheduled in ${delay}s)`,
      });
      const scheduled = await rescheduleTaskRecord(record, taskType, { contentId }, delay);
      if (!scheduled.scheduled && scheduled.error === 'task_record_changed') {
        await setContentState(contentId, CONTENT_STATUS.FAILED, { lastError: safeMessage });
      }
      return;
    }

    await setContentState(contentId, CONTENT_STATUS.FAILED, {
      lastError: `${safeMessage} (provider retry attempts exhausted)`,
    });
    await finishTaskRecord(taskRecordId, TASK_STATUS.FAILED, safeMessage);
    await notifyAdmins(
      `❌ Link generation failed for content #${contentId} “${String(content.title).slice(0, 120)}”: ${safeMessage}`,
      { title: 'Link generation failed', contentId },
    );
    return;
  } catch (err) {
    await handleTaskCrash(taskType, err, { contentId, taskRecordId });
  }
}
