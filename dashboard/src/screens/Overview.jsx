import { callEndpoint } from '../lib/api.js';
import { useAsync } from '../lib/hooks.js';
import { useToast } from '../components/ui.jsx';
import {
  Badge, Button, Card, EmptyState, ErrorState, Skeleton, StatusBadge,
} from '../components/ui.jsx';
import {
  ChartIcon, ClockIcon, FileTextIcon, LinkIcon, PlugIcon, RefreshIcon, SendIcon,
} from '../components/Icons.jsx';
import {
  formatMoney, formatDateTime, titleCase, publicationStatusTone, contentStatusTone,
} from '../lib/format.js';

function Kpi({ label, value, hint = null, icon = null, tone = 'muted' }) {
  return (
    <div className="stat-card hover-lift">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[0.72rem] font-bold uppercase tracking-wider text-muted">{label}</span>
        {icon ? <span className="text-muted">{icon}</span> : null}
      </div>
      <div className="kpi-value mt-1.5" style={tone !== 'muted' ? { color: `var(--${tone === 'info' ? 'primary' : tone})` } : undefined}>{value}</div>
      {hint ? <div className="text-[0.72rem] text-muted mt-0.5">{hint}</div> : null}
    </div>
  );
}

function EarningsValue({ earnings }) {
  if (!earnings) return '—';
  if (!earnings.available || !Array.isArray(earnings.totals) || earnings.totals.length === 0) return 'Not available';
  return (
    <div className="flex flex-col gap-0.5">
      {earnings.totals.map((t) => (
        <span key={`${t.providerId}:${t.currency}`} className="text-[1.02rem] font-extrabold leading-tight">
          {formatMoney(t.reportedEarnings ?? 0, t.currency || null)}
        </span>
      ))}
    </div>
  );
}

function ActivityRow({ item }) {
  const who = item.admin
    ? (item.admin.username ? `@${item.admin.username}` : `ID ${item.admin.telegramId}`)
    : 'System';
  return (
    <div className="timeline-item">
      <span className="timeline-dot" aria-hidden="true" />
      <div className="flex items-start justify-between gap-2">
        <div style={{ minWidth: 0 }}>
          <div className="text-[0.82rem] font-semibold">{titleCase(item.action)}</div>
          <div className="text-[0.72rem] text-muted">
            {who}
            {item.targetType ? ` · ${item.targetType}${item.targetId ? ` #${item.targetId}` : ''}` : ''}
          </div>
        </div>
        <time className="text-[0.68rem] text-muted whitespace-nowrap" dateTime={item.createdAt || undefined}>{formatDateTime(item.createdAt)}</time>
      </div>
    </div>
  );
}

export default function Overview() {
  const toast = useToast();
  const { data, loading, error, reload } = useAsync(() => callEndpoint('getDashboard', {}), []);

  if (!data && loading) {
    return (
      <div className="space-y-4" aria-label="Loading overview">
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="stat-card space-y-2">
              <Skeleton style={{ width: '55%', height: 10 }} />
              <Skeleton style={{ width: '45%', height: 24 }} />
            </div>
          ))}
        </div>
        <div className="glass p-4 space-y-3">
          <Skeleton style={{ width: '30%', height: 14 }} />
          {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} style={{ height: 30 }} />)}
        </div>
      </div>
    );
  }
  if (!data) return <ErrorState error={error} onRetry={reload} />;

  const { counts, processingSummary, recentContent, recentActivity, providers, earnings, generatedAt, bot } = data;
  const readyProviders = providers?.readyCount ?? 0;
  const totalProviders = providers?.total ?? 0;
  const totalForBars = Math.max(1, counts.totalContent || 0);

  return (
    <div className="space-y-4 sm:space-y-5">
      {error ? (
        <div className="notice notice-danger" role="alert">
          <div style={{ flex: 1 }}>Refresh failed: {error.message}</div>
          <Button size="sm" onClick={reload}>Retry</Button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">Live totals from stored rows · updated {formatDateTime(generatedAt)}</p>
        <Button size="sm" onClick={() => { reload(); toast.push('Refreshing overview…', 'info'); }} loading={loading}>
          <RefreshIcon size={15} /> Refresh
        </Button>
      </div>

      {bot ? (
        <div className="glass px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5" style={{ minWidth: 0 }}>
            <Badge tone={bot.running ? 'success' : (bot.status === 'error' ? 'danger' : (bot.status === 'reconnecting' ? 'warning' : 'muted'))}>
              {bot.running ? 'Bot Live' : (bot.configured ? titleCase(bot.status) : 'Bot Setup Needed')}
            </Badge>
            <span className="text-sm font-semibold">
              {bot.botUsername ? `@${bot.botUsername}` : (bot.configured ? 'Telegram Bot' : 'Add your Bot Token in Settings')}
            </span>
            <Badge tone={bot.autoPublishEnabled ? 'info' : 'muted'}>
              {bot.autoPublishEnabled ? 'Auto-publish ON' : 'Reply in chat only'}
            </Badge>
          </div>
          <a href="#/settings" className="btn btn-ghost btn-sm">Bot Controls</a>
        </div>
      ) : null}

      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        <Kpi label="Total content" value={counts.totalContent} icon={<FileTextIcon size={16} />} />
        <Kpi label="Links generated" value={counts.linksGenerated} icon={<LinkIcon size={16} />} />
        <Kpi label="Published" value={counts.published} icon={<SendIcon size={16} />} tone="success" />
        <Kpi label="Pending" value={counts.pending} hint={`${counts.retryWait} in retry wait`} icon={<ClockIcon size={16} />} tone="warning" />
        <Kpi label="Failed" value={counts.failed} hint={counts.unknownPublication ? `${counts.unknownPublication} unknown publication${counts.unknownPublication === 1 ? '' : 's'}` : `${counts.rejected} rejected`} icon={<ChartIcon size={16} />} tone="danger" />
        <div className="stat-card hover-lift">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[0.72rem] font-bold uppercase tracking-wider text-muted">Provider earnings</span>
            <span className="text-muted"><ChartIcon size={16} /></span>
          </div>
          <div className="mt-1.5">
            <EarningsValue earnings={earnings} />
          </div>
          <div className="text-[0.72rem] text-muted mt-0.5">
            {earnings?.available ? 'Provider-reported only' : 'Reported by verified providers only'}
          </div>
        </div>
      </div>

      {counts.unknownPublication > 0 ? (
        <div className="notice notice-warning" role="status">
          <div>
            <strong>{counts.unknownPublication}</strong> publication{counts.unknownPublication === 1 ? '' : 's'} need
            reconciliation. The Telegram send outcome is unknown and is never retried automatically — review the content
            details and confirm reconciliation before retrying.
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card
          title="Recent content"
          subtitle="Latest submissions from the source group"
          actions={<a href="#/content" className="btn btn-ghost btn-sm">View all</a>}
        >
          {recentContent && recentContent.length > 0 ? (
            <div className="space-y-0.5">
              {recentContent.map((item) => (
                <a key={item.id} href={`#/content/${item.id}`} className="list-row">
                  <span className="media-thumb" style={{ width: 38, height: 38 }}>
                    <FileTextIcon size={17} />
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span className="block text-[0.86rem] font-semibold truncate">{item.title}</span>
                    <span className="block text-[0.7rem] text-muted truncate">
                      {titleCase(item.contentType)} · {formatDateTime(item.createdAt)}
                    </span>
                  </span>
                  <StatusBadge status={item.processingStatus} kind="content" />
                </a>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<FileTextIcon size={22} />}
              title="No content yet"
              message="Submit a formatted post in the configured source Telegram group to start the pipeline."
            />
          )}
        </Card>

        <Card
          title="Processing status"
          subtitle="Distribution of content across pipeline states"
          actions={<a href="#/analytics" className="btn btn-ghost btn-sm">Analytics</a>}
        >
          <div className="space-y-2.5">
            {processingSummary.map((item) => {
              const pct = counts.totalContent > 0 ? Math.round((item.count / totalForBars) * 100) : 0;
              const tone = contentStatusTone(item.status);
              return (
                <div key={item.status}>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <Badge tone={tone}>{titleCase(item.status)}</Badge>
                    <span className="text-xs font-semibold">{item.count}</span>
                  </div>
                  <div className="bar-track" role="presentation">
                    <div
                      className="bar-fill"
                      style={{
                        width: `${pct}%`,
                        opacity: item.count === 0 ? 0.25 : 1,
                        background: tone === 'success' ? 'linear-gradient(90deg, var(--teal), var(--success))'
                          : tone === 'danger' ? 'linear-gradient(90deg, #f97316, var(--danger))'
                            : tone === 'warning' ? 'linear-gradient(90deg, var(--warning), #f59e0b)'
                              : undefined,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card
          title="Recent activity"
          subtitle="Audit trail of admin and system actions"
          actions={<a href="#/logs" className="btn btn-ghost btn-sm">All logs</a>}
        >
          {recentActivity && recentActivity.length > 0 ? (
            <div className="pt-1">
              {recentActivity.map((item) => <ActivityRow key={item.id} item={item} />)}
            </div>
          ) : (
            <EmptyState
              icon={<ClockIcon size={22} />}
              title="No activity yet"
              message="Administrator and system events will appear here as they happen."
            />
          )}
        </Card>

        <Card
          title="Provider connection status"
          subtitle={`${readyProviders} of ${totalProviders} provider${totalProviders === 1 ? '' : 's'} ready`}
          actions={<a href="#/providers" className="btn btn-ghost btn-sm">Manage providers</a>}
        >
          {Array.isArray(providers?.items) && providers.items.length > 0 ? (
            <div className="space-y-2">
              {providers.items.map((p) => (
                <div key={p.id} className="flex items-start justify-between gap-3 rounded-xl px-3 py-2.5" style={{ background: 'var(--surface-soft)', border: '1px solid var(--border)' }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold">{p.providerName}</span>
                      <Badge tone={p.enabled ? 'info' : 'muted'}>{p.enabled ? 'Enabled' : 'Disabled'}</Badge>
                      <Badge tone={p.approvalStatus === 'approved' ? 'success' : 'warning'}>{titleCase(p.approvalStatus)}</Badge>
                    </div>
                    <div className="text-[0.72rem] text-muted mt-1">
                      Adapter: {titleCase(p.adapterStatus)} · Credentials: {titleCase(p.credentialStatus)}
                    </div>
                  </div>
                  <Badge tone={p.usable ? 'success' : 'danger'}>{p.usable ? 'Ready' : 'Blocked'}</Badge>
                </div>
              ))}
              <div className="text-[0.72rem] text-muted pt-1 flex items-center gap-1.5">
                <PlugIcon size={13} /> Providers stay disabled until their API, terms and credentials are verified.
              </div>
            </div>
          ) : (
            <EmptyState
              icon={<PlugIcon size={22} />}
              title="No providers configured"
              message="Open Provider Management to review adapter status and provider metadata."
            />
          )}
        </Card>
      </div>
    </div>
  );
}
