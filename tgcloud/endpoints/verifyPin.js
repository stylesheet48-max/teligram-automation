// endpoints/verifyPin.js — verifies the 4-digit App PIN for a verified active
// admin and issues a 12-hour session token. Failed attempts are rate-limited
// per Telegram account. The PIN is never stored or returned.

import { defineEndpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import { validatePinFormat } from '../lib/app-security.js';
import {
  clearPinFailures,
  createSession,
  getPinRateLimit,
  isPinConfigured,
  recordPinFailure,
  verifyAppPin,
} from '../lib/app-security.js';
import { describeAuthPolicy } from '../lib/app-security.js';
import { viewerDto } from '../lib/serializers.js';
import { logActivity } from '../lib/logger.js';

export default defineEndpoint('verifyPin', { skipPinGate: true }, async (input, { admin }) => {
  if (!(await isPinConfigured())) {
    throw new AppError('PIN_NOT_CONFIGURED', 'No App PIN has been configured yet. Ask the owner to set one in Settings.');
  }
  const rate = await getPinRateLimit(admin.telegramId);
  if (rate.locked) {
    throw new AppError('RATE_LIMITED', `Too many incorrect PIN attempts. Try again in ${rate.retryAfter} seconds.`, { retryAfter: rate.retryAfter });
  }
  const pin = validatePinFormat(input.pin);
  const ok = await verifyAppPin(pin);
  if (!ok) {
    const next = await recordPinFailure(admin.telegramId);
    if (next.locked) {
      throw new AppError('RATE_LIMITED', `Too many incorrect PIN attempts. Try again in ${next.retryAfter} seconds.`, { retryAfter: next.retryAfter });
    }
    throw new AppError('INVALID_PIN', `Incorrect PIN. ${Math.max(0, 5 - next.failures)} attempt(s) remaining.`);
  }
  await clearPinFailures(admin.telegramId);
  const session = await createSession(admin);
  await logActivity({ adminId: admin.id, action: 'security.session.unlock', targetType: 'admin', targetId: String(admin.id) });
  return {
    unlocked: true,
    session,
    viewer: viewerDto(admin),
    policy: describeAuthPolicy(),
  };
});
