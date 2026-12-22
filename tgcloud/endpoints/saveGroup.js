// endpoints/saveGroup.js — Owner: create/update a source group or destination channel.
// Business rule: at most one active source and one active destination chat.
// Every save verifies the chat with Telegram getChat and enforces the confirmed
// chat type (source = group/supergroup only; destination = channel only) before
// persisting. `testConnection: true` additionally records a group.test activity.

import { db } from 'sdk';
import { and, eq, ne } from 'sdk/db';
import { groups } from '../schema.js';
import { defineEndpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import { GROUP_STATUSES, GROUP_TYPES } from '../lib/constants.js';
import {
  invalid,
  normalizeTelegramGroupId,
  parseBoolean,
  parseEnum,
  parseOptionalString,
} from '../lib/validate.js';
import { toPositiveInt } from '../lib/repository.js';
import { checkGroupConnection } from '../lib/group-service.js';
import { logActivity } from '../lib/logger.js';
import { groupDto } from '../lib/serializers.js';

export default defineEndpoint('saveGroup', { ownerOnly: true }, async (input, { admin }) => {
  const telegramGroupId = normalizeTelegramGroupId(input.telegramGroupId);
  const groupType = parseEnum(input.groupType, GROUP_TYPES, 'groupType');
  const groupName = parseOptionalString(input.groupName, 'groupName', { max: 128 });
  const statusInput = input.status === undefined || input.status === null || input.status === ''
    ? null
    : parseEnum(input.status, GROUP_STATUSES, 'status');
  const wantTest = input.testConnection === undefined ? false : parseBoolean(input.testConnection, 'testConnection');
  const id = input.id === undefined || input.id === null || input.id === '' ? null : toPositiveInt(input.id);
  if (input.id !== undefined && input.id !== null && input.id !== '' && !id) throw invalid('id must be a positive integer.');

  let existingById = null;
  if (id) {
    existingById = await db.select().from(groups).where(eq(groups.id, id)).get();
    if (!existingById) throw invalid('Group not found.');
  }
  const existingByChat = await db.select().from(groups).where(eq(groups.telegramGroupId, telegramGroupId)).get();
  if (existingByChat && existingById && existingByChat.id !== existingById.id) {
    throw invalid('Another group is already configured with this Telegram group ID.');
  }
  const current = existingById || existingByChat || null;

  if (current && current.groupType !== groupType) {
    const currentRoleLabel = current.groupType === 'source' ? 'source group' : 'destination channel';
    throw invalid(`This chat is already configured as a ${currentRoleLabel}.`);
  }

  // Verify visibility and Telegram-reported chat.type before any database write.
  // Never infer the type from the numeric chat ID prefix.
  const check = await checkGroupConnection(telegramGroupId, { groupType });
  if (!check.ok) {
    throw invalid(check.error || 'The Telegram chat could not be verified for this group type.');
  }

  const now = new Date();
  const nextStatus = statusInput || (current ? current.status : 'active');
  let savedId;
  if (current) {
    const set = {
      telegramGroupId,
      groupType,
      groupName: groupName === null ? current.groupName : groupName,
      status: nextStatus,
      lastCheckedAt: now,
      updatedAt: now,
    };
    await db.update(groups).set(set).where(eq(groups.id, current.id)).run();
    savedId = current.id;
  } else {
    const rows = await db.insert(groups).values({
      telegramGroupId,
      groupName,
      groupType,
      status: nextStatus,
      lastCheckedAt: now,
      createdAt: now,
      updatedAt: now,
    }).returning().run();
    savedId = Array.isArray(rows) && rows[0] ? rows[0].id : null;
    if (!savedId) throw new AppError('INTERNAL_ERROR', 'The group could not be saved.');
  }

  // Single active group per type: deactivate any other active group of this type.
  if (nextStatus === 'active') {
    await db.update(groups)
      .set({ status: 'inactive', updatedAt: now })
      .where(and(eq(groups.groupType, groupType), eq(groups.status, 'active'), ne(groups.id, savedId)))
      .run();
  }

  const saved = await db.select().from(groups).where(eq(groups.id, savedId)).get();
  await logActivity({
    adminId: admin.id,
    action: 'group.save',
    targetType: 'group',
    targetId: String(savedId),
  });
  if (wantTest) {
    await logActivity({
      adminId: admin.id,
      action: 'group.test',
      targetType: 'group',
      targetId: String(savedId),
    });
  }

  return {
    group: groupDto(saved),
    check: {
      ...check,
      checkedAt: saved && saved.lastCheckedAt ? new Date(saved.lastCheckedAt).toISOString() : now.toISOString(),
    },
  };
});
