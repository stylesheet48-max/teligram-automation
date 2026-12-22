import { useEffect, useState } from 'react';
import { callEndpoint } from '../lib/api.js';
import { useAsync } from '../lib/hooks.js';
import { useTheme } from '../lib/theme.jsx';
import {
  AlertIcon, CheckIcon, ListIcon, MoonIcon, PlugIcon, RefreshIcon,
  SendIcon, ShieldIcon, SunIcon, UsersIcon,
} from '../components/Icons.jsx';
import {
  Badge, Button, Card, ErrorState, Field, Notice, SegmentedControl, Skeleton, useToast,
} from '../components/ui.jsx';
import { formatDateTime, titleCase } from '../lib/format.js';

const MORE_PAGES = [
  { href: '#/publishing', title: 'Publishing Manager', description: 'Automation control, destination channel and publication history', icon: SendIcon },
  { href: '#/groups', title: 'Telegram Groups', description: 'Source intake and destination publishing configuration', icon: UsersIcon },
  { href: '#/providers', title: 'Provider Management', description: 'Provider metadata, adapters and fail-closed eligibility', icon: PlugIcon },
  { href: '#/logs?kind=activity', title: 'Activity Logs', description: 'Redacted audit trail of administrator and system actions', icon: ListIcon },
  { href: '#/logs?kind=error', title: 'Error Logs', description: 'Redacted error diagnostics with module, code and content filters', icon: AlertIcon },
  { href: '#/security', title: 'Security', description: 'Session status, access model and security controls', icon: ShieldIcon },
  { href: '#/admins', title: 'Admin Management', description: 'Owner-only administrator access and role management', icon: UsersIcon, ownerOnly: true },
];

function ReadOnlyRow({ label, children, hint = null }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2.5" style={{ borderBottom: '1px solid var(--border)' }}>
      <div style={{ minWidth: 0 }}>
        <div className="text-sm font-semibold">{label}</div>
        {hint ? <div className="text-xs text-muted mt-0.5">{hint}</div> : null}
      </div>
      <div className="text-sm text-right flex-shrink-0">{children}</div>
    </div>
  );
}

export default function Settings({ viewer }) {
  const toast = useToast();
  const { theme, setTheme } = useTheme();
  const isOwner = Boolean(viewer?.isOwner);
  const morePages = MORE_PAGES.filter((page) => !page.ownerOnly || isOwner);
  const { data, loading, error, reload } = useAsync(() => callEndpoint('getSettings', {}), []);

  const [notifyOnFailure, setNotifyOnFailure] = useState(true);
  const [allowHttpUrls, setAllowHttpUrls] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);

  useEffect(() => {
    if (!data?.settings) return;
    setNotifyOnFailure(data.settings.notifyOnFailure !== false);
    setAllowHttpUrls(data.settings.allowHttpUrls === true);
  }, [data]);

  const serverSettings = data?.settings;
  const dirty = Boolean(serverSettings) && (
    notifyOnFailure !== (serverSettings.notifyOnFailure !== false)
    || allowHttpUrls !== (serverSettings.allowHttpUrls === true)
  );
  const system = data?.system;
  const currentViewer = data?.viewer || viewer;

  const save = async (ev) => {
    ev.preventDefault();
    setSaveError(null);
    setSaving(true);
    try {
      const payload = {};
      if (notifyOnFailure !== (serverSettings.notifyOnFailure !== false)) payload.notifyOnFailure = notifyOnFailure;
      if (allowHttpUrls !== (serverSettings.allowHttpUrls === true)) payload.allowHttpUrls = allowHttpUrls;
      const result = await callEndpoint('saveSettings', payload);
      const count = Array.isArray(result.changed) ? result.changed.length : 0;
      const dispatched = result.dispatchedPendingContent || 0;
      toast.push(
        count === 0 && dispatched === 0
          ? 'No changes to save.'
          : `Settings saved${count > 0 ? ` (${count} updated)` : ''}${dispatched > 0 ? ` · ${dispatched} waiting item${dispatched === 1 ? '' : 's'} re-queued` : ''}.`,
        'success',
      );
      await reload();
    } catch (err) {
      setSaveError(err.message || 'Settings could not be saved.');
      toast.push(err.message || 'Settings could not be saved.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">
          Signed in as {currentViewer?.username ? `@${currentViewer.username}` : `ID ${currentViewer?.telegramId}`}
          {currentViewer?.isOwner ? ' · Owner' : ' · Administrator'}
        </p>
        <Button size="sm" onClick={reload} loading={loading}>
          <RefreshIcon size={15} /> Refresh
        </Button>
      </div>

      {error && !data ? <ErrorState error={error} onRetry={reload} /> : null}

      {!data && loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4" aria-label="Loading settings">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="glass p-4 space-y-3">
              <Skeleton style={{ width: '40%', height: 15 }} />
              <Skeleton style={{ width: '72%', height: 11 }} />
              <Skeleton style={{ height: 42, borderRadius: 12 }} />
            </div>
          ))}
        </div>
      ) : null}

      {data ? (
        <>
          {error ? (
            <div className="notice notice-danger" role="alert">
              <div style={{ flex: 1 }}>Refresh failed: {error.message}</div>
              <Button size="sm" onClick={reload}>Retry</Button>
            </div>
          ) : null}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Theme */}
            <Card
              title="Appearance"
              subtitle="Theme preference is stored on this device"
              actions={<Badge tone="info">{theme === 'dark' ? 'Dark Glass' : 'Light Glass'}</Badge>}
            >
              <div className="flex items-center gap-3 mb-3">
                <span className="media-thumb" style={{ width: 40, height: 40 }}>
                  {theme === 'dark' ? <MoonIcon size={19} /> : <SunIcon size={19} />}
                </span>
                <div className="text-[0.82rem] text-muted">
                  Premium Light Glass is the default. Dark Glass is optional and switches instantly across every screen.
                </div>
              </div>
              <SegmentedControl
                options={[['light', 'Light Glass'], ['dark', 'Dark Glass']]}
                value={theme}
                onChange={setTheme}
                ariaLabel="Dashboard theme"
              />
              <p className="text-[0.72rem] text-muted mt-3">
                Respects the device&apos;s reduced-motion setting and adapts to 360px+ screens.
              </p>
            </Card>

            {/* Preferences form */}
            <Card
              title="Notifications & non-secret configuration"
              subtitle={isOwner ? 'Owner-only settings, validated by the backend' : 'Read-only for administrators'}
            >
              {isOwner ? (
                <form onSubmit={save}>
                  <div className="flex items-start justify-between gap-3 py-2.5" style={{ borderBottom: '1px solid var(--border)' }}>
                    <div style={{ minWidth: 0 }}>
                      <div className="text-sm font-semibold">Notify admins on terminal failure</div>
                      <div className="text-xs text-muted mt-0.5">
                        Sends a redacted notice to the active source group when a publication or processing task fails permanently.
                      </div>
                    </div>
                    <button
                      type="button"
                      className="switch"
                      role="switch"
                      aria-checked={notifyOnFailure ? 'true' : 'false'}
                      aria-label="Notify admins on terminal failure"
                      disabled={saving}
                      onClick={() => setNotifyOnFailure((v) => !v)}
                    />
                  </div>
                  <div className="flex items-start justify-between gap-3 py-2.5" style={{ borderBottom: '1px solid var(--border)' }}>
                    <div style={{ minWidth: 0 }}>
                      <div className="text-sm font-semibold">Allow insecure http:// URLs</div>
                      <div className="text-xs text-muted mt-0.5">
                        Off by default. When off, submissions must use https:// links. Turning this on reduces link safety and is not recommended.
                      </div>
                    </div>
                    <button
                      type="button"
                      className="switch"
                      role="switch"
                      aria-checked={allowHttpUrls ? 'true' : 'false'}
                      aria-label="Allow insecure http URLs"
                      disabled={saving}
                      onClick={() => setAllowHttpUrls((v) => !v)}
                    />
                  </div>
                  {allowHttpUrls ? (
                    <div className="mt-3">
                      <Notice tone="warning">
                        http:// links will be accepted while this is on. Prefer https:// only for public traffic.
                      </Notice>
                    </div>
                  ) : null}
                  {saveError ? (
                    <div className="notice notice-danger mt-3" role="alert">
                      <span style={{ marginTop: 2, flexShrink: 0 }}><AlertIcon size={16} /></span>
                      <div style={{ minWidth: 0 }}>{saveError}</div>
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2 mt-3">
                    <Button type="submit" variant="primary" size="sm" loading={saving} disabled={!dirty}>
                      <CheckIcon size={14} /> Save preferences
                    </Button>
                    {dirty ? (
                      <Button
                        size="sm"
                        onClick={() => {
                          setNotifyOnFailure(serverSettings.notifyOnFailure !== false);
                          setAllowHttpUrls(serverSettings.allowHttpUrls === true);
                          setSaveError(null);
                        }}
                        disabled={saving}
                      >
                        Discard changes
                      </Button>
                    ) : (
                      <span className="text-[0.72rem] text-muted">All changes saved.</span>
                    )}
                  </div>
                </form>
              ) : (
                <>
                  <ReadOnlyRow label="Notify admins on terminal failure" hint="Redacted notice to the active source group.">
                    <Badge tone={serverSettings.notifyOnFailure !== false ? 'success' : 'muted'}>
                      {serverSettings.notifyOnFailure !== false ? 'On' : 'Off'}
                    </Badge>
                  </ReadOnlyRow>
                  <ReadOnlyRow label="Allow insecure http:// URLs" hint="https:// is required when off.">
                    <Badge tone={serverSettings.allowHttpUrls ? 'warning' : 'success'}>
                      {serverSettings.allowHttpUrls ? 'Allowed' : 'Blocked'}
                    </Badge>
                  </ReadOnlyRow>
                  <p className="text-[0.74rem] text-muted mt-3">Only the owner can change these settings.</p>
                </>
              )}
            </Card>

            {/* Workspace configuration summary */}
            <Card
              title="Workspace configuration"
              subtitle="Current non-secret pipeline settings"
              actions={<a href="#/publishing" className="btn btn-ghost btn-sm">Publishing</a>}
            >
              <ReadOnlyRow label="Automation" hint="Pause or resume from Publishing.">
                <Badge tone={serverSettings.automationPaused ? 'warning' : 'success'}>
                  {serverSettings.automationPaused ? 'Paused' : 'Running'}
                </Badge>
              </ReadOnlyRow>
              <ReadOnlyRow label="Provider selection mode" hint="Managed under Providers.">
                <Badge tone="info">{titleCase(serverSettings.providerSelectionMode)}</Badge>
              </ReadOnlyRow>
              <ReadOnlyRow label="Default provider" hint="Used when selection mode requires it.">
                <span className="text-[0.82rem] font-semibold">
                  {serverSettings.defaultProviderId ? `Provider #${serverSettings.defaultProviderId}` : 'None'}
                </span>
              </ReadOnlyRow>
              <ReadOnlyRow label="First-owner initialization" hint="Requires a server-configured initial owner Telegram ID and an empty admin list.">
                <Badge tone={system?.ownerInitializationConfigured ? 'info' : 'muted'}>
                  {system?.ownerInitializationConfigured ? 'Configured' : 'Disabled'}
                </Badge>
              </ReadOnlyRow>
              <div className="mt-3">
                <a href="#/providers" className="btn btn-ghost btn-sm"><PlugIcon size={14} /> Open Providers</a>
              </div>
            </Card>

            {/* System / security status */}
            <Card
              title="System & security status"
              subtitle="Platform capabilities verified from the generated SDK"
              actions={<a href="#/security" className="btn btn-ghost btn-sm"><ShieldIcon size={14} /> Security</a>}
            >
              {system ? (
                <>
                  <ReadOnlyRow label="Secure credential storage" hint="Required before any provider can be activated.">
                    <Badge tone={system.secureCredentialStorage ? 'success' : 'warning'}>
                      {system.secureCredentialStorage ? 'Available' : 'Not available'}
                    </Badge>
                  </ReadOnlyRow>
                  <ReadOnlyRow label="Provider activation available" hint="Fail-closed until adapters and credentials are verified.">
                    <Badge tone={system.providerActivationAvailable ? 'success' : 'warning'}>
                      {system.providerActivationAvailable ? 'Available' : 'Not available'}
                    </Badge>
                  </ReadOnlyRow>
                  <ReadOnlyRow label="Page size limits" hint="Default and maximum rows per paginated request.">
                    <span className="text-[0.82rem]">
                      {(system.limits?.defaultPageSize ?? 25)} default · {(system.limits?.maxPageSize ?? 100)} max
                    </span>
                  </ReadOnlyRow>
                  <ReadOnlyRow label="Timezone">
                    <span className="text-[0.82rem]">{system.timezone || 'UTC'}</span>
                  </ReadOnlyRow>
                  <ReadOnlyRow label="Data backup / export" hint="No platform backup API is documented for this app.">
                    <Badge tone="muted">Not available</Badge>
                  </ReadOnlyRow>
                  <div className="mt-3 text-[0.74rem] text-muted">{system.ownerInitializationNote}</div>
                  <div className="text-[0.68rem] text-muted mt-2">Snapshot generated {formatDateTime(data.generatedAt)}</div>
                </>
              ) : (
                <div className="text-sm text-muted">System information is not available.</div>
              )}
            </Card>
          </div>

          {/* More pages (secondary navigation on mobile) */}
          <Card title="More pages" subtitle="Secondary screens, also reachable from the desktop sidebar">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {morePages.map((page) => (
                <a
                  key={page.href}
                  href={page.href}
                  className="rounded-xl p-3 flex items-start gap-3 hover-lift"
                  style={{ background: 'var(--surface-soft)', border: '1px solid var(--border)', textDecoration: 'none', color: 'inherit' }}
                >
                  <span className="media-thumb" style={{ width: 38, height: 38 }}><page.icon size={18} /></span>
                  <span style={{ minWidth: 0 }}>
                    <span className="block text-[0.86rem] font-semibold">{page.title}</span>
                    <span className="block text-[0.72rem] text-muted mt-0.5">{page.description}</span>
                  </span>
                </a>
              ))}
            </div>
          </Card>

          {!isOwner ? (
            <Notice tone="info">
              Critical controls — group configuration, provider activation, automation pause/resume, settings changes and
              administrator management — are owner-only and enforced by the backend.
            </Notice>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
