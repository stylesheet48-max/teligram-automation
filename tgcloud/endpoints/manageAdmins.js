// endpoints/manageAdmins.js — Owner: add, disable, enable or list
// administrators. Guards prevent disabling yourself or the last active owner.

import { db } from 'sdk';
import { asc, eq } from 'sdk/db';
import { admins } from '../schema.js';
import { defineEndpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import {
  invalid,
  normalizeTelegramUserId,
  parseEnum,
  parseOptionalString,
} from '../lib/validate.js';
import { countActiveOwners } from '../lib/auth.js';
import { ADMIN_ROLES } from '../lib/constants.js';
import { adminDto, viewerDto } from '../lib/serializers.js';
import { logActivity } from '../lib/logger.js';

async function listAdmins() {
  const rows = await db.select().from(admins).orderBy(asc(admins.id)).all();
  return rows.map(adminDto);
}

async function findAdmin(telegramId) {
  return db.select().from(admins).where(eq(admins.telegramId, telegramId)).get();
}

export default defineEndpoint('manageAdmins', { ownerOnly: true }, async (input, { admin }) => {
  const action = parseEnum(input.action, ['list', 'add', 'disable', 'enable'], 'action');
  if (action === 'list') {
    return { admins: await listAdmins(), viewer: viewerDto(admin) };
  }

  const telegramId = normalizeTelegramUserId(input.telegramId);
  const target = await findAdmin(telegramId);
  const now = new Date();

  if (action === 'add') {
    if (target) {
      throw invalid(target.status === 'active'
        ? 'This Telegram user is already an administrator.'
        : 'This administrator is disabled. Use the enable action instead.');
    }
    const role = input.role === undefined || input.role === null || input.role === ''
      ? 'admin'
      : parseEnum(input.role, ADMIN_ROLES, 'role');
    const usernameRaw = parseOptionalString(input.username, 'username', { max: 64 });
    const username = usernameRaw ? usernameRaw.replace(/^@/, '') : null;
    const rows = await db.insert(admins).values({
      telegramId,
      username,
      role,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    }).returning().run();
    const created = Array.isArray(rows) && rows[0] ? rows[0] : null;
    if (!created) throw new AppError('INTERNAL_ERROR', 'The administrator could not be added.');
    await logActivity({
      adminId: admin.id,
      action: 'admin.add',
      targetType: 'admin',
      targetId: String(created.id),
    });
    return { admin: adminDto(created), admins: await listAdmins(), viewer: viewerDto(admin) };
  }

  if (!target) throw invalid('Administrator not found.');

  if (action === 'disable') {
    if (target.status !== 'active') throw invalid('This administrator is already disabled.');
    if (target.telegramId === admin.telegramId) throw invalid('You cannot disable your own account.');
    if (target.role === 'owner') {
      const owners = await countActiveOwners();
      if (owners <= 1) {
        throw invalid('At least one active owner is required. Add another owner before disabling this one.');
      }
    }
    await db.update(admins).set({ status: 'disabled', updatedAt: now }).where(eq(admins.id, target.id)).run();
    await logActivity({
      adminId: admin.id,
      action: 'admin.disable',
      targetType: 'admin',
      targetId: String(target.id),
    });
    const updated = await findAdmin(telegramId);
    return { admin: adminDto(updated), admins: await listAdmins(), viewer: viewerDto(admin) };
  }

  // action === 'enable'
  if (target.status === 'active') throw invalid('This administrator is already active.');
  const usernameRaw = parseOptionalString(input.username, 'username', { max: 64 });
  const username = usernameRaw ? usernameRaw.replace(/^@/, '') : (target.username ?? null);
  await db.update(admins)
    .set({ status: 'active', username, updatedAt: now })
    .where(eq(admins.id, target.id))
    .run();
  await logActivity({
    adminId: admin.id,
    action: 'admin.enable',
    targetType: 'admin',
    targetId: String(target.id),
  });
  const updated = await findAdmin(telegramId);
  return { admin: adminDto(updated), admins: await listAdmins(), viewer: viewerDto(admin) };
});
