// endpoints/getLinks.js — paginated short-link list with filters.

import { db } from 'sdk';
import { and, desc, eq, like, or } from 'sdk/db';
import { shortLinks } from '../schema.js';
import { defineEndpoint } from '../lib/endpoint.js';
import { parseLimit, parseOffset, parseOptionalString } from '../lib/validate.js';
import { getContentTitleMap, getProviderNameMap, toPositiveInt } from '../lib/repository.js';
import { shortLinkDto } from '../lib/serializers.js';
import { AppError } from '../lib/errors.js';

const LINK_STATUSES = ['active', 'inactive'];

export default defineEndpoint('getLinks', async (input) => {
  const limit = parseLimit(input.limit);
  const offset = parseOffset(input.offset);
  const statusRaw = parseOptionalString(input.status, 'status', { max: 20 });
  if (statusRaw && !LINK_STATUSES.includes(statusRaw)) {
    throw new AppError('INVALID_INPUT', `status must be one of: ${LINK_STATUSES.join(', ')}.`);
  }
  let providerId = null;
  if (input.providerId !== undefined && input.providerId !== null && input.providerId !== '') {
    providerId = toPositiveInt(input.providerId);
    if (!providerId) throw new AppError('INVALID_INPUT', 'providerId must be a positive integer.');
  }
  const search = typeof input.search === 'string' ? input.search.trim().slice(0, 100) : '';

  const conditions = [];
  if (statusRaw) conditions.push(eq(shortLinks.status, statusRaw));
  if (providerId) conditions.push(eq(shortLinks.providerId, providerId));
  if (search) {
    const pattern = `%${search}%`;
    conditions.push(or(like(shortLinks.shortUrl, pattern), like(shortLinks.originalUrl, pattern)));
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  let query = db.select().from(shortLinks);
  if (where) query = query.where(where);
  const rows = await query
    .orderBy(desc(shortLinks.createdAt), desc(shortLinks.id))
    .limit(limit)
    .offset(offset)
    .all();
  const total = await db.$count(shortLinks, where);
  const providerNames = await getProviderNameMap(rows.map((row) => row.providerId));
  const contentMap = await getContentTitleMap(rows.map((row) => row.contentId));

  const items = rows.map((row) => {
    const dto = shortLinkDto(row, providerNames.get(row.providerId) || null);
    const contentRow = contentMap.get(row.contentId);
    dto.contentTitle = contentRow ? contentRow.title : null;
    dto.contentProcessingStatus = contentRow ? contentRow.processingStatus : null;
    return dto;
  });

  return { items, total, limit, offset };
});
