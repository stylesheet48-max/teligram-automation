// DTO serializers: convert database rows (with Date values) into the JSON
// shapes documented in docs/IMPLEMENTATION_CONTRACT.md. Never include secret
// references or credential values here.

import { toIso } from './dates.js';
import { getAdapter, availableAdaptersDto as registryAdaptersDto } from './providers/registry.js';

export function adminDto(row) {
  if (!row) return null;
  return {
    id: row.id,
    telegramId: row.telegramId,
    username: row.username ?? null,
    role: row.role,
    status: row.status,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export function viewerDto(admin) {
  return {
    telegramId: admin.telegramId,
    username: admin.username ?? null,
    role: admin.role,
    isOwner: admin.role === 'owner',
  };
}

export function groupDto(row) {
  if (!row) return null;
  return {
    id: row.id,
    telegramGroupId: row.telegramGroupId,
    groupName: row.groupName ?? null,
    groupType: row.groupType,
    status: row.status,
    lastCheckedAt: toIso(row.lastCheckedAt),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export function contentListItemDto(row, { media = null, publication = null, shortLink = null } = {}) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    contentType: row.contentType,
    originalUrl: row.originalUrl,
    category: row.category ?? 'general',
    processingStatus: row.processingStatus,
    lastError: row.lastError ?? null,
    mediaType: media?.mediaType ?? 'none',
    mediaUrl: media?.mediaUrl ?? null,
    mediaFileId: media?.telegramFileId ?? null,
    publicationStatus: publication?.publicationStatus ?? null,
    shortUrl: shortLink?.shortUrl ?? null,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export function mediaDto(row) {
  if (!row) return null;
  return {
    id: row.id,
    contentId: row.contentId,
    mediaType: row.mediaType,
    mediaUrl: row.mediaUrl ?? null,
    telegramFileId: row.telegramFileId ?? null,
    fileUniqueId: row.fileUniqueId ?? null,
    fileSize: row.fileSize ?? null,
    createdAt: toIso(row.createdAt),
  };
}

export function shortLinkDto(row, providerName = null) {
  if (!row) return null;
  return {
    id: row.id,
    contentId: row.contentId,
    providerId: row.providerId,
    providerName: providerName ?? null,
    originalUrl: row.originalUrl,
    shortUrl: row.shortUrl,
    providerLinkId: row.providerLinkId ?? null,
    status: row.status,
    createdAt: toIso(row.createdAt),
  };
}

export function publicationDto(row, { contentTitle = undefined } = {}) {
  if (!row) return null;
  const dto = {
    id: row.id,
    contentId: row.contentId,
    destinationGroupId: row.destinationGroupId ?? null,
    destinationMessageId: row.destinationMessageId ?? null,
    publicationStatus: row.publicationStatus,
    attempts: row.attempts ?? 0,
    lastError: row.lastError ?? null,
    publishedAt: toIso(row.publishedAt),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
  if (contentTitle !== undefined) dto.contentTitle = contentTitle;
  return dto;
}

export function providerDto(row, { credentialStatus = 'missing', lastRequest = null } = {}) {
  if (!row) return null;
  const adapter = getAdapter(row.adapterName);
  const dto = {
    id: row.id,
    providerName: row.providerName,
    adapterName: row.adapterName,
    adapterKnown: Boolean(adapter),
    adapterStatus: adapter ? adapter.verificationStatus : 'unknown',
    enabled: Boolean(row.enabled),
    approvalStatus: row.approvalStatus,
    selectionPriority: row.selectionPriority ?? 0,
    credentialStatus: credentialStatus || 'missing',
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
  if (lastRequest) {
    dto.lastRequestStatus = lastRequest.requestStatus ?? null;
    dto.lastRequestErrorCode = lastRequest.errorCode ?? null;
    dto.lastRequestAt = toIso(lastRequest.createdAt);
  }
  return dto;
}

export function availableAdaptersDto() {
  return registryAdaptersDto();
}

export function activityLogDto(row, admin = null) {
  return {
    id: row.id,
    action: row.action,
    targetType: row.targetType ?? null,
    targetId: row.targetId ?? null,
    createdAt: toIso(row.createdAt),
    admin: admin ? { telegramId: admin.telegramId, username: admin.username ?? null, role: admin.role } : null,
  };
}

export function errorLogDto(row) {
  return {
    id: row.id,
    module: row.module,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage ?? null,
    contentId: row.contentId ?? null,
    createdAt: toIso(row.createdAt),
  };
}

export function taskRecordDto(row) {
  if (!row) return null;
  return {
    id: row.id,
    contentId: row.contentId ?? null,
    taskType: row.taskType,
    taskStatus: row.taskStatus,
    attempts: row.attempts ?? 0,
    maxAttempts: row.maxAttempts ?? 0,
    nextRunAt: toIso(row.nextRunAt),
    lastError: row.lastError ?? null,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}
