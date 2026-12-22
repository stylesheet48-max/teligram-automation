// Shared test helpers: seed the in-memory database, build verified Mini App
// contexts and invoke endpoints/tasks the same way the platform would.

import { db, mockState, resetMockSdk, BotApiError } from 'sdk';
import { onApi, failNextEnqueues, onFetch } from './mocks/state.js';
import { eq } from 'sdk/db';
import {
  admins,
  content,
  errorLogs,
  groups,
  media,
  providerCredentials,
  providerEarnings,
  providerLogs,
  providerRules,
  providers,
  publications,
  settings,
  shortLinks,
  taskRecords,
} from '../tgcloud/schema.js';
import publishContent from '../tgcloud/tasks/publishContent.js';
import retryPublication from '../tgcloud/tasks/retryPublication.js';
import processContent from '../tgcloud/tasks/processContent.js';
import generateShortLink from '../tgcloud/tasks/generateShortLink.js';
import recoverPending from '../tgcloud/tasks/recoverPending.js';

export { mockState, onApi, failNextEnqueues, onFetch, BotApiError };

export const TASKS = { publishContent, retryPublication, processContent, generateShortLink, recoverPending };

let messageCounter = 0;

export function resetAll() {
  resetMockSdk();
  messageCounter = 0;
}

export function ctxFor(telegramId, user = {}) {
  return {
    initData: { user: { id: Number(telegramId), username: `user_${telegramId}`, first_name: 'Test', ...user } },
    update: {},
  };
}

export async function invoke(endpoint, input = {}, ctx = undefined) {
  try {
    const res = await endpoint(input, ctx);
    return { ok: true, data: res && res.data, raw: res };
  } catch (err) {
    if (err && (err.name === 'EndpointError' || typeof err.parameters === 'object')) {
      return {
        ok: false,
        code: err.parameters && err.parameters.code ? err.parameters.code : null,
        message: err.description || err.message,
        error: err,
      };
    }
    throw err;
  }
}

export async function seedAdmin({
  telegramId = '1001',
  username = null,
  role = 'owner',
  status = 'active',
} = {}) {
  const now = new Date();
  const rows = await db.insert(admins).values({
    telegramId: String(telegramId),
    username,
    role,
    status,
    createdAt: now,
    updatedAt: now,
  }).returning().run();
  return rows[0];
}

export async function seedGroup({
  telegramGroupId = '-1001000000001',
  groupType = 'source',
  groupName = null,
  status = 'active',
} = {}) {
  const now = new Date();
  const rows = await db.insert(groups).values({
    telegramGroupId: String(telegramGroupId),
    groupName,
    groupType,
    status,
    lastCheckedAt: null,
    createdAt: now,
    updatedAt: now,
  }).returning().run();
  return rows[0];
}

export async function seedContent(overrides = {}) {
  messageCounter += 1;
  const sourceChatId = overrides.sourceChatId ?? '-1001000000001';
  const sourceMessageId = overrides.sourceMessageId ?? `m${messageCounter}`;
  const now = new Date();
  const row = {
    sourceChatId,
    sourceMessageId,
    senderTelegramId: '1001',
    title: 'Sample title',
    description: 'Sample description for the link.',
    originalUrl: 'https://example.com/article',
    contentType: 'website',
    processingStatus: 'received',
    idempotencyKey: `${sourceChatId}:${sourceMessageId}`,
    lastError: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
  const rows = await db.insert(content).values(row).returning().run();
  return rows[0];
}

export async function seedPublication(contentId, overrides = {}) {
  const now = new Date();
  const rows = await db.insert(publications).values({
    contentId,
    destinationGroupId: null,
    destinationMessageId: null,
    publicationStatus: 'pending',
    attempts: 0,
    lastError: null,
    publishedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }).returning().run();
  return rows[0];
}

export async function seedShortLink(contentId, overrides = {}) {
  const now = new Date();
  const rows = await db.insert(shortLinks).values({
    contentId,
    providerId: 1,
    originalUrl: 'https://example.com/article',
    shortUrl: `https://short.example/${contentId}abc`,
    providerLinkId: null,
    status: 'active',
    createdAt: now,
    ...overrides,
  }).returning().run();
  return rows[0];
}

export async function seedMedia(contentId, overrides = {}) {
  const now = new Date();
  const rows = await db.insert(media).values({
    contentId,
    telegramFileId: 'photo_file_id_1',
    fileUniqueId: 'uniq_1',
    mediaType: 'photo',
    fileSize: 1234,
    createdAt: now,
    ...overrides,
  }).returning().run();
  return rows[0];
}

export async function seedProvider(overrides = {}) {
  const now = new Date();
  const rows = await db.insert(providers).values({
    providerName: 'gplinks',
    adapterName: 'gplinks',
    enabled: false,
    approvalStatus: 'pending',
    selectionPriority: 10,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }).returning().run();
  return rows[0];
}

export async function seedTaskRecord({
  contentId = null,
  taskType = 'processContent',
  taskStatus = 'queued',
  attempts = 0,
  maxAttempts = 4,
  nextRunAt = null,
  lastError = null,
  createdAt = new Date(),
  updatedAt = new Date(),
} = {}) {
  const rows = await db.insert(taskRecords).values({
    contentId,
    taskType,
    taskStatus,
    attempts,
    maxAttempts,
    nextRunAt,
    lastError,
    createdAt,
    updatedAt,
  }).returning().run();
  return rows[0];
}

export async function seedSetting(key, value) {
  const now = new Date();
  await db.insert(settings).values({
    settingKey: key,
    settingValue: JSON.stringify(value),
    updatedAt: now,
  }).run();
}

export async function getContent(id) {
  return db.select().from(content).where(eq(content.id, id)).get();
}

export async function getPublication(contentId) {
  return db.select().from(publications).where(eq(publications.contentId, contentId)).get();
}

export async function getTaskRecord(id) {
  return db.select().from(taskRecords).where(eq(taskRecords.id, id)).get();
}

export async function listErrorLogs() {
  return db.select().from(errorLogs).all();
}

export function enqueuedFor(name) {
  return mockState.enqueued.filter((item) => item.name === name);
}

export function lastEnqueued() {
  return mockState.enqueued[mockState.enqueued.length - 1] || null;
}

/** Simulate the platform running an enqueued task by its queue payload. */
export async function runEnqueued(item) {
  if (!item) throw new Error('No enqueued task to run');
  const fn = TASKS[item.name];
  if (!fn) throw new Error(`Unknown task ${item.name}`);
  await fn(item.input, { task: { name: item.name } });
}

export { db, providers, providerCredentials, providerEarnings, providerLogs, providerRules, publications, shortLinks, taskRecords };
