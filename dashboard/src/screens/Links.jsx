import { useEffect, useState } from 'react';
import { callEndpoint, openExternal } from '../lib/api.js';
import { useAsync } from '../lib/hooks.js';
import {
  Badge, Button, Card, EmptyState, ErrorState, Field, Pagination, Skeleton,
} from '../components/ui.jsx';
import { ExternalIcon, LinkIcon, SearchIcon, XIcon } from '../components/Icons.jsx';
import { CopyButton } from '../components/ui.jsx';
import { formatDateTime, titleCase } from '../lib/format.js';

const PAGE_SIZE = 25;
const LINK_STATUSES = [['', 'All statuses'], ['active', 'Active'], ['inactive', 'Inactive']];

export default function Links() {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [providerId, setProviderId] = useState('');
  const [offset, setOffset] = useState(0);

  useEffect(() => { setOffset(0); }, [search, status, providerId]);

  const providersState = useAsync(() => callEndpoint('getProviders', {}), []);
  const { data, loading, error, reload } = useAsync(
    () => callEndpoint('getLinks', {
      search: search || undefined,
      status: status || undefined,
      providerId: providerId || undefined,
      limit: PAGE_SIZE,
      offset,
    }),
    [search, status, providerId, offset],
  );

  const providerOptions = providersState.data?.providers || [];
  const filtersActive = Boolean(search || status || providerId);
  const clearFilters = () => {
    setSearchInput('');
    setSearch('');
    setStatus('');
    setProviderId('');
  };

  return (
    <div className="space-y-4">
      <Card>
        <form
          className="form-grid"
          role="search"
          onSubmit={(ev) => {
            ev.preventDefault();
            setSearch(searchInput.trim());
          }}
        >
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <Field label="Search links" htmlFor="links-search" className="md:col-span-2">
              <div className="relative">
                <input
                  id="links-search"
                  className="input"
                  style={{ paddingLeft: '2.1rem' }}
                  type="search"
                  value={searchInput}
                  onChange={(ev) => setSearchInput(ev.target.value)}
                  placeholder="Short or original URL"
                  maxLength={100}
                  autoComplete="off"
                />
                <span style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--muted)', pointerEvents: 'none' }}>
                  <SearchIcon size={15} />
                </span>
              </div>
            </Field>
            <Field label="Link status" htmlFor="links-status">
              <select id="links-status" className="select" value={status} onChange={(ev) => setStatus(ev.target.value)}>
                {LINK_STATUSES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
              </select>
            </Field>
            <Field label="Provider" htmlFor="links-provider">
              <select id="links-provider" className="select" value={providerId} onChange={(ev) => setProviderId(ev.target.value)} disabled={!providerOptions.length}>
                <option value="">All providers</option>
                {providerOptions.map((p) => <option key={p.id} value={String(p.id)}>{p.providerName}</option>)}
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
              {data ? `${data.total} link${data.total === 1 ? '' : 's'}` : ''}
            </span>
          </div>
        </form>
      </Card>

      {error && !data ? <ErrorState error={error} onRetry={reload} /> : null}

      {!data && loading ? (
        <Card aria-label="Loading links">
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="space-y-1.5">
                <Skeleton style={{ width: '45%', height: 15 }} />
                <Skeleton style={{ width: '70%', height: 11 }} />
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
                icon={<LinkIcon size={22} />}
                title={filtersActive ? 'No links match your filters' : 'No short links yet'}
                message={filtersActive
                  ? 'Try a different search term, status or provider.'
                  : 'Short links appear here once a verified provider generates them for processed content. Providers remain disabled until verified.'}
                action={filtersActive ? <Button size="sm" onClick={clearFilters}>Clear filters</Button> : null}
              />
            </Card>
          ) : (
            <>
              {/* Mobile cards */}
              <div className={`space-y-2.5 md:hidden ${loading ? 'opacity-60' : ''}`} aria-busy={loading || undefined}>
                {data.items.map((link) => (
                  <div key={link.id} className="glass p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <a
                        href={link.shortUrl}
                        onClick={(ev) => { ev.preventDefault(); openExternal(link.shortUrl); }}
                        className="mono text-[0.86rem] font-bold text-accent"
                        style={{ wordBreak: 'break-all' }}
                      >
                        {link.shortUrl}
                      </a>
                      <Badge tone={link.status === 'active' ? 'success' : 'muted'}>{titleCase(link.status)}</Badge>
                    </div>
                    <div className="text-[0.74rem] text-muted mt-1.5" style={{ wordBreak: 'break-word' }}>
                      <span className="font-semibold">Original:</span> {link.originalUrl}
                    </div>
                    <div className="text-[0.72rem] text-muted mt-1">
                      {link.providerName || `Provider #${link.providerId}`} · {formatDateTime(link.createdAt)}
                      {link.contentTitle ? ` · ${link.contentTitle}` : ''}
                    </div>
                    <div className="flex flex-wrap gap-2 mt-2.5">
                      <CopyButton text={link.shortUrl} label="Copy link" />
                      <Button size="sm" onClick={() => openExternal(link.shortUrl)}>
                        <ExternalIcon size={14} /> Open
                      </Button>
                      {link.contentId ? <a href={`#/content/${link.contentId}`} className="btn btn-ghost btn-sm">Content</a> : null}
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop table */}
              <div className={`hidden md:block glass p-3 sm:p-4 ${loading ? 'opacity-60' : ''}`} aria-busy={loading || undefined}>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Short URL</th>
                        <th>Original URL</th>
                        <th>Provider</th>
                        <th>Status</th>
                        <th>Created</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((link) => (
                        <tr key={link.id}>
                          <td style={{ maxWidth: 230 }}>
                            <a
                              href={link.shortUrl}
                              onClick={(ev) => { ev.preventDefault(); openExternal(link.shortUrl); }}
                              className="link mono text-[0.8rem]"
                            >
                              {link.shortUrl}
                            </a>
                            {link.contentTitle ? (
                              <div className="text-[0.7rem] text-muted mt-0.5 truncate" title={link.contentTitle}>
                                <a href={`#/content/${link.contentId}`} className="link" style={{ color: 'inherit' }}>{link.contentTitle}</a>
                              </div>
                            ) : null}
                          </td>
                          <td style={{ maxWidth: 260 }}>
                            <div className="text-[0.78rem] text-muted" style={{ wordBreak: 'break-all' }}>{link.originalUrl}</div>
                          </td>
                          <td className="text-xs whitespace-nowrap">{link.providerName || `#${link.providerId}`}</td>
                          <td><Badge tone={link.status === 'active' ? 'success' : 'muted'}>{titleCase(link.status)}</Badge></td>
                          <td className="text-xs text-muted whitespace-nowrap">{formatDateTime(link.createdAt)}</td>
                          <td>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <CopyButton text={link.shortUrl} label="Copy" />
                              <Button size="sm" onClick={() => openExternal(link.shortUrl)} aria-label="Open short link in a new context">
                                <ExternalIcon size={14} /> Open
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <Pagination total={data.total} limit={data.limit} offset={data.offset} onChange={setOffset} disabled={loading} />
            </>
          )}
        </>
      ) : null}
    </div>
  );
}
