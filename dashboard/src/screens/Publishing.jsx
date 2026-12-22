import { useEffect, useState } from 'react';
import { callEndpoint } from '../lib/api.js';
import { useAsync } from '../lib/hooks.js';
import {
  Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, Notice, Pagination,
  Skeleton, StatusBadge, useToast,
} from '../components/ui.jsx';
import {
  ClockIcon, PauseIcon, PlayIcon, RefreshIcon, SendIcon, UsersIcon,
} from '../components/Icons.jsx';
import {
  PUBLICATION_STATUS_OPTIONS, formatDateTime, publicationStatusTone, titleCase,
} from '../lib/format.js';

const PAGE_SIZE = 25;

function publicationTone(status) {
  const tone = publicationStatusTone(status);
  return tone === 'purple' ? 'info' : tone;
}

export default function Publishing({ viewer }) {
  const toast = useToast();
  const isOwner = Boolean(viewer?.isOwner);

  const settingsState = useAsync(() => callEndpoint('getSettings', {}), []);
  const groupsState = useAsync(() => callEndpoint('getGroups', {}), []);
  const [status, setStatus] = useState('');
  const [offset, setOffset] = useState(0);
  useEffect(() => { setOffset(0); }, [status]);
  const pubs = useAsync(
    () => callEndpoint('getPublications', { status: status || undefined, limit: PAGE_SIZE, offset }),
    [status, offset],
  );

  const [confirmPause, setConfirmPause] = useState(false);
  const [togglingPause, setTogglingPause] = useState(false);
  const [retryTarget, setRetryTarget] = useState(null);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState(null);

  const settings = settingsState.data?.settings;
  const paused = settings?.automationPaused === true;
  const groups = groupsState.data?.groups || [];
  const destinations = groups.filter((g) => g.groupType === 'destination');
  const activeDestination = destinations.find((g) => g.status === 'active') || null;

  const togglePause = async () => {
    setTogglingPause(true);
    try {
      await callEndpoint('saveSettings', { automationPaused: !paused });
      toast.push(!paused ? 'Automation paused. Queued tasks will defer until you resume.' : 'Automation resumed. Deferred tasks will continue.', 'success');
      setConfirmPause(false);
      settingsState.reload();
      pubs.reload();
    } catch (err) {
      toast.push(err.message || 'Could not update automation state.', 'error');
    } finally {
      setTogglingPause(false);
    }
  };

  const doRetry = async () => {
    if (!retryTarget) return;
    setRetrying(true);
    setRetryError(null);
    try {
      const result = await callEndpoint('retryContent', { contentId: retryTarget.contentId });
      toast.push(
        result.stage === 'publish'
          ? 'Retry queued: publication will be attempted again.'
          : 'Retry queued: content will be re-processed.',
        'success',
      );
      setRetryTarget(null);
      pubs.reload();
    } catch (err) {
      setRetryError(err);
      toast.push(err.message || 'Retry failed.', 'error');
      pubs.reload();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Automation control */}
        <Card
          title="Automation"
          subtitle="Pause or resume background processing and publishing"
          actions={settings ? (
            <Badge tone={paused ? 'warning' : 'success'}>{paused ? 'Paused' : 'Running'}</Badge>
          ) : null}
        >
          {settingsState.error && !settingsState.data ? (
            <ErrorState error={settingsState.error} onRetry={settingsState.reload} />
          ) : !settings ? (
            <div className="space-y-2">
              <Skeleton style={{ width: '60%', height: 14 }} />
              <Skeleton style={{ width: '80%', height: 11 }} />
              <Skeleton style={{ width: 150, height: 38, borderRadius: 12 }} />
            </div>
          ) : (
            <>
              {paused ? (
                <Notice tone="warning">
                  Automation is paused. Newly queued work waits, publishing tasks defer by 15 minutes, and recovery
                  skips automatic publication until you resume.
                </Notice>
              ) : (
                <Notice tone="success">
                  Automation is running. Accepted content is processed, shortened (with a verified provider) and
                  published to the active destination channel.
                </Notice>
              )}
              <div className="mt-3">
                {isOwner ? (
                  paused ? (
                    <Button variant="primary" onClick={() => setConfirmPause(true)} loading={togglingPause}>
                      <PlayIcon size={15} /> Resume automation
                    </Button>
                  ) : (
                    <Button variant="danger" onClick={() => setConfirmPause(true)} loading={togglingPause}>
                      <PauseIcon size={15} /> Pause automation…
                    </Button>
                  )
                ) : (
                  <p className="text-xs text-muted">Only the owner can pause or resume automation.</p>
                )}
              </div>
              {settingsState.error ? (
                <div className="text-[0.72rem] text-danger mt-2">Refresh failed: {settingsState.error.message}</div>
              ) : null}
            </>
          )}
        </Card>

        {/* Destination channel */}
        <Card
          title="Destination channel"
          subtitle="Where published posts are delivered"
          actions={<a href="#/groups" className="btn btn-ghost btn-sm"><UsersIcon size={14} /> Groups</a>}
        >
          {groupsState.error && !groupsState.data ? (
            <ErrorState error={groupsState.error} onRetry={groupsState.reload} />
          ) : groupsState.loading && !groupsState.data ? (
            <div className="space-y-2">
              <Skeleton style={{ height: 52, borderRadius: 12 }} />
              <Skeleton style={{ width: '50%', height: 11 }} />
            </div>
          ) : activeDestination ? (
            <div>
              <div className="rounded-xl p-3 flex items-start justify-between gap-3" style={{ background: 'var(--surface-soft)', border: '1px solid var(--border)' }}>
                <div style={{ minWidth: 0 }}>
                  <div className="font-semibold text-[0.9rem]">{activeDestination.groupName || 'Configured destination'}</div>
                  <div className="mono text-[0.76rem] text-muted mt-0.5">{activeDestination.telegramGroupId}</div>
                  <div className="text-[0.72rem] text-muted mt-1">
                    Last checked: {activeDestination.lastCheckedAt ? formatDateTime(activeDestination.lastCheckedAt) : 'Never'}
                  </div>
                </div>
                <Badge tone="success">Active</Badge>
              </div>
              {destinations.length > 1 ? (
                <div className="text-[0.72rem] text-muted mt-2">
                  {destinations.length - 1} inactive destination channel{destinations.length - 1 === 1 ? '' : 's'} saved.
                </div>
              ) : null}
              <p className="text-[0.76rem] text-muted mt-2.5">
                LinkFlow publishes by sending a photo, video or text message with the short link to this channel. Make sure
                the same bot is an administrator with permission to post messages there.
              </p>
            </div>
          ) : (
            <>
              <Notice tone="warning">
                No active destination channel is configured. Publications stay pending until a destination channel is set active.
              </Notice>
              <div className="mt-3">
                <a href="#/groups" className="btn btn-primary btn-sm">Configure destination</a>
              </div>
            </>
          )}
        </Card>
      </div>

      {/* Publication history */}
      <Card
        title="Publication history"
        subtitle="Attempts, message IDs and last errors for every content item"
        actions={
          <Button size="sm" onClick={pubs.reload} loading={pubs.loading}>
            <RefreshIcon size={15} /> Refresh
          </Button>
        }
      >
        <div className="flex flex-wrap items-end gap-3 mb-3">
          <Field label="Publication status" htmlFor="pub-status" className="w-full sm:w-56">
            <select id="pub-status" className="select" value={status} onChange={(ev) => setStatus(ev.target.value)}>
              <option value="">All statuses</option>
              {PUBLICATION_STATUS_OPTIONS.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
            </select>
          </Field>
          <span className="text-xs text-muted pb-2 ml-auto" aria-live="polite">
            {pubs.data ? `${pubs.data.total} publication${pubs.data.total === 1 ? '' : 's'}` : ''}
          </span>
        </div>

        {pubs.error && !pubs.data ? <ErrorState error={pubs.error} onRetry={pubs.reload} /> : null}
        {!pubs.data && pubs.loading ? (
          <div className="space-y-2.5" aria-label="Loading publications">
            {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} style={{ height: 42, borderRadius: 12 }} />)}
          </div>
        ) : null}
        {pubs.data ? (
          <>
            {pubs.error ? (
              <div className="notice notice-danger mb-3" role="alert">
                <div style={{ flex: 1 }}>Refresh failed: {pubs.error.message}</div>
                <Button size="sm" onClick={pubs.reload}>Retry</Button>
              </div>
            ) : null}
            {pubs.data.items.length === 0 ? (
              <EmptyState
                icon={<SendIcon size={22} />}
                title={status ? 'No publications with this status' : 'No publications yet'}
                message={status
                  ? 'Choose a different publication status to see more history.'
                  : 'Accepted content creates a publication record. Delivery attempts and message IDs appear here.'}
                action={status ? <Button size="sm" onClick={() => setStatus('')}>Clear filter</Button> : null}
              />
            ) : (
              <>
                {/* Mobile cards */}
                <div className={`space-y-2.5 md:hidden ${pubs.loading ? 'opacity-60' : ''}`} aria-busy={pubs.loading || undefined}>
                  {pubs.data.items.map((pub) => (
                    <div key={pub.id} className="rounded-xl p-3" style={{ background: 'var(--surface-soft)', border: '1px solid var(--border)' }}>
                      <div className="flex items-start justify-between gap-2">
                        <a href={`#/content/${pub.contentId}`} className="font-semibold text-[0.88rem] link" style={{ color: 'var(--text)' }}>
                          {pub.contentTitle || `Content #${pub.contentId}`}
                        </a>
                        <StatusBadge status={pub.publicationStatus} kind="publication" />
                      </div>
                      <div className="text-[0.72rem] text-muted mt-1">
                        Attempts {pub.attempts} · Updated {formatDateTime(pub.updatedAt)}
                      </div>
                      <div className="text-[0.72rem] text-muted mt-0.5">
                        Message ID: {pub.destinationMessageId ? <span className="mono">{pub.destinationMessageId}</span> : '—'}
                      </div>
                      {pub.lastError ? <div className="text-[0.74rem] text-danger mt-1.5 prewrap">{pub.lastError}</div> : null}
                      <div className="flex flex-wrap gap-2 mt-2.5">
                        <a href={`#/content/${pub.contentId}`} className="btn btn-ghost btn-sm">Details</a>
                        {(pub.publicationStatus === 'failed' || pub.publicationStatus === 'retry_wait') ? (
                          <Button size="sm" variant="primary" onClick={() => { setRetryError(null); setRetryTarget(pub); }}>Retry…</Button>
                        ) : null}
                        {pub.publicationStatus === 'unknown_needs_reconciliation' ? (
                          <a href={`#/content/${pub.contentId}`} className="btn btn-danger btn-sm">Review &amp; reconcile</a>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop table */}
                <div className={`hidden md:block ${pubs.loading ? 'opacity-60' : ''}`} aria-busy={pubs.loading || undefined}>
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Content</th>
                          <th>Status</th>
                          <th>Attempts</th>
                          <th>Message ID</th>
                          <th>Last error</th>
                          <th>Updated</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pubs.data.items.map((pub) => (
                          <tr key={pub.id}>
                            <td style={{ maxWidth: 220 }}>
                              <a href={`#/content/${pub.contentId}`} className="link font-semibold text-[0.84rem]">
                                {pub.contentTitle || `Content #${pub.contentId}`}
                              </a>
                              {pub.contentProcessingStatus ? (
                                <div className="text-[0.7rem] text-muted mt-0.5">Content: {titleCase(pub.contentProcessingStatus)}</div>
                              ) : null}
                            </td>
                            <td><Badge tone={publicationTone(pub.publicationStatus)}>{titleCase(pub.publicationStatus)}</Badge></td>
                            <td className="text-xs">{pub.attempts}</td>
                            <td className="text-xs">{pub.destinationMessageId ? <span className="mono code-box">{pub.destinationMessageId}</span> : '—'}</td>
                            <td style={{ maxWidth: 200 }}>
                              {pub.lastError
                                ? <span className="text-[0.72rem] text-danger prewrap">{pub.lastError}</span>
                                : <span className="text-xs text-muted">—</span>}
                            </td>
                            <td className="text-xs text-muted whitespace-nowrap">{formatDateTime(pub.updatedAt)}</td>
                            <td>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <a href={`#/content/${pub.contentId}`} className="btn btn-ghost btn-sm">Details</a>
                                {(pub.publicationStatus === 'failed' || pub.publicationStatus === 'retry_wait') ? (
                                  <Button size="sm" variant="primary" onClick={() => { setRetryError(null); setRetryTarget(pub); }}>Retry…</Button>
                                ) : null}
                                {pub.publicationStatus === 'unknown_needs_reconciliation' ? (
                                  <a href={`#/content/${pub.contentId}`} className="btn btn-danger btn-sm">Reconcile</a>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <Pagination total={pubs.data.total} limit={pubs.data.limit} offset={pubs.data.offset} onChange={setOffset} disabled={pubs.loading} />
              </>
            )}
          </>
        ) : null}
        <div className="text-[0.72rem] text-muted mt-3 flex items-center gap-1.5">
          <ClockIcon size={13} /> Unknown publication outcomes are never retried automatically — reconcile from the content details page.
        </div>
      </Card>

      <ConfirmDialog
        open={confirmPause}
        title={paused ? 'Resume automation?' : 'Pause automation?'}
        message={paused
          ? 'Background tasks and deferred publications will continue processing.'
          : 'Newly queued tasks will wait and publishing tasks will defer by 15 minutes until you resume. Nothing is lost.'}
        confirmLabel={paused ? 'Resume' : 'Pause automation'}
        tone={paused ? 'primary' : 'danger'}
        busy={togglingPause}
        onCancel={() => { if (!togglingPause) setConfirmPause(false); }}
        onConfirm={togglePause}
      />

      <ConfirmDialog
        open={Boolean(retryTarget)}
        title="Retry this publication?"
        message={retryTarget
          ? `This resets the ${titleCase(retryTarget.publicationStatus)} attempt for “${retryTarget.contentTitle || `content #${retryTarget.contentId}`}” and queues a new safe attempt. Published content is never republished.`
          : ''}
        confirmLabel="Queue retry"
        tone="primary"
        busy={retrying}
        onCancel={() => { if (!retrying) { setRetryTarget(null); setRetryError(null); } }}
        onConfirm={doRetry}
      >
        {retryError ? (
          <div className="notice notice-danger" role="alert">
            <div style={{ minWidth: 0 }}>
              <div className="text-[0.82rem]" style={{ wordBreak: 'break-word' }}>{retryError.message}</div>
              {retryError.code ? <div className="text-[0.7rem] mono text-muted mt-0.5">{retryError.code}</div> : null}
            </div>
          </div>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
