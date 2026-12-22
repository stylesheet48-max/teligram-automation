// Endpoint layer rate limiting and request hygiene.
//
// CSRF: LinkFlow never authenticates with cookies or ambient browser
// credentials. Every endpoint call is authenticated by Telegram's
// platform-verified initData, which is bound to the caller and supplied per
// request by Telegram.WebApp.Serverless.call. A cross-site page cannot obtain
// or forge that signed payload, so classic cookie CSRF does not apply. The
// backend also ignores client-supplied user IDs and refuses non-owner writes.
//
// Rate limiting uses the persistent kv store. Key-per-admin windows are
// bounded and best-effort: a kv outage never grants elevated access, it only
// skips throttling. Sensitive actions can pass a custom bucket/limit.

import { kv } from 'sdk';
import { AppError } from './errors.js';
import { redactError } from './redaction.js';

const DEFAULT_WINDOW_SECONDS = 60;
const DEFAULT_MAX_REQUESTS = 240;

function rateKey(bucket, telegramId) {
  const safeBucket = String(bucket || 'endpoint').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 32) || 'endpoint';
  const safeId = String(telegramId || 'unknown').replace(/[^0-9]/g, '').slice(0, 24) || 'unknown';
  return `rate:${safeBucket}:${safeId}`.slice(0, 128);
}

export async function checkRateLimit({ bucket = 'endpoint', telegramId, max = DEFAULT_MAX_REQUESTS, windowSeconds = DEFAULT_WINDOW_SECONDS }) {
  const key = rateKey(bucket, telegramId);
  const now = Date.now();
  let state = null;
  try {
    state = await kv.get(key, { consistent: true });
  } catch {
    return { allowed: true, remaining: max, retryAfter: 0 };
  }
  const resetAt = state && Number.isFinite(Number(state.resetAt)) ? Number(state.resetAt) : 0;
  let count = state && Number.isFinite(Number(state.count)) ? Number(state.count) : 0;
  let nextResetAt = resetAt;
  if (!resetAt || resetAt <= now) {
    count = 0;
    nextResetAt = now + windowSeconds * 1000;
  }
  if (count >= max) {
    const retryAfter = Math.max(1, Math.ceil((nextResetAt - now) / 1000));
    return { allowed: false, remaining: 0, retryAfter };
  }
  try {
    await kv.set(key, { count: count + 1, resetAt: nextResetAt }, { ttl: Math.max(windowSeconds * 2, 120) });
  } catch {
    // Storage failure must not crash the endpoint.
  }
  return { allowed: true, remaining: Math.max(0, max - count - 1), retryAfter: 0 };
}

export async function enforceRateLimit(admin, options = {}) {
  const result = await checkRateLimit({ ...options, telegramId: admin && admin.telegramId });
  if (!result.allowed) {
    throw new AppError(
      'RATE_LIMITED',
      `Too many requests. Try again in ${result.retryAfter} seconds.`,
      { retryAfter: result.retryAfter },
    );
  }
  return result;
}

export function safeLogContext(err) {
  return redactError(err, 200);
}
