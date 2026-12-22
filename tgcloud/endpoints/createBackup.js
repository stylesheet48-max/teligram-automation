// endpoints/createBackup.js — Owner-only manual export of business data
// without secrets. Returns the backup payload for local download and records
// metadata (checksum, counts) without any credential material.

import { defineEndpoint } from '../lib/endpoint.js';
import { buildBackup, recordBackupMetadata, backupMetadataDto } from '../lib/backup.js';
import { logActivity } from '../lib/logger.js';
import { toIso } from '../lib/dates.js';

export default defineEndpoint('createBackup', { ownerOnly: true, rateBucket: 'backup', rateMax: 10 }, async (input, { admin }) => {
  const backup = await buildBackup();
  const meta = await recordBackupMetadata({
    admin,
    counts: backup.counts,
    checksum: backup.checksum,
    status: 'created',
  });
  await logActivity({ adminId: admin.id, action: 'backup.create', targetType: 'backup', targetId: meta ? meta.backupId : 'unknown' });
  return {
    backup,
    metadata: backupMetadataDto(meta),
    filename: `linkflow-backup-${new Date().toISOString().slice(0, 10)}.json`,
    generatedAt: toIso(new Date()),
  };
});
