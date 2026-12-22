// endpoints/getLogs.js — paginated redacted activity and error logs.

import { db } from 'sdk';
import { and, desc, eq } from 'sdk/db';
import { activityLogs, errorLogs } from '../schema.js';
import { defineEndpoint } from '../lib/endpoint.js';
import { invalid, parseLimit, parseOffset, parseOptionalEnum, parseOptionalString } from '../lib/validate.js';
import { getAdminMap, toPositiveInt } from '../lib/repository.js';
import { activityLogDto, errorLogDto } from '../lib/serializers.js';

const KINDS = ['activity', 'error'];

export default defineEndpoint('getLogs', async (input) => {
  const limit = parseLimit(input.limit);
  const offset = parseOffset(input.offset);
  const kind = parseOptionalEnum(input.kind, KINDS, 'kind') || 'activity';

  if (kind === 'activity') {
    const action = parseOptionalString(input.action, 'action', { max: 100 });
    const where = action ? eq(activityLogs.action, action) : undefined;
    let query = db.select().from(activityLogs);
    if (where) query = query.where(where);
    const rows = await query
      .orderBy(desc(activityLogs.createdAt), desc(activityLogs.id))
      .limit(limit)
      .offset(offset)
      .all();
    const total = await db.$count(activityLogs, where);
    const adminMap = await getAdminMap(rows.map((row) => row.adminId));
    return {
      kind,
      items: rows.map((row) => activityLogDto(row, adminMap.get(row.adminId) || null)),
      total,
      limit,
      offset,
    };
  }

  const moduleFilter = parseOptionalString(input.module, 'module', { max: 100 });
  const errorCode = parseOptionalString(input.errorCode, 'errorCode', { max: 64 });
  let contentId = null;
  if (input.contentId !== undefined && input.contentId !== null && input.contentId !== '') {
    contentId = toPositiveInt(input.contentId);
    if (!contentId) throw invalid('contentId must be a positive integer.');
  }
  const conditions = [];
  if (moduleFilter) conditions.push(eq(errorLogs.module, moduleFilter));
  if (errorCode) conditions.push(eq(errorLogs.errorCode, errorCode));
  if (contentId) conditions.push(eq(errorLogs.contentId, contentId));
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  let query = db.select().from(errorLogs);
  if (where) query = query.where(where);
  const rows = await query
    .orderBy(desc(errorLogs.createdAt), desc(errorLogs.id))
    .limit(limit)
    .offset(offset)
    .all();
  const total = await db.$count(errorLogs, where);
  return { kind, items: rows.map(errorLogDto), total, limit, offset };
});
