// Security helpers for the standalone Termux LinkFlow Bot runtime.
// Handles salted scrypt password hashing, session token hashing, brute-force
// rate limiting, URL safety validation, and secret redaction for logs/errors.

import crypto from 'node:crypto';

export const TELEGRAM_ID_RE = /^[1-9]\d{0,19}$/;
export const CHAT_ID_RE = /^-\d{4,20}$/;
export const BOT_TOKEN_RE = /^\d{6,15}:[A-Za-z0-9_-]{25,120}$/;
export const PROVIDER_TOKEN_RE = /^[\x21-\x7e]{8,512}$/;
export const SELECTION_MODES = new Set(['manual', 'single', 'automatic']);
export const PROVIDER_NAMES = new Set(['gplinks', 'shrinkme']);

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { algorithm: 'scrypt', salt, hash, updatedAt: new Date().toISOString() };
}

export function verifyPasswordHash(candidate, record) {
  if (!record || record.algorithm !== 'scrypt') return false;
  if (typeof candidate !== 'string' || !candidate) return false;
  if (typeof record.salt !== 'string' || typeof record.hash !== 'string') return false;
  try {
    const expected = Buffer.from(record.hash, 'hex');
    const actual = crypto.scryptSync(candidate, record.salt, expected.length);
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function createSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function redact(input, maxLen = 400) {
  if (input === null || input === undefined) return '';
  let text = String(input).replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  // Telegram bot tokens in URLs or standalone
  text = text.replace(/(https?:\/\/api\.telegram\.org\/bot)\d{6,15}:[A-Za-z0-9_-]{20,}/gi, '$1[redacted-token]');
  text = text.replace(/\b\d{6,15}:[A-Za-z0-9_-]{25,}\b/g, '[redacted-token]');
  // Authorization headers
  text = text.replace(/(Authorization\s*:\s*)(?:Bearer|Basic)\s+[^\s,;]+/gi, '$1[redacted]');
  text = text.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [redacted]');
  // Secret-looking query or key=value pairs
  text = text.replace(/([?&](?:api|api_key|apikey|token|key|secret|password|auth)=)[^&\s]+/gi, '$1[redacted]');
  text = text.replace(/\b(api[_-]?key|token|secret|password)\s*([:=])\s*[^\s,;]+/gi, '$1$2[redacted]');
  if (text.length > maxLen) {
    text = text.slice(0, Math.max(0, maxLen - 1)) + '…';
  }
  return text;
}

export function redactError(err, maxLen = 300) {
  if (!err) return 'Unknown error';
  const msg = typeof err === 'string' ? err : (err.message || String(err));
  return redact(msg, maxLen);
}

function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host === '::1' || host === '[::1]') return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
  }
  return false;
}

export function validateHttpUrl(rawUrl, { allowHttp = false } = {}) {
  if (typeof rawUrl !== 'string') return { ok: false, error: 'URL must be text.' };
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return { ok: false, error: 'URL length is invalid.' };
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'URL is not valid.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URLs with embedded credentials are not allowed.' };
  }
  if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) {
    return { ok: false, error: allowHttp ? 'Only HTTP and HTTPS URLs are allowed.' : 'Only HTTPS URLs are allowed.' };
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    return { ok: false, error: 'Private or local network URLs are not allowed.' };
  }
  return { ok: true, value: parsed.toString(), url: parsed };
}

export function validatePinnedShortUrl(rawUrl, allowedHosts, originalUrl) {
  const check = validateHttpUrl(rawUrl, { allowHttp: false });
  if (!check.ok) return { ok: false, error: 'Provider returned an invalid short URL.' };
  const host = check.url.hostname.toLowerCase();
  const allowed = allowedHosts.some((h) => host === h || host.endsWith('.' + h));
  if (!allowed) return { ok: false, error: `Provider returned an unexpected domain (${host}).` };
  if (originalUrl && check.value === originalUrl) {
    return { ok: false, error: 'Provider returned the original URL unchanged.' };
  }
  return { ok: true, value: check.value };
}

export function createRateLimiter({ maxAttempts = 5, lockoutMs = 60 * 1000 } = {}) {
  const buckets = new Map();

  function state(key) {
    const now = Date.now();
    const cur = buckets.get(key);
    if (!cur) return { failures: 0, locked: false, retryAfter: 0 };
    if (cur.lockedUntil && cur.lockedUntil > now) {
      return { failures: cur.failures, locked: true, retryAfter: Math.ceil((cur.lockedUntil - now) / 1000) };
    }
    if (cur.lockedUntil && cur.lockedUntil <= now) {
      buckets.delete(key);
      return { failures: 0, locked: false, retryAfter: 0 };
    }
    return { failures: cur.failures, locked: false, retryAfter: 0 };
  }

  function recordFailure(key) {
    const now = Date.now();
    const cur = state(key);
    const failures = cur.failures + 1;
    if (failures >= maxAttempts) {
      buckets.set(key, { failures: 0, lockedUntil: now + lockoutMs });
      return { locked: true, retryAfter: Math.ceil(lockoutMs / 1000), remaining: 0 };
    }
    buckets.set(key, { failures, lockedUntil: 0 });
    return { locked: false, retryAfter: 0, remaining: maxAttempts - failures };
  }

  function clear(key) {
    buckets.delete(key);
  }

  return { state, recordFailure, clear };
}
