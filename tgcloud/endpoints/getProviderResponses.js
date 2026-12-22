// endpoints/getProviderResponses.js — recent provider response metadata
// (status/code only; never tokens, raw bodies or request URLs).

import { db } from 'sdk';
import { desc, eq } from 'sdk/db';
import { providerResponses } from '../schema.js';
import { defineEndpoint } from '../lib/endpoint.js';
import { parseLimit, parseOffset } from '../lib/validate.js';
import { getProviderNameMap, toPositiveInt } from '../lib/repository.js';
import { AppError } from '../lib/errors.js';
import { toIso } from '../lib/dates.js';

export default defineEndpoint('getProviderResponses', async (input) => {
  const limit = parseLimit(input.limit, 25, 100);
  const offset = parseOffset(input.offset);
  let providerId = null;
  if (input.providerId !== undefined && input.providerId !== null && input.providerId !== '') {
    providerId = toPositiveInt(input.providerId);
    if (!providerId) throw new AppError('INVALID_INPUT', 'providerId must be a positive integer.');
  }
  const where = providerId ? eq(providerResponses.providerId, providerId) : undefined;
  let query = db.select().from(providerResponses);
  if (where) query = query.where(where);
  const rows = await query.orderBy(desc(providerResponses.createdAt), desc(providerResponses.id)).limit(limit).offset(offset).all();
  const total = await db.$count(providerResponses, where);
  const names = await getProviderNameMap(rows.map((row) => row.providerId));
  return {
    items: rows.map((row) => ({
      id: row.id,
      providerId: row.providerId,
      providerName: row.providerId ? (names.get(row.providerId) || null) : null,
      contentId: row.contentId ?? null,
      operation: row.operation,
      requestStatus: row.requestStatus,
      httpStatus: row.httpStatus ?? null,
      errorCode: row.errorCode ?? null,
      createdAt: toIso(row.createdAt),
    })),
    total,
    limit,
    offset,
  };
});
