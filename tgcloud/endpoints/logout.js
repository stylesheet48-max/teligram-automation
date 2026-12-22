// endpoints/logout.js — revokes the caller's current session token. Exempt
// from the PIN gate so an expired/locked session can always be cleared.

import { defineEndpoint } from '../lib/endpoint.js';
import { revokeSession } from '../lib/app-security.js';
import { logActivity } from '../lib/logger.js';

export default defineEndpoint('logout', { skipPinGate: true }, async (input, { admin }) => {
  const revoked = await revokeSession(admin, input.sessionToken);
  if (revoked) {
    await logActivity({ adminId: admin.id, action: 'security.session.logout', targetType: 'admin', targetId: String(admin.id) });
  }
  return { loggedOut: true, revoked };
});
