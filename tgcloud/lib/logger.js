// Redacted logging helpers. Logs never receive bot tokens, provider secrets,
// authorization headers or full secret-bearing URLs.

import { db } from 'sdk';
import { activityLogs, errorLogs } from '../schema.js';
import { LIMITS } from './constants.js';
import { redact, redactError } from './redaction.js';

export async function logActivity({ adminId = null, action, targetType = null, targetId = null }) {
  const row = {
    adminId: adminId === null || adminId === undefined ? null : adminId,
    action: String(action).slice(0, 100),
    targetType: targetType === null || targetType === undefined ? null : String(targetType).slice(0, 64),
    targetId: targetId === null || targetId === undefined ? null : String(targetId).slice(0, 128),
    createdAt: new Date(),
  };
  try {
    await db.insert(activityLogs).values(row).run();
  } catch (err) {
    console.warn('[linkflow] activity log write failed:', redactError(err));
  }
}

export async function logError({ module, code = 'INTERNAL_ERROR', error = null, message = null, contentId = null }) {
  const moduleName = String(module || 'unknown').slice(0, 100);
  const errorCode = String(code || 'INTERNAL_ERROR').slice(0, 64);
  const errorMessage = redact(message || redactError(error), LIMITS.MAX_LOG_MESSAGE_LENGTH);
  const row = {
    module: moduleName,
    errorCode,
    errorMessage,
    contentId: contentId === null || contentId === undefined ? null : contentId,
    createdAt: new Date(),
  };
  try {
    await db.insert(errorLogs).values(row).run();
  } catch (err) {
    console.warn('[linkflow] error log write failed:', redactError(err));
  }
  console.warn(`[linkflow] ${moduleName} ${errorCode}: ${errorMessage}`);
}

export function logInfo(message, context = undefined) {
  if (context === undefined) console.info('[linkflow]', redact(message, 300));
  else console.info('[linkflow]', redact(message, 300), context);
}
