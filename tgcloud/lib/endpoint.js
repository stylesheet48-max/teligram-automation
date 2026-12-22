// Wraps an endpoint module implementation with authentication, role checks,
// consistent success/error envelopes and redacted error logging.
//
// Platform envelope: the endpoint return value becomes `result` of
// `{ ok: true, result }`; EndpointError becomes a 400 with
// `{ ok: false, error_type: "ENDPOINT_ERROR", description, parameters }`.
// The application-level contract (API.md) lives inside that:
//   success: { success: true, data }
//   error:   EndpointError(message, { code }) -> client normalizes to
//            { success: false, error: { code, message } }

import { EndpointError } from 'sdk';
import { resolveAdmin, requireOwner } from './auth.js';
import { AppError, LOGGED_ERROR_CODES } from './errors.js';
import { logError } from './logger.js';
import { isPinConfigured, resolveSession } from './app-security.js';
import { enforceRateLimit } from './request-security.js';

export function defineEndpoint(name, options, handler) {
  if (typeof options === 'function') {
    handler = options;
    options = {};
  }
  const opts = options || {};
  return async function endpoint(input, ctx) {
    const safeInput = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    try {
      const admin = await resolveAdmin(ctx);
      if (opts.ownerOnly) requireOwner(admin);
      if (!opts.skipRateLimit) {
        await enforceRateLimit(admin, {
          bucket: opts.rateBucket || 'endpoint',
          max: opts.rateMax || 240,
          windowSeconds: opts.rateWindowSeconds || 60,
        });
      }

      // When an App PIN is configured, every protected endpoint (except the
      // explicit auth/settings bridge endpoints) also requires a live
      // 12-hour session token bound to this platform-verified admin.
      let session = null;
      if (!opts.skipPinGate && await isPinConfigured()) {
        const token = typeof safeInput.sessionToken === 'string' ? safeInput.sessionToken : safeInput._sessionToken;
        const check = await resolveSession(admin, token);
        if (!check.valid) {
          const messages = {
            SESSION_EXPIRED: 'Your App PIN session expired. Enter your PIN to continue.',
            SESSION_REVOKED: 'This session was signed out. Enter your App PIN to continue.',
            SESSION_INVALID: 'This session is not valid for the signed-in administrator. Enter your App PIN to continue.',
            SESSION_REQUIRED: 'Enter your App PIN to unlock this session.',
          };
          throw new EndpointError(messages[check.reason] || messages.SESSION_REQUIRED, { code: check.reason || 'SESSION_REQUIRED' });
        }
        session = check.session;
      }

      const data = await handler(safeInput, { admin, ctx, session });
      return { success: true, data: data === undefined ? null : data };
    } catch (err) {
      if (err instanceof EndpointError) throw err;
      if (err instanceof AppError) {
        if (LOGGED_ERROR_CODES.has(err.code)) {
          await logError({ module: `endpoint.${name}`, code: err.code, error: err });
        }
        const params = err.details && typeof err.details === 'object' ? { ...err.details, code: err.code } : { code: err.code };
        throw new EndpointError(err.message || 'Request failed.', params);
      }
      await logError({ module: `endpoint.${name}`, code: 'INTERNAL_ERROR', error: err });
      throw new EndpointError('An unexpected error occurred. Please try again.', { code: 'INTERNAL_ERROR' });
    }
  };
}

export function fail(code, message) {
  throw new AppError(code, message);
}
