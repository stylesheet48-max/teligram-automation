// Endpoint authentication & authorization using platform-verified init data.
// The client-supplied request body is never used to identify the caller.

import { EndpointError, db } from 'sdk';
import { and, eq } from 'sdk/db';
import { admins, settings } from '../schema.js';
import { SETTINGS_TABLE_LOCK_KEY } from './constants.js';
import { getInitialOwnerTelegramId } from './owner-config.js';
import { logActivity } from './logger.js';
import { sanitizeUsername } from './validate.js';

export function getVerifiedTelegramUser(ctx) {
  const user = ctx && ctx.initData && ctx.initData.user;
  if (!user || user.id === undefined || user.id === null) return null;
  const telegramId = String(user.id);
  if (!/^[1-9]\d{0,19}$/.test(telegramId)) return null;
  return {
    telegramId,
    username: sanitizeUsername(user.username),
  };
}

async function findAdminByTelegramId(telegramId) {
  return db.select().from(admins).where(eq(admins.telegramId, telegramId)).get();
}

/**
 * Create the single owner row for the configured initial owner. The settings
 * row is a unique-key claim, so concurrent initialization calls cannot create
 * two owners. The claim stores the Telegram ID of the winner; only that same
 * verified caller may (re)try creating the owner row if a previous attempt
 * crashed between claiming and inserting.
 */
async function createConfiguredOwner(user) {
  let claim;
  try {
    claim = await db.insert(settings)
      .values({
        settingKey: SETTINGS_TABLE_LOCK_KEY,
        settingValue: JSON.stringify({ telegramId: user.telegramId }),
        updatedAt: new Date(),
      })
      .onConflictDoNothing({ target: settings.settingKey })
      .returning()
      .run();
  } catch {
    return null;
  }
  const claimedNow = Array.isArray(claim) && claim.length > 0;
  if (!claimedNow) {
    const existingClaim = await db.select().from(settings).where(eq(settings.settingKey, SETTINGS_TABLE_LOCK_KEY)).get();
    if (!existingClaim) return null;
    let claimedTelegramId = null;
    try {
      const parsed = JSON.parse(existingClaim.settingValue);
      claimedTelegramId = parsed && parsed.telegramId ? String(parsed.telegramId) : null;
    } catch {
      claimedTelegramId = null;
    }
    if (claimedTelegramId !== user.telegramId) return null;
  }

  const existing = await findAdminByTelegramId(user.telegramId);
  if (existing) return existing;

  const now = new Date();
  let created;
  try {
    created = await db.insert(admins)
      .values({
        telegramId: user.telegramId,
        username: user.username,
        role: 'owner',
        status: 'active',
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .run();
  } catch {
    return null;
  }
  const row = Array.isArray(created) ? created[0] : null;
  if (row) {
    await logActivity({ adminId: row.id, action: 'owner.bootstrap', targetType: 'admin', targetId: String(row.id) });
  }
  return row || null;
}

/**
 * Explicit, fail-closed first-owner initialization used only by the
 * `initializeOwner` endpoint. It requires:
 * - a platform-verified Telegram user,
 * - a server-side configured initial owner Telegram ID matching that user,
 * - an empty `admins` table.
 * Public endpoints never call this; there is no first-caller bootstrap.
 */
export async function initializeConfiguredOwner(ctx) {
  const user = getVerifiedTelegramUser(ctx);
  if (!user) {
    throw new EndpointError('A verified Telegram Mini App session is required.', { code: 'AUTH_REQUIRED' });
  }
  const configuredOwnerId = getInitialOwnerTelegramId();
  if (!configuredOwnerId) {
    throw new EndpointError(
      'First-owner initialization is disabled until an initial owner Telegram ID is configured server-side.',
      { code: 'SETUP_DISABLED' },
    );
  }
  if (user.telegramId !== configuredOwnerId) {
    throw new EndpointError('This Telegram account is not the configured initial owner.', { code: 'ADMIN_ONLY' });
  }
  const totalAdmins = await db.$count(admins);
  if (totalAdmins > 0) {
    throw new EndpointError('Initial owner setup is already complete.', { code: 'SETUP_COMPLETED' });
  }
  const owner = await createConfiguredOwner(user);
  if (!owner) {
    const adminsNow = await db.$count(admins);
    if (adminsNow > 0) {
      throw new EndpointError('Initial owner setup is already complete.', { code: 'SETUP_COMPLETED' });
    }
    throw new EndpointError('The owner account could not be created. Please try again.', { code: 'INTERNAL_ERROR' });
  }
  return owner;
}

/**
 * Resolve the verified caller to an active admin row.
 * - Missing/invalid platform init data -> AUTH_REQUIRED.
 * - No admin row -> ADMIN_ONLY (never auto-creates an owner).
 * - Disabled admin -> ADMIN_ONLY.
 */
export async function resolveAdmin(ctx) {
  const user = getVerifiedTelegramUser(ctx);
  if (!user) {
    throw new EndpointError('A verified Telegram Mini App session is required.', { code: 'AUTH_REQUIRED' });
  }

  const admin = await findAdminByTelegramId(user.telegramId);
  if (!admin) {
    throw new EndpointError('Administrator access is required.', { code: 'ADMIN_ONLY' });
  }
  if (admin.status !== 'active') {
    throw new EndpointError('This administrator account is disabled.', { code: 'ADMIN_ONLY' });
  }
  return admin;
}

export function requireOwner(admin) {
  if (!admin || admin.role !== 'owner') {
    throw new EndpointError('Owner access is required for this action.', { code: 'OWNER_ONLY' });
  }
}

export async function countActiveOwners() {
  return db.$count(admins, and(eq(admins.role, 'owner'), eq(admins.status, 'active')));
}
