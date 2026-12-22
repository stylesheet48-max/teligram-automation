// endpoints/getAuthStatus.js — verified admin only. Reports whether an App PIN
// is configured and whether the supplied session token is still valid. This
// endpoint is exempt from the PIN session gate so the Mini App can show the
// lock screen before any protected data is loaded.

import { defineEndpoint } from '../lib/endpoint.js';
import {
  describeAuthPolicy,
  isPinConfigured,
  resolveSession,
} from '../lib/app-security.js';
import { viewerDto } from '../lib/serializers.js';

export default defineEndpoint('getAuthStatus', { skipPinGate: true }, async (input, { admin }) => {
  const pinConfigured = await isPinConfigured();
  let sessionValid = true;
  let reason = null;
  let expiresAt = null;
  if (pinConfigured) {
    const check = await resolveSession(admin, input.sessionToken);
    sessionValid = check.valid;
    reason = check.valid ? null : check.reason;
    expiresAt = check.valid && check.session && check.session.expiresAt
      ? (check.session.expiresAt instanceof Date ? check.session.expiresAt.toISOString() : new Date(check.session.expiresAt).toISOString())
      : null;
  }
  return {
    pinConfigured,
    sessionValid,
    sessionRequired: pinConfigured && !sessionValid,
    reason,
    expiresAt,
    viewer: viewerDto(admin),
    policy: describeAuthPolicy(),
  };
});
