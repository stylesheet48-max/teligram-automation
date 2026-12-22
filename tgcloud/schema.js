// tgcloud/schema.js — LinkFlow Bot database schema.
// Tables are named exports. No foreign keys: the runtime disables FK enforcement,
// so relationships are validated in application code (see tgcloud/lib/).

import { table, integer, text, real, boolean, json, index, uniqueIndex, sql } from 'sdk/db';

function createdAt() {
  return integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`);
}

function updatedAt() {
  return integer('updated_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`);
}

export const admins = table('admins', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  telegramId: text('telegram_id').notNull().unique(),
  username: text('username'),
  role: text('role').notNull().default('admin'),
  status: text('status').notNull().default('active'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const groups = table('groups', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  telegramGroupId: text('telegram_group_id').notNull().unique(),
  groupName: text('group_name'),
  groupType: text('group_type').notNull(),
  status: text('status').notNull().default('active'),
  lastCheckedAt: integer('last_checked_at', { mode: 'timestamp' }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  typeStatusIdx: index('idx_groups_type_status').on(t.groupType, t.status),
}));

export const content = table('content', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sourceChatId: text('source_chat_id').notNull(),
  sourceMessageId: text('source_message_id').notNull(),
  senderTelegramId: text('sender_telegram_id').notNull(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  originalUrl: text('original_url').notNull(),
  contentType: text('content_type').notNull(),
  category: text('category').notNull().default('links'),
  processingStatus: text('processing_status').notNull().default('received'),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  lastError: text('last_error'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  sourceMessageUq: uniqueIndex('uq_content_source_message').on(t.sourceChatId, t.sourceMessageId),
  statusIdx: index('idx_content_processing_status').on(t.processingStatus),
  categoryIdx: index('idx_content_category').on(t.category),
  createdIdx: index('idx_content_created_at').on(t.createdAt),
}));

export const media = table('media', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  contentId: integer('content_id').notNull(),
  telegramFileId: text('telegram_file_id'),
  fileUniqueId: text('file_unique_id'),
  mediaType: text('media_type').notNull().default('none'),
  mediaUrl: text('media_url'),
  fileSize: integer('file_size'),
  createdAt: createdAt(),
}, (t) => ({
  contentIdx: index('idx_media_content_id').on(t.contentId),
}));

export const providers = table('providers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  providerName: text('provider_name').notNull().unique(),
  adapterName: text('adapter_name').notNull(),
  enabled: boolean('enabled').notNull().default(false),
  approvalStatus: text('approval_status').notNull().default('pending'),
  selectionPriority: integer('selection_priority').notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const providerCredentials = table('provider_credentials', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  providerId: integer('provider_id').notNull(),
  secretReference: text('secret_reference'),
  credentialStatus: text('credential_status').notNull().default('missing'),
  updatedAt: updatedAt(),
}, (t) => ({
  providerUq: uniqueIndex('uq_provider_credentials_provider').on(t.providerId),
}));

export const providerRules = table('provider_rules', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  selectionMode: text('selection_mode').notNull().default('manual'),
  defaultProviderId: integer('default_provider_id'),
  updatedAt: updatedAt(),
});

export const shortLinks = table('short_links', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  contentId: integer('content_id').notNull(),
  providerId: integer('provider_id').notNull(),
  originalUrl: text('original_url').notNull(),
  shortUrl: text('short_url').notNull(),
  providerLinkId: text('provider_link_id'),
  status: text('status').notNull().default('active'),
  createdAt: createdAt(),
}, (t) => ({
  contentIdx: index('idx_short_links_content_id').on(t.contentId),
  statusIdx: index('idx_short_links_status').on(t.status),
}));

export const providerLogs = table('provider_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  providerId: integer('provider_id'),
  contentId: integer('content_id'),
  requestStatus: text('request_status').notNull(),
  errorCode: text('error_code'),
  createdAt: createdAt(),
}, (t) => ({
  contentIdx: index('idx_provider_logs_content_id').on(t.contentId),
}));

export const publications = table('publications', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  contentId: integer('content_id').notNull().unique(),
  destinationGroupId: text('destination_group_id'),
  destinationMessageId: text('destination_message_id'),
  publicationStatus: text('publication_status').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
  publishedAt: integer('published_at', { mode: 'timestamp' }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  statusIdx: index('idx_publications_publication_status').on(t.publicationStatus),
  createdIdx: index('idx_publications_created_at').on(t.createdAt),
  updatedIdx: index('idx_publications_updated_at').on(t.updatedAt),
}));

export const taskRecords = table('task_records', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  contentId: integer('content_id'),
  taskType: text('task_type').notNull(),
  taskStatus: text('task_status').notNull().default('queued'),
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(4),
  nextRunAt: integer('next_run_at', { mode: 'timestamp' }),
  lastError: text('last_error'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  statusIdx: index('idx_task_records_task_status').on(t.taskStatus),
  nextRunIdx: index('idx_task_records_next_run_at').on(t.nextRunAt),
  contentIdx: index('idx_task_records_content_id').on(t.contentId),
}));

export const providerEarnings = table('provider_earnings', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  providerId: integer('provider_id').notNull(),
  reportDate: text('report_date').notNull(),
  reportedClicks: integer('reported_clicks'),
  validVisits: integer('valid_visits'),
  reportedEarnings: real('reported_earnings'),
  currency: text('currency'),
  syncedAt: integer('synced_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  providerDateUq: uniqueIndex('uq_provider_earnings_provider_date').on(t.providerId, t.reportDate),
}));

export const activityLogs = table('activity_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  adminId: integer('admin_id'),
  action: text('action').notNull(),
  targetType: text('target_type'),
  targetId: text('target_id'),
  createdAt: createdAt(),
}, (t) => ({
  createdIdx: index('idx_activity_logs_created_at').on(t.createdAt),
}));

export const errorLogs = table('error_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  module: text('module').notNull(),
  errorCode: text('error_code').notNull(),
  errorMessage: text('error_message'),
  contentId: integer('content_id'),
  createdAt: createdAt(),
}, (t) => ({
  createdIdx: index('idx_error_logs_created_at').on(t.createdAt),
  moduleIdx: index('idx_error_logs_module').on(t.module),
}));

export const settings = table('settings', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  settingKey: text('setting_key').notNull().unique(),
  settingValue: text('setting_value'),
  updatedAt: updatedAt(),
});

// ---------------------------------------------------------------------------
// Master implementation additions: owner configuration, sessions, dashboard
// notifications, provider response metadata, clicks, backups and migrations.
// No foreign keys are declared (the runtime disables FK enforcement), so
// integrity is validated in application code.

export const ownerConfig = table('owner_config', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  configKey: text('config_key').notNull().unique(),
  configValue: text('config_value'),
  updatedAt: updatedAt(),
});

export const sessions = table('sessions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  adminId: integer('admin_id').notNull(),
  telegramId: text('telegram_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  createdAt: createdAt(),
  lastSeenAt: integer('last_seen_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
  revokedAt: integer('revoked_at', { mode: 'timestamp' }),
}, (t) => ({
  tokenUq: uniqueIndex('uq_sessions_token_hash').on(t.tokenHash),
  telegramIdx: index('idx_sessions_telegram_id').on(t.telegramId),
  expiresIdx: index('idx_sessions_expires_at').on(t.expiresAt),
}));

export const notifications = table('notifications', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  audience: text('audience').notNull().default('owner'),
  notificationType: text('notification_type').notNull().default('system'),
  title: text('title').notNull(),
  body: text('body').notNull(),
  contentId: integer('content_id'),
  severity: text('severity').notNull().default('info'),
  readAt: integer('read_at', { mode: 'timestamp' }),
  createdAt: createdAt(),
}, (t) => ({
  createdIdx: index('idx_notifications_created_at').on(t.createdAt),
  readIdx: index('idx_notifications_read_at').on(t.readAt),
  contentIdx: index('idx_notifications_content_id').on(t.contentId),
}));

export const providerResponses = table('provider_responses', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  providerId: integer('provider_id'),
  contentId: integer('content_id'),
  operation: text('operation').notNull().default('shorten'),
  requestStatus: text('request_status').notNull(),
  httpStatus: integer('http_status'),
  errorCode: text('error_code'),
  metadata: json('metadata'),
  createdAt: createdAt(),
}, (t) => ({
  providerIdx: index('idx_provider_responses_provider_id').on(t.providerId),
  contentIdx: index('idx_provider_responses_content_id').on(t.contentId),
  createdIdx: index('idx_provider_responses_created_at').on(t.createdAt),
}));

export const clicks = table('clicks', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  providerId: integer('provider_id').notNull(),
  contentId: integer('content_id'),
  shortLinkId: integer('short_link_id'),
  clickDate: text('click_date').notNull(),
  reportedClicks: integer('reported_clicks'),
  validClicks: integer('valid_clicks'),
  source: text('source').notNull().default('provider_report'),
  syncedAt: integer('synced_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  providerDateUq: uniqueIndex('uq_clicks_provider_date').on(t.providerId, t.clickDate, t.shortLinkId),
  contentIdx: index('idx_clicks_content_id').on(t.contentId),
  dateIdx: index('idx_clicks_click_date').on(t.clickDate),
}));

export const backupMetadata = table('backup_metadata', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  backupId: text('backup_id').notNull().unique(),
  createdByAdminId: integer('created_by_admin_id'),
  formatVersion: integer('format_version').notNull().default(1),
  tableCounts: json('table_counts'),
  checksum: text('checksum'),
  status: text('status').notNull().default('created'),
  restoredAt: integer('restored_at', { mode: 'timestamp' }),
  createdAt: createdAt(),
}, (t) => ({
  createdIdx: index('idx_backup_metadata_created_at').on(t.createdAt),
}));

export const migrations = table('migrations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  migrationName: text('migration_name').notNull().unique(),
  checksum: text('checksum'),
  appliedAt: integer('applied_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  appliedBy: text('applied_by'),
});

export const categories = table('categories', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  isCustom: boolean('is_custom').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  slugIdx: uniqueIndex('uq_categories_slug').on(t.slug),
}));
