// endpoints/recoverPin.js — Verified Telegram owner PIN recovery. Works only
// for an active owner whose Telegram identity was verified by the platform;
// it resets the App PIN, clears rate limits and revokes all previous sessions.

import { defineEndpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import {
  clearPinFailures,
  createSession,
  setAppPin,
  validatePinFormat,
} from '../lib/app-security.js';
import { logActivity } from '../lib/logger.js';

export default defineEndpoint('recoverPin', { ownerOnly: true, skipPinGate: true }, async (input, { admin }) => {
  const nextPin = validatePinFormat(input.pin !== undefined ? input.pin : input.newPin);
  const confirm = input.confirmPin !== undefined ? validatePinFormat(input.confirmPin) : nextPin;
  if (nextPin !== confirm) throw new AppError('INVALID_INPUT', 'PIN confirmation does not match.');
  await setAppPin(nextPin);
  await clearPinFailures(admin.telegramId);
  const session = await createSession(admin);
  await logActivity({
    adminId: admin.id,
    action: 'security.pin.recover',
    targetType: 'owner_config',
    targetId: 'app_pin',
  });
  return {
    recovered: true,
    session,
    message: 'App PIN reset through verified Telegram owner recovery. Previous sessions were signed out.',
  };
});
