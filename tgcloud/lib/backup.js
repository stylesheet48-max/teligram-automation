// Manual, secret-free backup and restore of business data.
//
// Excluded on purpose:
// - providerCredentials (secret references) and any kv-held API tokens
// - ownerConfig (App PIN salt/hash) and sessions (session token hashes)
// - taskRecords (in-flight queue state is not portable; recovery recreates it)
// - backupMetadata / migrations (operational metadata)
//
// The backup payload is JSON and contains no credentials, tokens or hashes.
// Restore validates the envelope and allowed tables/columns before deleting
// existing rows. The runtime exposes no transaction API, so restore is
// table-by-table; keep a fresh backup before restoring.

import { db } from 'sdk';
import {
  activityLogs,
  admins,
  backupMetadata,
  clicks,
  content,
  errorLogs,
  groups,
  media,
  notifications,
  providerEarnings,
  providerLogs,
  providerResponses,
  providerRules,
  providers,
  publications,
  settings,
  shortLinks,
} from '../schema.js';
import { SETTINGS_TABLE_LOCK_KEY } from './constants.js';
import { AppError } from './errors.js';
import { sha256Hex, secureRandomHex } from './crypto.js';
import { toIso } from './dates.js';

export const BACKUP_FORMAT_VERSION = 1;
export const MAX_BACKUP_ROWS = 5000;
export const MAX_BACKUP_BYTES = 900000;

export const BACKUP_TABLES = [
  {
    name: 'admins',
    table: admins,
    columns: ['id', 'telegramId', 'username', 'role', 'status', 'createdAt', 'updatedAt'],
  },
  {
    name: 'groups',
    table: groups,
    columns: ['id', 'telegramGroupId', 'groupName', 'groupType', 'status', 'lastCheckedAt', 'createdAt', 'updatedAt'],
  },
  {
    name: 'content',
    table: content,
    columns: ['id', 'sourceChatId', 'sourceMessageId', 'senderTelegramId', 'title', 'description', 'originalUrl', 'contentType', 'category', 'processingStatus', 'idempotencyKey', 'lastError', 'createdAt', 'updatedAt'],
  },
  {
    name: 'media',
    table: media,
    columns: ['id', 'contentId', 'telegramFileId', 'fileUniqueId', 'mediaType', 'mediaUrl', 'fileSize', 'createdAt'],
  },
  {
    name: 'providers',
    table: providers,
    columns: ['id', 'providerName', 'adapterName', 'enabled', 'approvalStatus', 'selectionPriority', 'createdAt', 'updatedAt'],
  },
  {
    name: 'providerRules',
    table: providerRules,
    columns: ['id', 'selectionMode', 'defaultProviderId', 'updatedAt'],
  },
  {
    name: 'shortLinks',
    table: shortLinks,
    columns: ['id', 'contentId', 'providerId', 'originalUrl', 'shortUrl', 'providerLinkId', 'status', 'createdAt'],
  },
  {
    name: 'providerLogs',
    table: providerLogs,
    columns: ['id', 'providerId', 'contentId', 'requestStatus', 'errorCode', 'createdAt'],
  },
  {
    name: 'providerResponses',
    table: providerResponses,
    columns: ['id', 'providerId', 'contentId', 'operation', 'requestStatus', 'httpStatus', 'errorCode', 'metadata', 'createdAt'],
  },
  {
    name: 'providerEarnings',
    table: providerEarnings,
    columns: ['id', 'providerId', 'reportDate', 'reportedClicks', 'validVisits', 'reportedEarnings', 'currency', 'syncedAt'],
  },
  {
    name: 'clicks',
    table: clicks,
    columns: ['id', 'providerId', 'contentId', 'shortLinkId', 'clickDate', 'reportedClicks', 'validClicks', 'source', 'syncedAt'],
  },
  {
    name: 'publications',
    table: publications,
    columns: ['id', 'contentId', 'destinationGroupId', 'destinationMessageId', 'publicationStatus', 'attempts', 'lastError', 'publishedAt', 'createdAt', 'updatedAt'],
  },
  {
    name: 'notifications',
    table: notifications,
    columns: ['id', 'audience', 'notificationType', 'title', 'body', 'contentId', 'severity', 'readAt', 'createdAt'],
  },
  {
    name: 'activityLogs',
    table: activityLogs,
    columns: ['id', 'adminId', 'action', 'targetType', 'targetId', 'createdAt'],
  },
  {
    name: 'errorLogs',
    table: errorLogs,
    columns: ['id', 'module', 'errorCode', 'errorMessage', 'contentId', 'createdAt'],
  },
  {
    name: 'settings',
    table: settings,
    columns: ['id', 'settingKey', 'settingValue', 'updatedAt'],
  },
];

const TABLE_BY_NAME = new Map(BACKUP_TABLES.map((entry) => [entry.name, entry]));

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

function serializeRow(row, columns) {
  const out = {};
  for (const column of columns) {
    const value = row[column];
    if (value === undefined) out[column] = null;
    else if (value instanceof Date) out[column] = value.toISOString();
    else out[column] = value;
  }
  return out;
}

export function checksumForTables(tables) {
  return sha256Hex(stableStringify(tables));
}

export async function buildBackup() {
  const tables = {};
  const counts = {};
  let totalRows = 0;
  for (const entry of BACKUP_TABLES) {
    let rows = await db.select().from(entry.table).all();
    if (entry.name === 'settings') {
      rows = rows.filter((row) => row.settingKey !== SETTINGS_TABLE_LOCK_KEY);
    }
    if (!Array.isArray(rows)) rows = [];
    counts[entry.name] = rows.length;
    totalRows += rows.length;
    if (totalRows > MAX_BACKUP_ROWS) {
      throw new AppError('BACKUP_INVALID', `Backup exceeds the ${MAX_BACKUP_ROWS}-row safety limit. Export in smaller batches after archiving content.`);
    }
    tables[entry.name] = rows.map((row) => serializeRow(row, entry.columns));
  }
  const payload = {
    formatVersion: BACKUP_FORMAT_VERSION,
    createdAt: new Date().toISOString(),
    excludedSecrets: ['providerCredentials', 'ownerConfig', 'sessions', 'taskRecords'],
    counts,
    tables,
  };
  payload.checksum = checksumForTables(tables);
  const size = JSON.stringify(payload).length;
  if (size > MAX_BACKUP_BYTES) {
    throw new AppError('BACKUP_INVALID', 'Backup is too large for a single manual transfer. Archive old content first.');
  }
  return payload;
}

function parseBackupInput(raw) {
  let payload = raw;
  if (typeof raw === 'string') {
    if (raw.length > MAX_BACKUP_BYTES) throw new AppError('BACKUP_INVALID', 'Backup payload is too large.');
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new AppError('BACKUP_INVALID', 'Backup payload is not valid JSON.');
    }
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AppError('BACKUP_INVALID', 'Backup payload must be a JSON object.');
  }
  if (Number(payload.formatVersion) !== BACKUP_FORMAT_VERSION) {
    throw new AppError('BACKUP_INVALID', `Unsupported backup format version. Expected ${BACKUP_FORMAT_VERSION}.`);
  }
  if (!payload.tables || typeof payload.tables !== 'object' || Array.isArray(payload.tables)) {
    throw new AppError('BACKUP_INVALID', 'Backup is missing its tables object.');
  }
  return payload;
}

function sanitizeRestoreRows(entry, rawRows) {
  if (!Array.isArray(rawRows)) {
    throw new AppError('BACKUP_INVALID', `Backup table ${entry.name} must be an array.`);
  }
  const allowed = new Set(entry.columns);
  const rows = [];
  for (const raw of rawRows) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new AppError('BACKUP_INVALID', `Backup table ${entry.name} contains an invalid row.`);
    }
    const clean = {};
    for (const [key, value] of Object.entries(raw)) {
      if (!allowed.has(key)) continue; // drop unknown/sensitive fields defensively
      clean[key] = value === undefined ? null : value;
    }
    if (entry.name === 'settings' && clean.settingKey === SETTINGS_TABLE_LOCK_KEY) continue;
    rows.push(clean);
  }
  return rows;
}

export function validateBackupPayload(raw) {
  const payload = parseBackupInput(raw);
  const sanitized = {};
  let totalRows = 0;
  for (const entry of BACKUP_TABLES) {
    const rawRows = payload.tables[entry.name];
    if (rawRows === undefined) {
      sanitized[entry.name] = [];
      continue;
    }
    const rows = sanitizeRestoreRows(entry, rawRows);
    totalRows += rows.length;
    if (totalRows > MAX_BACKUP_ROWS) {
      throw new AppError('BACKUP_INVALID', `Backup exceeds the ${MAX_BACKUP_ROWS}-row safety limit.`);
    }
    sanitized[entry.name] = rows;
  }
  if (payload.checksum !== undefined && payload.checksum !== null && payload.checksum !== '') {
    const expected = checksumForTables(payload.tables);
    if (String(payload.checksum) !== expected) {
      throw new AppError('BACKUP_INVALID', 'Backup checksum verification failed. The file may be corrupted or modified.');
    }
  }
  return { payload, sanitized };
}

export async function restoreTables(sanitized) {
  const restoredCounts = {};
  // Delete children before parents. No foreign keys exist, so ordering is
  // defensive only; ids are restored exactly as supplied.
  const deleteOrder = [...BACKUP_TABLES].reverse();
  for (const entry of deleteOrder) {
    await db.delete(entry.table).run();
  }
  for (const entry of BACKUP_TABLES) {
    const rows = sanitized[entry.name] || [];
    restoredCounts[entry.name] = rows.length;
    for (const row of rows) {
      await db.insert(entry.table).values(row).run();
    }
  }
  // Ensure a valid Bootstrap claim setting doesn't get duplicated in a
  // restored snapshot; if settings were restored without it the platform
  // keeps failing closed because admins are already non-empty.
  return restoredCounts;
}

export async function recordBackupMetadata({ admin, counts, checksum, status = 'created' }) {
  const now = new Date();
  const backupId = `bkp_${now.getTime().toString(36)}_${secureRandomHex(6)}`;
  const rows = await db.insert(backupMetadata).values({
    backupId,
    createdByAdminId: admin ? admin.id : null,
    formatVersion: BACKUP_FORMAT_VERSION,
    tableCounts: counts || {},
    checksum: checksum || null,
    status,
    restoredAt: status === 'restored' ? now : null,
    createdAt: now,
  }).returning().run();
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

export function backupMetadataDto(row) {
  if (!row) return null;
  return {
    id: row.id,
    backupId: row.backupId,
    createdByAdminId: row.createdByAdminId ?? null,
    formatVersion: row.formatVersion,
    tableCounts: row.tableCounts || {},
    checksum: row.checksum || null,
    status: row.status,
    createdAt: toIso(row.createdAt),
    restoredAt: toIso(row.restoredAt),
  };
}

