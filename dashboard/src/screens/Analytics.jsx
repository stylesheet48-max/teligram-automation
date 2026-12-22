import { useState } from 'react';
import { callEndpoint } from '../lib/api.js';
import { useAsync } from '../lib/hooks.js';
import {
  Badge, Button, Card, EmptyState, ErrorState, Notice, SegmentedControl, Skeleton,
} from '../components/ui.jsx';
import { ChartIcon, RefreshIcon } from '../components/Icons.jsx';
import {
  formatDateTime, formatMoney, formatNumber, titleCase, contentStatusTone,
} from '../lib/format.js';

const RANGE_OPTIONS = [
  ['daily', 'Daily'],
  ['weekly', 'Weekly'],
  ['monthly', 'Monthly'],
];

function Metric({ label, value, hint = null, tone = null }) {
  return (
    <div className="rounded-xl px-3 py-2.5" style={{ background: 'var(--surface-soft)', border: '1px solid var(--border)' }}>
      <div className="text-[0.68rem] font-bold uppercase tracking-wider text-muted">{label}</div>
      <div className="text-[1.2rem] font-extrabold leading-tight mt-0.5" style={tone ? { color: `var(--${tone})` } : undefined}>{value}</div>
      {hint ? <div className="text-[0.68rem] text-muted mt-0.5">{hint}</div> : null}
    </div>
  );
}

function statusBadgeTone(status) {
  const tone = contentStatusTone(status);
  return tone === 'purple' ? 'info' : tone;
}

export default function Analytics() {
  const [range, setRange] = useState('daily');
  const analytics = useAsync(() => callEndpoint('getAnalytics', { range }), [range]);
  const earnings = useAsync(() => callEndpoint('getEarnings', { range }), [range]);

  const a = analytics.data;
  const e = earnings.data;
  const loadError = analytics.error || earnings.error;
  const hasAny = Boolean(a || e);
  const initialLoading = !hasAny && (analytics.loading || earnings.loading);
  const maxStatus = a ? Math.max(1, ...a.statusBreakdown.map((s) => s.count)) : 1;

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[0.72rem] font-bold uppercase tracking-wider text-muted mb-1.5">Date range</div>
          <SegmentedControl options={RANGE_OPTIONS} value={range} onChange={setRange} ariaLabel="Analytics date range" />
        </div>
        <Button
          size="sm"
          onClick={() => { analytics.reload(); earnings.reload(); }}
          loading={analytics.loading || earnings.loading}
        >
          <RefreshIcon size={15} /> Refresh
        </Button>
      </div>

      {initialLoading ? (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3" aria-label="Loading analytics">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="stat-card space-y-2">
              <Skeleton style={{ width: '55%', height: 10 }} />
              <Skeleton style={{ width: '40%', height: 24 }} />
            </div>
          ))}
        </div>
      ) : null}

      {loadError && !hasAny ? <ErrorState error={loadError} onRetry={() => { analytics.reload(); earnings.reload(); }} /> : null}

      {loadError && hasAny ? (
        <div className="notice notice-danger" role="alert">
          <div style={{ flex: 1 }}>Refresh failed: {loadError.message}</div>
          <Button size="sm" onClick={() => { analytics.reload(); earnings.reload(); }}>Retry</Button>
        </div>
      ) : null}

      {a ? (
        <>
          <Notice tone="info">
            Verified activity from stored rows for the selected {range} period ({formatDateTime(a.periodStart)} – {formatDateTime(a.periodEnd)}).
            Provider clicks, visits and earnings are shown only when a verified provider reporting API supplies them.
          </Notice>

          <Card title="Activity in period" subtitle={`Submissions and outcomes since ${formatDateTime(a.periodStart)}`}>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <Metric label="Submissions" value={formatNumber(a.activity.submissions)} />
              <Metric label="Links generated" value={formatNumber(a.activity.linksGenerated)} />
              <Metric label="Published" value={formatNumber(a.activity.published)} tone="success" />
              <Metric label="Failed" value={formatNumber(a.activity.failed)} tone="danger" />
              <Metric label="Rejected" value={formatNumber(a.activity.rejected)} tone="warning" />
            </div>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card title="All-time totals" subtitle="Current state of every stored row">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <Metric label="Total content" value={formatNumber(a.totals.totalContent)} />
                <Metric label="Links generated" value={formatNumber(a.totals.linksGenerated)} />
                <Metric label="Published" value={formatNumber(a.totals.published)} tone="success" />
                <Metric label="Pending" value={formatNumber(a.totals.pending)} tone="warning" />
                <Metric label="Failed" value={formatNumber(a.totals.failed)} tone="danger" />
                <Metric label="Rejected" value={formatNumber(a.totals.rejected)} />
              </div>
              {a.totals.unknownPublications > 0 ? (
                <div className="mt-3">
                  <Notice tone="warning">
                    {a.totals.unknownPublications} publication{a.totals.unknownPublications === 1 ? '' : 's'} need manual
                    reconciliation before retrying. <a href="#/publishing" className="link">Open Publishing</a>
                  </Notice>
                </div>
              ) : null}
            </Card>

            <Card title="Status breakdown" subtitle="Content rows by processing status">
              <div className="space-y-2.5">
                {a.statusBreakdown.map((row) => (
                  <div key={row.status}>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <Badge tone={statusBadgeTone(row.status)}>{titleCase(row.status)}</Badge>
                      <span className="text-xs font-semibold">{row.count}</span>
                    </div>
                    <div className="bar-track" role="presentation">
                      <div className="bar-fill" style={{ width: `${Math.round((row.count / maxStatus) * 100)}%`, opacity: row.count === 0 ? 0.25 : 1 }} />
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </>
      ) : null}

      {/* Provider metrics & earnings */}
      <Card
        title="Provider metrics & earnings"
        subtitle="Only values reported by a verified provider reporting API — never estimated"
        actions={e?.lastSyncedAt ? <Badge tone="info">Last synced {formatDateTime(e.lastSyncedAt)}</Badge> : null}
      >
        {earnings.error && !e ? <ErrorState error={earnings.error} onRetry={earnings.reload} /> : null}
        {!e && earnings.loading ? (
          <div className="space-y-2" aria-label="Loading provider metrics">
            <Skeleton style={{ width: '45%', height: 14 }} />
            <Skeleton style={{ width: '65%', height: 11 }} />
          </div>
        ) : null}
        {e ? (
          e.available ? (
            <div className="space-y-4">
              {e.currencyNote ? <p className="text-[0.78rem] text-muted">{e.currencyNote}</p> : null}

              <div>
                <div className="text-[0.72rem] font-bold uppercase tracking-wider text-muted mb-2">Reported totals</div>
                {e.totals.length === 0 ? (
                  <div className="text-sm text-muted">Not available</div>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table" style={{ minWidth: 420 }}>
                      <thead>
                        <tr>
                          <th>Provider</th>
                          <th>Reported clicks</th>
                          <th>Valid visits</th>
                          <th>Reported earnings</th>
                        </tr>
                      </thead>
                      <tbody>
                        {e.totals.map((t) => (
                          <tr key={`${t.providerId}:${t.currency || ''}`}>
                            <td className="font-semibold text-[0.84rem]">{t.providerName || `Provider #${t.providerId}`}</td>
                            <td className="text-sm">{formatNumber(t.reportedClicks)}</td>
                            <td className="text-sm">{formatNumber(t.validVisits)}</td>
                            <td className="text-sm font-semibold">{formatMoney(t.reportedEarnings, t.currency || null)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div>
                <div className="text-[0.72rem] font-bold uppercase tracking-wider text-muted mb-2">Reported rows</div>
                {e.rows.length === 0 ? (
                  <EmptyState icon={<ChartIcon size={22} />} title="No reported rows in this range" message="Nothing was reported by verified provider APIs for the selected range." />
                ) : (
                  <div className="table-wrap">
                    <table className="data-table" style={{ minWidth: 620 }}>
                      <thead>
                        <tr>
                          <th>Report date</th>
                          <th>Provider</th>
                          <th>Clicks</th>
                          <th>Valid visits</th>
                          <th>Earnings</th>
                          <th>Synced</th>
                        </tr>
                      </thead>
                      <tbody>
                        {e.rows.map((row) => (
                          <tr key={row.id}>
                            <td className="text-xs whitespace-nowrap mono">{row.reportDate || '—'}</td>
                            <td className="text-xs">{row.providerName || `#${row.providerId}`}</td>
                            <td className="text-xs">{row.reportedClicks === null || row.reportedClicks === undefined ? '—' : formatNumber(row.reportedClicks)}</td>
                            <td className="text-xs">{row.validVisits === null || row.validVisits === undefined ? '—' : formatNumber(row.validVisits)}</td>
                            <td className="text-xs font-semibold">{row.reportedEarnings === null || row.reportedEarnings === undefined ? '—' : formatMoney(row.reportedEarnings, row.currency || null)}</td>
                            <td className="text-[0.7rem] text-muted whitespace-nowrap">{formatDateTime(row.syncedAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div>
                <div className="text-[0.72rem] font-bold uppercase tracking-wider text-muted mb-1.5">Payout status</div>
                <Notice tone="info">{e.payoutStatus?.available ? e.payoutStatus.message : (e.payoutStatus?.message || 'Not available')}</Notice>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Metric label="Reported clicks" value="Not available" />
                <Metric label="Valid visits" value="Not available" />
                <Metric label="Reported earnings" value="Not available" />
                <Metric label="Payout status" value="Not available" />
              </div>
              <Notice tone="warning">
                <strong>Not available.</strong> {e.message || 'No verified provider reporting API is configured.'} No clicks,
                visits or earnings are estimated or fabricated.
              </Notice>
            </div>
          )
        ) : null}
      </Card>
    </div>
  );
}
