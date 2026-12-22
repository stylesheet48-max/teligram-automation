// endpoints/restoreBackup.js — Owner-only manual restore from a previously
// exported backup. Requires explicit confirmation, validates checksum and
// schema allowlists, strips unknown fields and never restores secrets
// (provider credentials, PIN/session hashes are excluded by design).

import { defineEndpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import {
  recordBackupMetadata,
  restoreTables,
  validateBackupPayload,
  backupMetadataDto,
} from '../lib/backup.js';
import { logActivity } from '../lib/logger.js';
import { toIso } from '../lib/dates.js';

export default defineEndpoint('restoreBackup', { ownerOnly: true, rateBucket: 'backup', rateMax: 5 }, async (input, { admin }) => {
  if (input.confirm !== true && input.confirm !== 'true') {
    throw new AppError('INVALID_INPUT', 'Restore requires explicit confirmation. Pass confirm: true after reviewing the backup.');
  }
  const raw = input.backup !== undefined ? input.backup : input.payload;
  if (raw === undefined || raw === null || raw === '') {
    throw new AppError('BACKUP_INVALID', 'A backup payload is required.');
  }
  const { payload, sanitized } = validateBackupPayload(raw);
  const restoredCounts = await restoreTables(sanitized);
  const meta = await recordBackupMetadata({
    admin,
    counts: restoredCounts,
    checksum: payload.checksum || null,
    status: 'restored',
  });
  await logActivity({ adminId: admin.id, action: 'backup.restore', targetType: 'backup', targetId: meta ? meta.backupId : 'unknown' });
  return {
    restored: true,
    counts: restoredCounts,
    metadata: backupMetadataDto(meta),
    note: 'Provider API tokens, App PIN and sessions are intentionally not part of backups. Re-enter provider credentials and confirm your App PIN/session after restoring.',
    restoredAt: toIso(new Date()),
  };
});
