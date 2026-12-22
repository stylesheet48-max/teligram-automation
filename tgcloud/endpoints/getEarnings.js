// endpoints/getEarnings.js — provider-reported earnings only. Every value is
// exactly what a verified reporting API returned; when there is none the
// response is explicitly unavailable.

import { defineEndpoint } from '../lib/endpoint.js';
import { AppError } from '../lib/errors.js';
import { parseOptionalEnum } from '../lib/validate.js';
import { toPositiveInt } from '../lib/repository.js';
import { getEarningsSummary, rangeToSinceDate } from '../lib/earnings.js';

const RANGES = ['daily', 'weekly', 'monthly'];

export default defineEndpoint('getEarnings', async (input) => {
  const range = parseOptionalEnum(input.range, RANGES, 'range');
  let providerId = null;
  if (input.providerId !== undefined && input.providerId !== null && input.providerId !== '') {
    providerId = toPositiveInt(input.providerId);
    if (!providerId) throw new AppError('INVALID_INPUT', 'providerId must be a positive integer.');
  }
  const sinceDate = range ? rangeToSinceDate(range) : null;
  const summary = await getEarningsSummary({ sinceDate, providerId, limit: 200 });

  return {
    range: range || null,
    sinceDate,
    available: summary.available,
    message: summary.message,
    currencyNote: 'Amounts are exactly as reported by the provider. No estimates or fabricated values are shown.',
    totals: summary.totals,
    rows: summary.rows,
    lastSyncedAt: summary.lastSyncedAt,
    payoutStatus: {
      available: false,
      message: 'Payout status is not available from the configured providers.',
    },
  };
});
