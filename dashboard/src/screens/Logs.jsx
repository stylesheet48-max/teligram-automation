import { useEffect, useState } from 'react';
import { callEndpoint } from '../lib/api.js';
import { useAsync } from '../lib/hooks.js';
import {
  Badge, Button, Card, EmptyState, ErrorState, Field, Notice, Pagination, SegmentedControl,
  Skeleton, useToast,
} from '../components/ui.jsx';
import {
  AlertIcon, DownloadIcon, ListIcon, RefreshIcon, SearchIcon, XIcon,
} from '../components/Icons.jsx';
import {
  ACTIVITY_ACTIONS, actionLabel, downloadText, formatDateTime, titleCase,
} from '../lib/format.js';

const PAGE_SIZE = 25;

function kindFromHash() {
  try {
    const hash = window.location.hash || '';
    const queryIndex = hash.indexOf('?');
    if (queryIndex === -1) return null;
    const params = new URLSearchParams(hash.slice(queryIndex + 1));
    const raw = params.get('kind');
    if (raw === 'error' || raw === 'activity') return raw;
    return null;
  } catch {
    return null;
  }
}

function csvCell(value) {
  const s = value === null || value === undefined ? '' : String(value);
  return `"${s.replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
}

function adminLabel(admin) {
  if (!admin) return 'System';
  return admin.username ? `@${admin.username}` : `ID ${admin.telegramId}`;
}

export default function Logs() {
  const toast = useToast();
  const [kind, setKind] = useState(() => kindFromHash() || 'activity');
  const [offset, setOffset] = useState(0);

  // Activity filter
  const [action, setAction] = useState('');

  // Error filters (draft + applied)
  const [moduleDraft, setModuleDraft] = useState('');
  const [codeDraft, setCodeDraft] = useState('');
  const [contentDraft, setContentDraft] = useState('');
  const [moduleFilter, setModuleFilter] = useState('');
  const [codeFilter, setCodeFilter] = useState('');
  const [contentFilter, setContentFilter] = useState('');
  const [filterError, setFilterError] = useState(null);

  useEffect(() => {
    const sync = () => {
      const k = kindFromHash();
      if (k) setKind(k);
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  useEffect(() => {
    setOffset(0);
  }, [kind, action, moduleFilter, codeFilter, contentFilter]);

  const { data, loading, error, reload } = useAsync(
    () => callEndpoint('getLogs', {
      kind,
      limit: PAGE_SIZE,
      offset,
      ...(kind === 'activity'
        ? (action ? { action } : {})
        : {
          ...(moduleFilter ? { module: moduleFilter } : {}),
          ...(codeFilter ? { errorCode: codeFilter } : {}),
          ...(contentFilter ? { contentId: Number(contentFilter) } : {}),
        }),
    }),
    [kind, offset, action, moduleFilter, codeFilter, contentFilter],
  );

  const changeKind = (next) => {
    if (next === kind) return;
    setKind(next);
    setOffset(0);
  };

  const applyErrorFilters = (ev) => {
    ev.preventDefault();
    setFilterError(null);
    const cid = contentDraft.trim();
    if (cid && !/^[1-9]\d{0,11}$/.test(cid)) {
      setFilterError('Content ID must be a positive integer.');
      return;
    }
    setModuleFilter(moduleDraft.trim());
    setCodeFilter(codeDraft.trim());
    setContentFilter(cid);
  };

  const clearFilters = () => {
    setAction('');
    setModuleDraft('');
    setCodeDraft('');
    setContentDraft('');
    setModuleFilter('');
    setCodeFilter('');
    setContentFilter('');
    setFilterError(null);
  };

  const filtersActive = kind === 'activity'
    ? Boolean(action)
    : Boolean(moduleFilter || codeFilter || contentFilter);

  const exportCsv = () => {
    const items = data?.items || [];
    if (items.length === 0) return;
    const stamp = new Date().toISOString().slice(0, 10);
    let csv;
    if (kind === 'activity') {
      const header = ['Timestamp', 'Action', 'Administrator', 'Admin Telegram ID', 'Target Type', 'Target ID'];
      const rows = items.map((item) => [
        item.createdAt || '',
        item.action || '',
        adminLabel(item.admin),
        item.admin?.telegramId || '',
        item.targetType || '',
        item.targetId || '',
      ]);
      csv = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
    } else {
      const header = ['Timestamp', 'Module', 'Error Code', 'Message (redacted)', 'Content ID'];
      const rows = items.map((item) => [
        item.createdAt || '',
        item.module || '',
        item.errorCode || '',
        item.errorMessage || '',
        item.contentId ?? '',
      ]);
      csv = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
    }
    const ok = downloadText(`linkflow-${kind}-logs-${stamp}.csv`, `\uFEFF${csv}`, 'text/csv;charset=utf-8');
    toast.push(ok ? `Exported ${items.length} row${items.length === 1 ? '' : 's'} from this page (already redacted).` : 'Could not export the logs.', ok ? 'success' : 'error');
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-[0.72rem] font-bold uppercase tracking-wider text-muted mb-1.5">Log type</div>
            <SegmentedControl
              options={[['activity', 'Activity logs'], ['error', 'Error logs']]}
              value={kind}
              onChange={changeKind}
              ariaLabel="Log type"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={exportCsv} disabled={!data || data.items.length === 0}>
              <DownloadIcon size={14} /> Export page (CSV)
            </Button>
            <Button size="sm" onClick={reload} loading={loading}>
              <RefreshIcon size={15} /> Refresh
            </Button>
          </div>
        </div>

        <p className="text-[0.76rem] text-muted mt-3">
          Logs are stored and returned already redacted — secrets, tokens and query-string values are never exposed.
        </p>

        {kind === 'activity' ? (
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <Field label="Action" htmlFor="log-action" hint="Filter by a specific recorded action.">
              <select
                id="log-action"
                className="select"
                value={action}
                onChange={(ev) => setAction(ev.target.value)}
              >
                <option value="">All actions</option>
                {ACTIVITY_ACTIONS.map((a) => <option key={a} value={a}>{actionLabel(a)}</option>)}
              </select>
            </Field>
            {filtersActive ? (
              <div>
                <Button size="sm" onClick={clearFilters}><XIcon size={14} /> Clear filter</Button>
              </div>
            ) : null}
          </div>
        ) : (
          <form className="mt-3" onSubmit={applyErrorFilters}>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <Field label="Module" htmlFor="log-module" hint="Exact module name, e.g. task.publishContent.">
                <input
                  id="log-module"
                  className="input mono"
                  type="text"
                  value={moduleDraft}
                  onChange={(ev) => setModuleDraft(ev.target.value)}
                  placeholder="endpoint.retryContent"
                  maxLength={100}
                  autoComplete="off"
                />
              </Field>
              <Field label="Error code" htmlFor="log-code" hint="Exact code, e.g. TELEGRAM_API_ERROR.">
                <input
                  id="log-code"
                  className="input mono"
                  type="text"
                  value={codeDraft}
                  onChange={(ev) => setCodeDraft(ev.target.value)}
                  placeholder="PROVIDER_NOT_APPROVED"
                  maxLength={64}
                  autoComplete="off"
                />
              </Field>
              <Field label="Content ID" htmlFor="log-content" hint="Optional positive integer.">
                <input
                  id="log-content"
                  className="input"
                  type="number"
                  min="1"
                  step="1"
                  value={contentDraft}
                  onChange={(ev) => setContentDraft(ev.target.value)}
                  placeholder="e.g. 12"
                />
              </Field>
            </div>
            {filterError ? (
              <div className="notice notice-danger mt-2" role="alert">
                <span style={{ marginTop: 2, flexShrink: 0 }}><AlertIcon size={16} /></span>
                <div>{filterError}</div>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-2 mt-3">
              <Button type="submit" variant="primary" size="sm"><SearchIcon size={14} /> Apply filters</Button>
              {filtersActive || moduleDraft || codeDraft || contentDraft ? (
                <Button size="sm" onClick={clearFilters}><XIcon size={14} /> Clear filters</Button>
              ) : null}
              <span className="text-xs text-muted ml-auto" aria-live="polite">
                {data ? `${data.total} row${data.total === 1 ? '' : 's'}` : ''}
              </span>
            </div>
          </form>
        )}
      </Card>

      {error && !data ? <ErrorState error={error} onRetry={reload} /> : null}

      {!data && loading ? (
        <Card aria-label="Loading logs">
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="space-y-1.5">
                <Skeleton style={{ width: '38%', height: 14 }} />
                <Skeleton style={{ width: '68%', height: 11 }} />
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {data ? (
        <>
          {error ? (
            <div className="notice notice-danger" role="alert">
              <div style={{ flex: 1 }}>Refresh failed: {error.message}</div>
              <Button size="sm" onClick={reload}>Retry</Button>
            </div>
          ) : null}

          {data.items.length === 0 ? (
            <Card>
              <EmptyState
                icon={kind === 'activity' ? <ListIcon size={22} /> : <AlertIcon size={22} />}
                title={filtersActive ? 'No log entries match your filters' : `No ${kind} logs yet`}
                message={filtersActive
                  ? 'Try clearing or changing the filters.'
                  : kind === 'activity'
                    ? 'Administrator and system actions appear here as they happen.'
                    : 'Errors are recorded here with secrets redacted. An empty list means no errors have been logged.'}
                action={filtersActive || (kind === 'error' && (moduleDraft || codeDraft || contentDraft)) ? <Button size="sm" onClick={clearFilters}>Clear filters</Button> : null}
              />
            </Card>
          ) : (
            <div className={`space-y-2.5 ${loading ? 'opacity-60' : ''}`} aria-busy={loading || undefined}>
              {/* Mobile cards */}
              <div className="space-y-2.5 md:hidden">
                {data.items.map((item) => (
                  <div key={item.id} className="glass p-3.5">
                    {kind === 'activity' ? (
                      <>
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[0.88rem] font-semibold">{actionLabel(item.action)}</span>
                          <time className="text-[0.68rem] text-muted whitespace-nowrap" dateTime={item.createdAt || undefined}>{formatDateTime(item.createdAt)}</time>
                        </div>
                        <div className="text-[0.74rem] text-muted mt-1">
                          {adminLabel(item.admin)}
                          {item.admin?.role ? ` · ${titleCase(item.admin.role)}` : ''}
                        </div>
                        {item.targetType ? (
                          <div className="text-[0.72rem] text-muted mt-0.5">
                            Target: {item.targetType}{item.targetId ? ` #${item.targetId}` : ''}
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <>
                        <div className="flex items-start justify-between gap-2 flex-wrap">
                          <Badge tone="danger">{item.errorCode}</Badge>
                          <time className="text-[0.68rem] text-muted whitespace-nowrap" dateTime={item.createdAt || undefined}>{formatDateTime(item.createdAt)}</time>
                        </div>
                        <div className="mono text-[0.72rem] text-muted mt-1.5">{item.module}</div>
                        {item.errorMessage ? <div className="text-[0.8rem] mt-1.5 prewrap">{item.errorMessage}</div> : null}
                        {item.contentId ? (
                          <a href={`#/content/${item.contentId}`} className="btn btn-ghost btn-sm mt-2.5">Content #{item.contentId}</a>
                        ) : null}
                      </>
                    )}
                  </div>
                ))}
              </div>

              {/* Desktop table */}
              <div className="hidden md:block glass p-3 sm:p-4">
                <div className="table-wrap">
                  {kind === 'activity' ? (
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Action</th>
                          <th>Administrator</th>
                          <th>Target</th>
                          <th>Timestamp</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.items.map((item) => (
                          <tr key={item.id}>
                            <td>
                              <div className="font-semibold text-[0.84rem]">{actionLabel(item.action)}</div>
                              <div className="mono text-[0.68rem] text-muted">{item.action}</div>
                            </td>
                            <td className="text-xs">
                              {adminLabel(item.admin)}
                              {item.admin?.role ? <div className="text-[0.68rem] text-muted">{titleCase(item.admin.role)}</div> : null}
                            </td>
                            <td className="text-xs">
                              {item.targetType ? (
                                <>
                                  <span>{item.targetType}</span>
                                  {item.targetId ? <div className="mono text-[0.68rem] text-muted">{item.targetId}</div> : null}
                                </>
                              ) : <span className="text-muted">—</span>}
                            </td>
                            <td className="text-xs text-muted whitespace-nowrap">{formatDateTime(item.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <table className="data-table" style={{ minWidth: 720 }}>
                      <thead>
                        <tr>
                          <th>Error code</th>
                          <th>Module</th>
                          <th>Message (redacted)</th>
                          <th>Content</th>
                          <th>Timestamp</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.items.map((item) => (
                          <tr key={item.id}>
                            <td><Badge tone="danger">{item.errorCode}</Badge></td>
                            <td className="mono text-[0.74rem]">{item.module}</td>
                            <td style={{ maxWidth: 320 }}>
                              {item.errorMessage
                                ? <span className="text-[0.78rem] prewrap">{item.errorMessage}</span>
                                : <span className="text-xs text-muted">—</span>}
                            </td>
                            <td className="text-xs">
                              {item.contentId
                                ? <a href={`#/content/${item.contentId}`} className="link">#{item.contentId}</a>
                                : <span className="text-muted">—</span>}
                            </td>
                            <td className="text-xs text-muted whitespace-nowrap">{formatDateTime(item.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              <Pagination total={data.total} limit={data.limit} offset={data.offset} onChange={setOffset} disabled={loading} />
            </div>
          )}

          {kind === 'error' && !filtersActive ? (
            <Notice tone="info">
              Showing the newest error entries first. Filter by module, error code or content ID to narrow results.
            </Notice>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
