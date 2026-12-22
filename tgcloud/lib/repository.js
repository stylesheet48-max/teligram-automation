// Data-access helpers shared by handlers, tasks and endpoints.
// No foreign keys exist in the database, so relationship integrity is
// maintained here: rows are created in parent-before-child order and
// lookups tolerate missing children.

import { db } from 'sdk';
import { and, desc, eq, inArray } from 'sdk/db';
import {
  admins,
  content,
  groups,
  media,
  providerCredentials,
  providerLogs,
  providerResponses,
  providers,
  publications,
  shortLinks,
  taskRecords,
  errorLogs,
} from '../schema.js';
import { CONTENT_STATUS, PUBLICATION_STATUS, TASK_STATUS } from './constants.js';
import { redact } from './redaction.js';
import { toIso } from './dates.js';
import { contentListItemDto } from './serializers.js';

export function toPositiveInt(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value;
  if (typeof value === 'string' && /^\d{1,12}$/.test(value.trim())) {
    const n = Number(value.trim());
    if (Number.isInteger(n) && n > 0) return n;
  }
  return null;
}

export async function getContentRow(contentId) {
  const id = toPositiveInt(contentId);
  if (!id) return null;
  const row = await db.select().from(content).where(eq(content.id, id)).get();
  return row || null;
}

export async function getMediaRow(contentId) {
  return db.select().from(media).where(eq(media.contentId, contentId)).orderBy(desc(media.id)).get();
}

export async function getPublicationRow(contentId) {
  return db.select().from(publications).where(eq(publications.contentId, contentId)).get();
}

export async function getActiveShortLink(contentId) {
  return db.select().from(shortLinks)
    .where(and(eq(shortLinks.contentId, contentId), eq(shortLinks.status, 'active')))
    .orderBy(desc(shortLinks.id))
    .get();
}

export async function getShortLinksForContent(contentId) {
  return db.select().from(shortLinks).where(eq(shortLinks.contentId, contentId)).orderBy(desc(shortLinks.id)).all();
}

export async function getActiveGroup(groupType) {
  return db.select().from(groups)
    .where(and(eq(groups.groupType, groupType), eq(groups.status, 'active')))
    .orderBy(desc(groups.updatedAt), desc(groups.id))
    .get();
}

export function contentDetailDto(row) {
  if (!row) return null;
  return {
    id: row.id,
    sourceChatId: row.sourceChatId,
    sourceMessageId: row.sourceMessageId,
    senderTelegramId: row.senderTelegramId,
    title: row.title,
    description: row.description,
    originalUrl: row.originalUrl,
    contentType: row.contentType,
    category: row.category ?? 'general',
    processingStatus: row.processingStatus,
    lastError: row.lastError ?? null,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

/** Update a content row's processing status and optionally lastError. */
export async function setContentState(contentId, status, { lastError = undefined } = {}) {
  const set = { processingStatus: status, updatedAt: new Date() };
  if (lastError !== undefined) {
    set.lastError = lastError === null ? null : redact(lastError, 490);
  }
  await db.update(content).set(set).where(eq(content.id, contentId)).run();
}

export async function updateContentFields(contentId, fields) {
  await db.update(content).set(fields).where(eq(content.id, contentId)).run();
}

export async function ensurePublication(contentId) {
  const existing = await getPublicationRow(contentId);
  if (existing) return existing;
  const now = new Date();
  try {
    await db.insert(publications)
      .values({
        contentId,
        destinationGroupId: null,
        destinationMessageId: null,
        publicationStatus: PUBLICATION_STATUS.PENDING,
        attempts: 0,
        lastError: null,
        publishedAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: publications.contentId })
      .run();
  } catch {
    // A concurrent insert may have won the unique content_id slot.
  }
  return getPublicationRow(contentId);
}

export async function getErrorLogsForContent(contentId, limit = 10) {
  return db.select().from(errorLogs).where(eq(errorLogs.contentId, contentId)).orderBy(desc(errorLogs.id)).limit(limit).all();
}

export async function getTaskRecordsForContent(contentId, limit = 20) {
  return db.select().from(taskRecords).where(eq(taskRecords.contentId, contentId)).orderBy(desc(taskRecords.id)).limit(limit).all();
}

export async function countActiveTasksForContent(contentId, taskTypes = null) {
  const statuses = [TASK_STATUS.QUEUED, TASK_STATUS.SCHEDULED, TASK_STATUS.RUNNING];
  const conditions = [
    eq(taskRecords.contentId, contentId),
    inArray(taskRecords.taskStatus, statuses),
  ];
  if (Array.isArray(taskTypes) && taskTypes.length > 0) {
    conditions.push(inArray(taskRecords.taskType, taskTypes));
  }
  return db.$count(taskRecords, and(...conditions));
}

export async function getLatestTaskRecordForContent(contentId, taskTypes = null) {
  const conditions = [eq(taskRecords.contentId, contentId)];
  if (Array.isArray(taskTypes) && taskTypes.length > 0) {
    conditions.push(inArray(taskRecords.taskType, taskTypes));
  }
  return db.select().from(taskRecords).where(and(...conditions)).orderBy(desc(taskRecords.id)).get();
}

export async function presentContentList(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const mediaRows = await db.select().from(media).where(inArray(media.contentId, ids)).all();
  const pubRows = await db.select().from(publications).where(inArray(publications.contentId, ids)).all();
  const linkRows = await db.select().from(shortLinks)
    .where(and(inArray(shortLinks.contentId, ids), eq(shortLinks.status, 'active')))
    .orderBy(desc(shortLinks.id))
    .all();
  const mediaMap = new Map();
  for (const row of mediaRows) if (!mediaMap.has(row.contentId)) mediaMap.set(row.contentId, row);
  const pubMap = new Map(pubRows.map((row) => [row.contentId, row]));
  const linkMap = new Map();
  for (const row of linkRows) if (!linkMap.has(row.contentId)) linkMap.set(row.contentId, row);
  return rows.map((row) => contentListItemDto(row, {
    media: mediaMap.get(row.id) || null,
    publication: pubMap.get(row.id) || null,
    shortLink: linkMap.get(row.id) || null,
  }));
}

export async function getProviderNameMap(providerIds) {
  const ids = Array.from(new Set((providerIds || []).filter((id) => Number.isInteger(id) && id > 0)));
  const map = new Map();
  if (ids.length === 0) return map;
  const rows = await db.select().from(providers).where(inArray(providers.id, ids)).all();
  for (const row of rows) map.set(row.id, row.providerName);
  return map;
}

export async function getContentTitleMap(contentIds) {
  const ids = Array.from(new Set((contentIds || []).filter((id) => Number.isInteger(id) && id > 0)));
  const map = new Map();
  if (ids.length === 0) return map;
  const rows = await db.select().from(content).where(inArray(content.id, ids)).all();
  for (const row of rows) map.set(row.id, row);
  return map;
}

export async function getAdminMap(adminIds) {
  const ids = Array.from(new Set((adminIds || []).filter((id) => Number.isInteger(id) && id > 0)));
  const map = new Map();
  if (ids.length === 0) return map;
  const rows = await db.select().from(admins).where(inArray(admins.id, ids)).all();
  for (const row of rows) map.set(row.id, row);
  return map;
}

// ---------- Providers ----------

export async function ensureProviderCredentialRow(providerId) {
  const existing = await db.select().from(providerCredentials).where(eq(providerCredentials.providerId, providerId)).get();
  if (existing) return existing;
  try {
    await db.insert(providerCredentials)
      .values({
        providerId,
        secretReference: null,
        credentialStatus: 'missing',
        updatedAt: new Date(),
      })
      .onConflictDoNothing({ target: providerCredentials.providerId })
      .run();
  } catch {
    // ignore race
  }
  return db.select().from(providerCredentials).where(eq(providerCredentials.providerId, providerId)).get();
}

const DEFAULT_PROVIDERS = Object.freeze([
  { providerName: 'gplinks', adapterName: 'gplinks', selectionPriority: 10 },
  { providerName: 'shrinkme', adapterName: 'shrinkme', selectionPriority: 20 },
]);

/**
 * Lazily create the two documented candidate providers, disabled and pending.
 * Safe to call from any request path; idempotent via the unique provider_name.
 */
export async function ensureDefaultProviders() {
  for (const def of DEFAULT_PROVIDERS) {
    const now = new Date();
    try {
      await db.insert(providers)
        .values({
          providerName: def.providerName,
          adapterName: def.adapterName,
          enabled: false,
          approvalStatus: 'pending',
          selectionPriority: def.selectionPriority,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: providers.providerName })
        .run();
    } catch {
      // ignore race or missing table before migration
    }
  }
  const rows = await db.select().from(providers).all();
  for (const row of rows) {
    await ensureProviderCredentialRow(row.id);
  }
  return rows;
}

export async function getProviderById(providerId) {
  const id = toPositiveInt(providerId);
  if (!id) return null;
  return db.select().from(providers).where(eq(providers.id, id)).get();
}

export async function getLatestProviderLog(providerId) {
  return db.select().from(providerLogs).where(eq(providerLogs.providerId, providerId)).orderBy(desc(providerLogs.id)).get();
}

export async function insertProviderLog({ providerId = null, contentId = null, requestStatus, errorCode = null, httpStatus = null, operation = 'shorten', metadata = null }) {
  const createdAt = new Date();
  const safeErrorCode = errorCode === null || errorCode === undefined ? null : String(errorCode).slice(0, 64);
  await db.insert(providerLogs)
    .values({
      providerId,
      contentId,
      requestStatus,
      errorCode: safeErrorCode,
      createdAt,
    })
    .run();
  try {
    await db.insert(providerResponses)
      .values({
        providerId,
        contentId,
        operation: String(operation || 'shorten').slice(0, 40),
        requestStatus,
        httpStatus: Number.isInteger(httpStatus) ? httpStatus : null,
        errorCode: safeErrorCode,
        metadata: metadata && typeof metadata === 'object' ? metadata : null,
        createdAt,
      })
      .run();
  } catch {
    // Response metadata is supplementary; never fail the caller for it.
  }
}
