// Deployment-time first-owner allowlist.
//
// The generated Telegram Serverless SDK exposes no environment/secrets API
// (verified in docs/tgcloud-sdk.md). The intended first owner can be supplied
// through this local/runtime configuration object or the centralized config
// layer (`.env` locally / injected runtime environment). This value is not a
// secret: it is compared against the platform-verified Telegram user ID in
// `ctx.initData.user`. An empty or malformed value keeps first-owner
// initialization disabled (fail closed).

import { getConfigValue } from './config.js';

export const ownerInitConfig = {
  // Leave empty until the exact numeric Telegram Owner ID is confirmed.
  // Do not invent, reuse, or hard-code an unverified ID.
  initialOwnerTelegramId: '',
};

export function getInitialOwnerTelegramId() {
  const direct = String(ownerInitConfig.initialOwnerTelegramId || '').trim();
  const configured = direct || String(getConfigValue('INITIAL_OWNER_TELEGRAM_ID') || '').trim();
  return /^[1-9]\d{0,19}$/.test(configured) ? configured : null;
}

export function isInitialOwnerConfigured() {
  return getInitialOwnerTelegramId() !== null;
}
