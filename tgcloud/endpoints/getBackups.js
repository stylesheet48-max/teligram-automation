// endpoints/getBackups.js — recent backup/restore metadata (no payloads).

import { db } from 'sdk';
import { desc } from 'sdk/db';
import { backupMetadata } from '../schema.js';
import { defineEndpoint } from '../lib/endpoint.js';
import { backupMetadataDto } from '../lib/backup.js';
import { parseLimit } from '../lib/validate.js';

export default defineEndpoint('getBackups', async (input) => {
  const limit = parseLimit(input.limit, 20, 100);
  const rows = await db.select().from(backupMetadata)
    .orderBy(desc(backupMetadata.createdAt), desc(backupMetadata.id))
    .limit(limit)
    .all();
  return { items: rows.map(backupMetadataDto), generatedAt: new Date().toISOString() };
});
