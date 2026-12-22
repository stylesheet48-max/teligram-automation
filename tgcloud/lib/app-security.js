// Application-layer App PIN, rate limiting and 12-hour admin sessions.
//
// The Telegram platform continues to verify initData on every endpoint call;
// the PIN/session layer is an additional owner-configured app lock. PINs are
// never stored in plaintext: a random salt and repeated SHA-256 hash are kept
// in owner_config. Session tokens are random, returned once to the client and
// stored only as a SHA-256 hash in `sessions`.

import { db, kv } from 'sdk';
import { and, eq, lt } from 'sdk/db';
import { ownerConfig, sessions } from '../schema.js';
import {
  APP_PIN_LENGTH,
  MAX_PIN_ATTEMPTS,
  PIN_LOCKOUT_SECONDS,
  SESSION_TTL_HOURS,
  AUTO_LOCK_MINUTES,
} from './constants.js';
import { AppError } from './errors.js';
import { sha256Hex, secureRandomHex, constantTimeEqual } from './crypto.js';

const PIN_CONFIG_KEY = 'app_pin';
const PIN_HASH_ITERATIONS = 2000;
const RATE_LIMIT_PREFIX = 'pin_fail:';

function pinInvalid(message = `PIN must be exactly ${APP_PIN_LENGTH} digits.`) {
  return new AppError('INVALID_INPUT', message);
}

export function validatePinFormat(pin) {
  const value = typeof pin === 'number' ? String(pin) : pin;
  if (typeof value !== 'string' || !new RegExp(`^\\d{${APP_PIN_LENGTH}}$`).test(value)) {
    throw pinInvalid();
  }
  return value;
}

function hashPin(pin, salt, iterations = PIN_HASH_ITERATIONS) {
  let digest = sha256Hex(`${salt}:${pin}`);
  for (let i = 1; i < iterations; i += 1) {
    digest = sha256Hex(`${salt}:${i}:${digest}`);
  }
  return digest;
}

async function readOwnerConfigValue(key) {
  const row = await db.select().from(ownerConfig).where(eq(ownerConfig.configKey, key)).get();
  if (!row) return null;
  if (row.configValue === null || row.configValue === undefined) return null;
  try {
    return JSON.parse(row.configValue);
  } catch {
    return null;
  }
}

async function writeOwnerConfigValue(key, value) {
  const encoded = JSON.stringify(value);
  const now = new Date();
  const existing = await db.select().from(ownerConfig).where(eq(ownerConfig.configKey, key)).get();
  if (existing) {
    await db.update(ownerConfig).set({ configValue: encoded, updatedAt: now }).where(eq(ownerConfig.id, existing.id)).run();
  } else {
    await db.insert(ownerConfig).values({ configKey: key, configValue: encoded, updatedAt: now }).run();
  }
}

export async function isPinConfigured() {
  const stored = await readOwnerConfigValue(PIN_CONFIG_KEY);
  return Boolean(stored && typeof stored.hash === 'string' && typeof stored.salt === 'string');
}

export async function setAppPin(pin) {
  const clean = validatePinFormat(pin);
  const salt = secureRandomHex(16);
  const hash = hashPin(clean, salt, PIN_HASH_ITERATIONS);
  await writeOwnerConfigValue(PIN_CONFIG_KEY, {
    salt,
    hash,
    iterations: PIN_HASH_ITERATIONS,
    updatedAt: new Date().toISOString(),
  });
  // Any existing sessions must be re-authenticated after a PIN change/reset.
  await revokeAllSessionsForAllAdmins();
}

export async function verifyAppPin(pin) {
  const clean = validatePinFormat(pin);
  const stored = await readOwnerConfigValue(PIN_CONFIG_KEY);
  if (!stored || typeof stored.hash !== 'string' || typeof stored.salt !== 'string') {
    throw new AppError('PIN_NOT_CONFIGURED', 'No App PIN has been configured yet.');
  }
  const iterations = Number.isInteger(stored.iterations) && stored.iterations > 0 ? stored.iterations : PIN_HASH_ITERATIONS;
  const candidate = hashPin(clean, stored.salt, iterations);
  return constantTimeEqual(candidate, stored.hash);
}

// ---------- Persistent PIN rate limiting (kv) ----------

function rateKey(telegramId) {
  return `${RATE_LIMIT_PREFIX}${String(telegramId)}`;
}

export async function getPinRateLimit(telegramId) {
  let state = null;
  try {
    state = await kv.get(rateKey(telegramId), { consistent: true });
  } catch {
    state = null;
  }
  const now = Date.now();
  const failures = state && Number.isFinite(Number(state.failures)) ? Number(state.failures) : 0;
  const lockedUntil = state && Number.isFinite(Number(state.lockedUntil)) ? Number(state.lockedUntil) : 0;
  const locked = lockedUntil > now;
  return {
    failures,
    locked,
    retryAfter: locked ? Math.ceil((lockedUntil - now) / 1000) : 0,
  };
}

export async function recordPinFailure(telegramId) {
  const current = await getPinRateLimit(telegramId);
  const failures = current.failures + 1;
  const now = Date.now();
  const lockedUntil = failures >= MAX_PIN_ATTEMPTS ? now + PIN_LOCKOUT_SECONDS * 1000 : 0;
  try {
    await kv.set(rateKey(telegramId), {
      failures: lockedUntil > 0 ? 0 : failures,
      lockedUntil,
      updatedAt: now,
    }, { ttl: PIN_LOCKOUT_SECONDS });
  } catch {
    // Rate-limit storage failure must not crash the endpoint.
  }
  return {
    failures,
    locked: lockedUntil > now,
    retryAfter: lockedUntil > now ? PIN_LOCKOUT_SECONDS : 0,
  };
}

export async function clearPinFailures(telegramId) {
  try {
    await kv.delete(rateKey(telegramId));
  } catch {
    // ignore
  }
}

// ---------- Sessions ----------

function hashToken(token) {
  return sha256Hex(String(token));
}

function publicSession(row, token) {
  return {
    sessionToken: token,
    expiresAt: row.expiresAt instanceof Date ? row.expiresAt.toISOString() : new Date(row.expiresAt).toISOString(),
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : new Date(row.createdAt).toISOString(),
    ttlHours: SESSION_TTL_HOURS,
    autoLockMinutes: AUTO_LOCK_MINUTES,
  };
}

export async function createSession(admin) {
  const token = secureRandomHex(32);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_HOURS * 3600 * 1000);
  const rows = await db.insert(sessions).values({
    adminId: admin.id,
    telegramId: String(admin.telegramId),
    tokenHash: hashToken(token),
    createdAt: now,
    lastSeenAt: now,
    expiresAt,
    revokedAt: null,
  }).returning().run();
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) throw new AppError('INTERNAL_ERROR', 'The session could not be created.');
  return publicSession(row, token);
}

export async function resolveSession(admin, token) {
  if (!isPinConfigured()) {
    return { valid: true, required: false, session: null };
  }
  if (typeof token !== 'string' || !/^[a-f0-9]{32,128}$/i.test(token)) {
    return { valid: false, required: true, reason: 'SESSION_REQUIRED' };
  }
  const hash = hashToken(token);
  const row = await db.select().from(sessions).where(eq(sessions.tokenHash, hash)).get();
  if (!row) return { valid: false, required: true, reason: 'SESSION_INVALID' };
  if (String(row.telegramId) !== String(admin.telegramId) || Number(row.adminId) !== Number(admin.id)) {
    return { valid: false, required: true, reason: 'SESSION_INVALID' };
  }
  if (row.revokedAt) return { valid: false, required: true, reason: 'SESSION_REVOKED' };
  const expires = row.expiresAt instanceof Date ? row.expiresAt.getTime() : new Date(row.expiresAt).getTime();
  if (!Number.isFinite(expires) || expires <= Date.now()) {
    return { valid: false, required: true, reason: 'SESSION_EXPIRED' };
  }
  const now = new Date();
  await db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, row.id)).run();
  return { valid: true, required: true, session: row };
}

export async function revokeSession(admin, token) {
  if (typeof token !== 'string' || !token) return false;
  const hash = hashToken(token);
  const row = await db.select().from(sessions).where(eq(sessions.tokenHash, hash)).get();
  if (!row) return false;
  if (admin && (String(row.telegramId) !== String(admin.telegramId) || Number(row.adminId) !== Number(admin.id))) {
    return false;
  }
  if (!row.revokedAt) {
    await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, row.id)).run();
  }
  return true;
}

export async function revokeAllSessionsForAdmin(admin) {
  await db.update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.adminId, admin.id), eq(sessions.telegramId, String(admin.telegramId))))
    .run();
}

async function revokeAllSessionsForAllAdmins() {
  // Revoke every active session row; no foreign keys so a direct update is safe.
  await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.revokedAt, null)).run().catch(() => {});
  // Some drivers do not match NULL with eq; fall back to a select/update sweep.
  try {
    const active = await db.select().from(sessions).all();
    const now = new Date();
    for (const row of active) {
      if (!row.revokedAt) {
        await db.update(sessions).set({ revokedAt: now }).where(eq(sessions.id, row.id)).run();
      }
    }
  } catch {
    // ignore
  }
}

export async function cleanupExpiredSessions() {
  const cutoff = new Date(Date.now() - 24 * 3600 * 1000);
  try {
    await db.delete(sessions).where(lt(sessions.expiresAt, cutoff)).run();
  } catch {
    // cleanup is best-effort and runs outside critical paths
  }
}

export function describeAuthPolicy() {
  return {
    pinLength: APP_PIN_LENGTH,
    sessionTtlHours: SESSION_TTL_HOURS,
    autoLockMinutes: AUTO_LOCK_MINUTES,
    maxAttempts: MAX_PIN_ATTEMPTS,
    lockoutSeconds: PIN_LOCKOUT_SECONDS,
    hashing: 'salted-repeated-sha256',
    tokenStorage: 'sha256-hash-only',
  };
}

export { hashToken };
