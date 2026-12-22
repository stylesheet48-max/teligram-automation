// endpoints/getPublications.js — publication history with status filters.

import { db } from 'sdk';
import { and, desc, eq } from 'sdk/db';
import { publications } from '../schema.js';
import { defineEndpoint } from '../lib/endpoint.js';
import { PUBLICATION_STATUSES } from '../lib/constants.js';
import { parseLimit, parseOffset, parseOptionalEnum } from '../lib/validate.js';
import { getContentTitleMap } from '../lib/repository.js';
import { publicationDto } from '../lib/serializers.js';

export default defineEndpoint('getPublications', async (input) => {
  const limit = parseLimit(input.limit);
  const offset = parseOffset(input.offset);
  const status = parseOptionalEnum(input.status, PUBLICATION_STATUSES, 'status');

  const where = status ? eq(publications.publicationStatus, status) : undefined;
  let query = db.select().from(publications);
  if (where) query = query.where(where);
  const rows = await query
    .orderBy(desc(publications.createdAt), desc(publications.id))
    .limit(limit)
    .offset(offset)
    .all();
  const total = await db.$count(publications, where);
  const contentMap = await getContentTitleMap(rows.map((row) => row.contentId));

  const items = rows.map((row) => {
    const dto = publicationDto(row);
    const contentRow = contentMap.get(row.contentId);
    dto.contentTitle = contentRow ? contentRow.title : null;
    dto.contentProcessingStatus = contentRow ? contentRow.processingStatus : null;
    dto.contentCreatedAt = contentRow ? (contentRow.createdAt instanceof Date ? contentRow.createdAt.toISOString() : new Date(contentRow.createdAt).toISOString()) : null;
    return dto;
  });

  return { items, total, limit, offset };
});
