import { useEffect, useState } from 'react';
import { callEndpoint } from '../lib/api.js';
import { useAsync } from '../lib/hooks.js';
import {
  Button, Card, EmptyState, ErrorState, Field, Pagination, Skeleton, StatusBadge,
} from '../components/ui.jsx';
import { FileTextIcon, ImageIcon, SearchIcon, VideoIcon, XIcon } from '../components/Icons.jsx';
import {
  CONTENT_STATUS_OPTIONS, contentStatusTone, contentTypeLabel, formatDateTime, titleCase,
} from '../lib/format.js';

const PAGE_SIZE = 25;
const CONTENT_TYPE_OPTIONS = [['', 'All types'], ['website', 'Website'], ['video', 'Video']];

function MediaGlyph({ item }) {
  if (item.mediaType === 'photo') return <ImageIcon size={18} />;
  if (item.mediaType === 'video' || item.contentType === 'video') return <VideoIcon size={18} />;
  return <FileTextIcon size={18} />;
}

export default function ContentList() {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [contentType, setContentType] = useState('');
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    setOffset(0);
  }, [search, status, contentType]);

  const { data, loading, error, reload } = useAsync(
    () => callEndpoint('getContent', {
      search: search || undefined,
      status: status || undefined,
      contentType: contentType || undefined,
      limit: PAGE_SIZE,
      offset,
    }),
    [search, status, contentType, offset],
  );

  const filtersActive = Boolean(search || status || contentType);
  const clearFilters = () => {
    setSearchInput('');
    setSearch('');
    setStatus('');
    setContentType('');
  };

  return (
    <div className="space-y-4">
      <Card>
        <form
          className="form-grid"
          onSubmit={(ev) => {
            ev.preventDefault();
            setSearch(searchInput.trim());
          }}
          role="search"
        >
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <Field label="Search content" htmlFor="content-search" className="md:col-span-2">
              <div className="relative">
                <input
                  id="content-search"
                  className="input"
                  style={{ paddingLeft: '2.1rem' }}
                  type="search"
                  value={searchInput}
                  onChange={(ev) => setSearchInput(ev.target.value)}
                  placeholder="Title, description or URL"
                  maxLength={100}
                  autoComplete="off"
                />
                <span style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--muted)', pointerEvents: 'none' }}>
                  <SearchIcon size={15} />
                </span>
              </div>
            </Field>
            <Field label="Processing status" htmlFor="content-status">
              <select id="content-status" className="select" value={status} onChange={(ev) => setStatus(ev.target.value)}>
                <option value="">All statuses</option>
                {CONTENT_STATUS_OPTIONS.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
              </select>
            </Field>
            <Field label="Content type" htmlFor="content-type">
              <select id="content-type" className="select" value={contentType} onChange={(ev) => setContentType(ev.target.value)}>
                {CONTENT_TYPE_OPTIONS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
              </select>
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" size="sm">
              <SearchIcon size={15} /> Apply search
            </Button>
            {filtersActive ? (
              <Button size="sm" onClick={clearFilters}>
                <XIcon size={14} /> Clear filters
              </Button>
            ) : null}
            <span className="text-xs text-muted ml-auto" aria-live="polite">
              {data ? `${data.total} item${data.total === 1 ? '' : 's'}` : ''}
            </span>
          </div>
        </form>
      </Card>

      {error && !data ? <ErrorState error={error} onRetry={reload} /> : null}

      {!data && loading ? (
        <Card aria-label="Loading content">
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3">
                <Skeleton style={{ width: 40, height: 40, borderRadius: 12, flexShrink: 0 }} />
                <div className="flex-1 space-y-1.5">
                  <Skeleton style={{ width: '55%', height: 13 }} />
                  <Skeleton style={{ width: '35%', height: 10 }} />
                </div>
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

          {/* Mobile cards */}
          <div className={`space-y-2.5 md:hidden ${loading ? 'opacity-60' : ''}`} aria-busy={loading || undefined}>
            {data.items.length === 0 ? (
              <Card>
                <EmptyState
                  icon={<FileTextIcon size={22} />}
                  title={filtersActive ? 'No content matches your filters' : 'No content yet'}
                  message={filtersActive
                    ? 'Try clearing the search or choosing a different status.'
                    : 'Submit a post with Title:, Description: and URL: in the configured source group.'}
                  action={filtersActive ? <Button size="sm" onClick={clearFilters}>Clear filters</Button> : null}
                />
              </Card>
            ) : data.items.map((item) => (
              <a key={item.id} href={`#/content/${item.id}`} className="glass p-3 flex items-start gap-3 block" style={{ textDecoration: 'none', color: 'inherit' }}>
                <span className="media-thumb"><MediaGlyph item={item} /></span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className="flex items-start justify-between gap-2">
                    <span className="font-semibold text-[0.9rem] leading-snug" style={{ wordBreak: 'break-word' }}>{item.title}</span>
                    <StatusBadge status={item.processingStatus} kind="content" />
                  </span>
                  <span className="block text-[0.72rem] text-muted mt-1">
                    {contentTypeLabel(item.contentType)} · {formatDateTime(item.createdAt)}
                  </span>
                  <span className="block text-[0.72rem] text-muted truncate mt-0.5">{item.originalUrl}</span>
                  {item.shortUrl ? <span className="block text-[0.72rem] text-accent truncate mt-0.5 mono">{item.shortUrl}</span> : null}
                  {item.lastError ? (
                    <span className="block text-[0.72rem] text-danger mt-1" style={{ wordBreak: 'break-word' }}>{item.lastError}</span>
                  ) : null}
                </span>
              </a>
            ))}
          </div>

          {/* Desktop table */}
          <div className={`hidden md:block glass p-3 sm:p-4 ${loading ? 'opacity-60' : ''}`} aria-busy={loading || undefined}>
            {data.items.length === 0 ? (
              <EmptyState
                icon={<FileTextIcon size={22} />}
                title={filtersActive ? 'No content matches your filters' : 'No content yet'}
                message={filtersActive
                  ? 'Try clearing the search or choosing a different status.'
                  : 'Submit a post with Title:, Description: and URL: in the configured source group.'}
                action={filtersActive ? <Button size="sm" onClick={clearFilters}>Clear filters</Button> : null}
              />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th aria-label="Media" />
                      <th>Title &amp; URL</th>
                      <th>Type</th>
                      <th>Status</th>
                      <th>Publication</th>
                      <th>Received</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((item) => (
                      <tr key={item.id}>
                        <td style={{ width: 54 }}><span className="media-thumb" style={{ width: 38, height: 38 }}><MediaGlyph item={item} /></span></td>
                        <td style={{ maxWidth: 320 }}>
                          <div className="font-semibold text-[0.86rem]" style={{ wordBreak: 'break-word' }}>{item.title}</div>
                          <div className="text-[0.72rem] text-muted truncate" title={item.originalUrl}>{item.originalUrl}</div>
                          {item.shortUrl ? <div className="text-[0.72rem] text-accent mono truncate" title={item.shortUrl}>{item.shortUrl}</div> : null}
                        </td>
                        <td className="text-xs whitespace-nowrap">{contentTypeLabel(item.contentType)}</td>
                        <td>
                          <StatusBadge status={item.processingStatus} kind="content" />
                          {item.lastError ? <div className="text-[0.68rem] text-danger mt-1" style={{ maxWidth: 180, wordBreak: 'break-word' }}>{item.lastError}</div> : null}
                        </td>
                        <td>
                          {item.publicationStatus
                            ? <StatusBadge status={item.publicationStatus} kind="publication" />
                            : <span className="text-xs text-muted">—</span>}
                        </td>
                        <td className="text-xs text-muted whitespace-nowrap">{formatDateTime(item.createdAt)}</td>
                        <td>
                          <a href={`#/content/${item.id}`} className="btn btn-ghost btn-sm">Details</a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <Pagination total={data.total} limit={data.limit} offset={data.offset} onChange={setOffset} disabled={loading} />
        </>
      ) : null}
    </div>
  );
}
