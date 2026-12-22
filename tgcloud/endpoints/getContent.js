// endpoints/getContent.js — paginated, filterable content list.

import { db } from 'sdk';
import { and, desc, eq, like, or } from 'sdk/db';
import { content } from '../schema.js';
import { defineEndpoint } from '../lib/endpoint.js';
import { CONTENT_CATEGORIES, CONTENT_STATUSES, CONTENT_TYPES } from '../lib/constants.js';
import { parseLimit, parseOffset, parseOptionalEnum } from '../lib/validate.js';
import { presentContentList } from '../lib/repository.js';

export default defineEndpoint('getContent', async (input) => {
  const limit = parseLimit(input.limit);
  const offset = parseOffset(input.offset);
  const status = parseOptionalEnum(input.status, CONTENT_STATUSES, 'status');
  const contentType = parseOptionalEnum(input.contentType, CONTENT_TYPES, 'contentType');
  const category = parseOptionalEnum(input.category, CONTENT_CATEGORIES, 'category');
  const search = typeof input.search === 'string' ? input.search.trim().slice(0, 100) : '';

  const conditions = [];
  if (status) conditions.push(eq(content.processingStatus, status));
  if (contentType) conditions.push(eq(content.contentType, contentType));
  if (category) conditions.push(eq(content.category, category));
  if (search) {
    const pattern = `%${search}%`;
    conditions.push(or(
      like(content.title, pattern),
      like(content.description, pattern),
      like(content.originalUrl, pattern),
      like(content.category, pattern),
    ));
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  let query = db.select().from(content);
  if (where) query = query.where(where);
  const rows = await query
    .orderBy(desc(content.createdAt), desc(content.id))
    .limit(limit)
    .offset(offset)
    .all();
  const total = await db.$count(content, where);
  const items = await presentContentList(rows);

  return { items, total, limit, offset };
});
