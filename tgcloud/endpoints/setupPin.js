// endpoints/setupPin.js — Owner: set or change the 4-digit App PIN. Changing
// an existing PIN requires that PIN (recovery for a forgotten PIN is handled by
// the verified Telegram owner through recoverPin). All other sessions are
// revoked and a fresh 12-hour session is issued.

import { defineEndpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import {
  clearPinFailures,
  createSession,
  getPinRateLimit,
  isPinConfigured,
  recordPinFailure,
  setAppPin,
  validatePinFormat,
  verifyAppPin,
} from '../lib/app-security.js';
import { logActivity } from '../lib/logger.js';

export default defineEndpoint('setupPin', { ownerOnly: true, skipPinGate: true }, async (input, { admin }) => {
  const configured = await isPinConfigured();
  if (configured) {
    const rate = await getPinRateLimit(admin.telegramId);
    if (rate.locked) {
      throw new AppError('RATE_LIMITED', `Too many incorrect PIN attempts. Try again in ${rate.retryAfter} seconds.`, { retryAfter: rate.retryAfter });
    }
    if (input.currentPin === undefined || input.currentPin === null || input.currentPin === '') {
      throw new AppError('INVALID_INPUT', 'currentPin is required to change an existing App PIN. Use owner PIN recovery if it was forgotten.');
    }
    const current = validatePinFormat(input.currentPin);
    if (!(await verifyAppPin(current))) {
      await recordPinFailure(admin.telegramId);
      throw new AppError('INVALID_PIN', 'Current PIN is incorrect.');
    }
    await clearPinFailures(admin.telegramId);
  }

  const nextPin = validatePinFormat(input.pin !== undefined ? input.pin : input.newPin);
  const confirm = input.confirmPin !== undefined ? validatePinFormat(input.confirmPin) : nextPin;
  if (nextPin !== confirm) throw new AppError('INVALID_INPUT', 'PIN confirmation does not match.');

  await setAppPin(nextPin);
  const session = await createSession(admin);
  await logActivity({
    adminId: admin.id,
    action: configured ? 'security.pin.change' : 'security.pin.setup',
    targetType: 'owner_config',
    targetId: 'app_pin',
  });
  return {
    configured: true,
    changed: configured,
    session,
    message: configured ? 'App PIN changed. Other sessions were signed out.' : 'App PIN configured.',
  };
});
