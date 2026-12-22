// Mini App API client. Calls only the deployed `tgcloud/endpoints/*` modules
// through the platform-documented Telegram.WebApp.Serverless.call bridge.
// Response envelope (API.md): every endpoint returns { success, data } and
// refusals arrive as platform errors that are normalized into ApiError.

import { getWebApp } from './telegram.js';
import { copyText } from './format.js';

export class ApiError extends Error {
  constructor(code, message, parameters = null) {
    super(message || 'The request failed.');
    this.name = 'ApiError';
    this.code = code || 'INTERNAL_ERROR';
    this.parameters = parameters || null;
  }
}

function normalizePlatformError(err) {
  const params = err && typeof err.parameters === 'object' && err.parameters !== null ? err.parameters : {};
  const type = typeof err?.type === 'string' ? err.type : '';
  const rawMessage = typeof err?.message === 'string' && err.message
    ? err.message
    : (typeof err?.description === 'string' ? err.description : '');
  let code = typeof params.code === 'string' && params.code ? params.code : null;
  if (!code) {
    if (type === 'ENDPOINT_ERROR') code = 'INVALID_INPUT';
    else if (/UNAUTH|AUTH|SESSION/i.test(type) || /init data|session|unauthor/i.test(rawMessage)) code = 'AUTH_REQUIRED';
    else if (/FORBIDDEN/i.test(type)) code = 'ADMIN_ONLY';
    else if (type === 'INTERNAL') code = 'INTERNAL_ERROR';
    else code = type || 'INTERNAL_ERROR';
  }
  return new ApiError(code, rawMessage || 'The request failed. Please try again.', params);
}

export function callEndpoint(name, input = {}) {
  const wa = getWebApp();
  const serverless = wa && wa.Serverless;
  if (!serverless || typeof serverless.call !== 'function') {
    return Promise.reject(new ApiError(
      'BRIDGE_UNAVAILABLE',
      'The Telegram Mini App bridge is not available. Open LinkFlow from the Telegram bot.',
    ));
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };
    try {
      serverless.call(name, input || {}, (err, result) => {
        if (err) {
          finish(reject, normalizePlatformError(err));
          return;
        }
        if (result && typeof result === 'object' && result.success === true) {
          finish(resolve, result.data === undefined ? null : result.data);
          return;
        }
        if (result && typeof result === 'object' && result.success === false) {
          const e = result.error || {};
          finish(reject, new ApiError(e.code || 'INTERNAL_ERROR', e.message || 'The request failed.', null));
          return;
        }
        finish(resolve, result === undefined ? null : result);
      });
    } catch (err) {
      finish(reject, new ApiError('INTERNAL_ERROR', err && err.message ? err.message : 'The request could not be sent.'));
    }
  });
}

export function openExternal(url) {
  const value = typeof url === 'string' ? url.trim() : '';
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const wa = getWebApp();
    if (wa && typeof wa.openLink === 'function') {
      wa.openLink(value, { try_instant_view: false });
      return true;
    }
  } catch {
    // Fall through to window.open.
  }
  try {
    window.open(value, '_blank', 'noopener,noreferrer');
    return true;
  } catch {
    return false;
  }
}

export function copyToClipboard(text) {
  return copyText(text);
}

export function describeError(err) {
  if (!err) return { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' };
  if (err instanceof ApiError) return { code: err.code, message: err.message };
  if (typeof err === 'object' && (err.code || err.message)) {
    return { code: err.code || 'INTERNAL_ERROR', message: err.message || 'An unexpected error occurred.' };
  }
  return { code: 'INTERNAL_ERROR', message: String(err) };
}
