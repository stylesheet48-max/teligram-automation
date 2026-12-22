// endpoints/initializeOwner.js — Explicit first-owner initialization.
// Public endpoints never create an owner. This endpoint only succeeds when a
// server-side configured Telegram user ID matches the platform-verified Mini
// App caller and no administrators exist yet.

import { EndpointError } from 'sdk';
import { initializeConfiguredOwner } from '../lib/auth.js';
import { AppError, LOGGED_ERROR_CODES } from '../lib/errors.js';
import { logError } from '../lib/logger.js';
import { adminDto, viewerDto } from '../lib/serializers.js';

export default async function initializeOwnerEndpoint(input, ctx) {
  try {
    const owner = await initializeConfiguredOwner(ctx);
    return {
      success: true,
      data: {
        initialized: true,
        admin: adminDto(owner),
        viewer: viewerDto(owner),
      },
    };
  } catch (err) {
    if (err instanceof EndpointError) throw err;
    if (err instanceof AppError) {
      if (LOGGED_ERROR_CODES.has(err.code)) {
        await logError({ module: 'endpoint.initializeOwner', code: err.code, error: err });
      }
      throw new EndpointError(err.message || 'Request failed.', { code: err.code });
    }
    await logError({ module: 'endpoint.initializeOwner', code: 'INTERNAL_ERROR', error: err });
    throw new EndpointError('An unexpected error occurred. Please try again.', { code: 'INTERNAL_ERROR' });
  }
}
