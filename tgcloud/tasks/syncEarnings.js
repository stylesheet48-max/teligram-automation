// tasks/syncEarnings.js — syncs provider-reported earnings ONLY when an
// approved, enabled provider has a verified adapter that officially supports
// reporting and verified credentials. No built-in provider supports reporting
// (neither GPLinks nor ShrinkMe documents a reporting API), so this task
// currently syncs nothing and never fabricates or estimates clicks, visits,
// or earnings.
//
// The schedule entry for this task is declared with "enabled": false.

import { db } from 'sdk';
import { and, eq } from 'sdk/db';
import { providerCredentials, providerEarnings, providers } from '../schema.js';
import { getAdapter } from '../lib/providers/registry.js';
import { logError, logInfo } from '../lib/logger.js';
import { redactError } from '../lib/redaction.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export default async function syncEarnings() {
  const summary = { providersChecked: 0, providersSynced: 0, rowsWritten: 0 };
  try {
    const rows = await db.select().from(providers).all();
    const reportDueAt = new Date();
    const from = new Date(reportDueAt.getTime() - 7 * 86400 * 1000).toISOString().slice(0, 10);
    const to = reportDueAt.toISOString().slice(0, 10);

    for (const provider of rows) {
      summary.providersChecked += 1;
      if (!provider.enabled || provider.approvalStatus !== 'approved') continue;
      const adapter = getAdapter(provider.adapterName);
      if (!adapter || !adapter.verified || !adapter.supportsReporting) continue;
      const credential = await db.select().from(providerCredentials)
        .where(eq(providerCredentials.providerId, provider.id)).get();
      if (!credential || credential.credentialStatus !== 'verified' || !credential.secretReference) continue;

      try {
        const report = await adapter.getReport({ from, to });
        const reportRows = report && Array.isArray(report.rows) ? report.rows.slice(0, 100) : [];
        for (const row of reportRows) {
          if (!row || typeof row.date !== 'string' || !DATE_RE.test(row.date)) continue;
          const values = {
            providerId: provider.id,
            reportDate: row.date,
            reportedClicks: Number.isFinite(Number(row.clicks)) ? Math.trunc(Number(row.clicks)) : null,
            validVisits: Number.isFinite(Number(row.validVisits)) ? Math.trunc(Number(row.validVisits)) : null,
            reportedEarnings: Number.isFinite(Number(row.earnings)) ? Number(row.earnings) : null,
            currency: typeof row.currency === 'string' ? row.currency.slice(0, 8) : null,
            syncedAt: new Date(),
          };
          const existing = await db.select().from(providerEarnings)
            .where(and(
              eq(providerEarnings.providerId, provider.id),
              eq(providerEarnings.reportDate, row.date),
            ))
            .get();
          if (existing) {
            await db.update(providerEarnings).set(values).where(eq(providerEarnings.id, existing.id)).run();
          } else {
            await db.insert(providerEarnings).values(values).run();
          }
          summary.rowsWritten += 1;
        }
        summary.providersSynced += 1;
      } catch (err) {
        await logError({
          module: 'task.syncEarnings',
          code: err && err.code ? err.code : 'PROVIDER_API_ERROR',
          error: err,
            });
      }
    }

    if (summary.providersSynced === 0) {
      logInfo('syncEarnings: no approved provider with a verified reporting API is configured; nothing synced.');
    } else {
      logInfo('syncEarnings completed', summary);
    }
    return summary;
  } catch (err) {
    await logError({ module: 'task.syncEarnings', code: 'INTERNAL_ERROR', error: redactError(err) });
    return summary;
  }
}
