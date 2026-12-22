import { useState } from 'react';
import { callEndpoint } from './lib/api.js';
import { useAsync, useHashRoute } from './lib/hooks.js';
import { ThemeProvider } from './lib/theme.jsx';
import { Button, ErrorState, PageLoading, ToastProvider } from './components/ui.jsx';
import Layout from './components/Layout.jsx';
import Overview from './screens/Overview.jsx';
import ContentList from './screens/ContentList.jsx';
import ContentDetails from './screens/ContentDetails.jsx';
import Links from './screens/Links.jsx';
import Publishing from './screens/Publishing.jsx';
import Analytics from './screens/Analytics.jsx';
import Providers from './screens/Providers.jsx';
import Groups from './screens/Groups.jsx';
import Logs from './screens/Logs.jsx';
import Settings from './screens/Settings.jsx';
import Security from './screens/Security.jsx';
import NotFound from './screens/NotFound.jsx';

function Gate({ error, onRetry }) {
  const code = error?.code || 'AUTH_REQUIRED';
  const bridgeMissing = code === 'BRIDGE_UNAVAILABLE';
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupError, setSetupError] = useState(null);
  const canInitialize = !bridgeMissing && code === 'ADMIN_ONLY';

  async function initializeOwner() {
    if (setupBusy) return;
    setSetupBusy(true);
    setSetupError(null);
    try {
      await callEndpoint('initializeOwner', {});
      onRetry();
    } catch (err) {
      setSetupError(err?.message || 'First-owner initialization failed.');
    } finally {
      setSetupBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-5">
      <div className="glass-strong w-full p-6 sm:p-8 text-center" style={{ maxWidth: 440 }}>
        <span className="avatar-badge mx-auto" style={{ width: 54, height: 54, fontSize: '1.2rem', borderRadius: 16 }}>LF</span>
        <h1 className="text-xl font-extrabold mt-4 gradient-text">LinkFlow Admin</h1>
        <p className="text-sm text-muted mt-2">
          {bridgeMissing
            ? 'This dashboard only works inside Telegram. Open it from the LinkFlow bot’s dashboard button so Telegram can verify your session.'
            : 'You need to be an active LinkFlow administrator to open this dashboard.'}
        </p>
        <div className="notice notice-danger mt-4 text-left" role="alert">
          <div style={{ minWidth: 0 }}>
            <div className="font-semibold text-[0.84rem]" style={{ wordBreak: 'break-word' }}>
              {error?.message || 'A verified Telegram Mini App session is required.'}
            </div>
            <div className="text-xs text-muted mono mt-1">{code}</div>
          </div>
        </div>
        {setupError ? (
          <div className="notice notice-warning mt-3 text-left" role="status">
            <div style={{ minWidth: 0 }} className="text-[0.82rem]">{setupError}</div>
          </div>
        ) : null}
        <div className="mt-5 flex flex-col gap-2">
          <Button variant="primary" onClick={onRetry}>Try again</Button>
          {canInitialize ? (
            <Button variant="ghost" loading={setupBusy} disabled={setupBusy} onClick={initializeOwner}>
              Initialize owner
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-muted mt-4">
          First-owner setup is disabled by default and only works for the Telegram account configured as the initial owner
          server-side while no administrator exists. Ask an owner to add your Telegram ID under Security &amp; Admins.
        </p>
      </div>
    </div>
  );
}

function resolveRoute(route, viewer) {
  const root = route[0] || '';
  const second = route[1] || '';
  let title = 'Overview';
  let subtitle = 'Command center for LinkFlow';
  let element = <Overview viewer={viewer} />;

  if (root === 'content' && second) {
    title = 'Content Details';
    subtitle = 'Media, links, timeline and safe recovery';
    element = <ContentDetails contentId={second} />;
  } else if (root === 'content') {
    title = 'Content Manager';
    subtitle = 'Every submission received from the source group';
    element = <ContentList />;
  } else if (root === 'links') {
    title = 'Link Manager';
    subtitle = 'Generated short links, providers and copy/open actions';
    element = <Links />;
  } else if (root === 'publishing') {
    title = 'Publishing Manager';
    subtitle = 'Automation control, destination channel and publication history';
    element = <Publishing viewer={viewer} />;
  } else if (root === 'analytics') {
    title = 'Earnings & Analytics';
    subtitle = 'Verified activity and provider-reported metrics only';
    element = <Analytics />;
  } else if (root === 'providers') {
    title = 'Provider Management';
    subtitle = 'Fail-closed configuration — providers stay disabled until verified';
    element = <Providers viewer={viewer} />;
  } else if (root === 'groups') {
    title = 'Telegram Groups';
    subtitle = 'Source intake and destination publishing configuration';
    element = <Groups viewer={viewer} />;
  } else if (root === 'logs') {
    let errorMode = false;
    try {
      const hash = typeof window !== 'undefined' ? window.location.hash || '' : '';
      const queryIndex = hash.indexOf('?');
      if (queryIndex !== -1) errorMode = new URLSearchParams(hash.slice(queryIndex + 1)).get('kind') === 'error';
    } catch {
      errorMode = false;
    }
    title = errorMode ? 'Error Logs' : 'Activity Logs';
    subtitle = errorMode
      ? 'Redacted error diagnostics with module, code and content filters'
      : 'Audit trail of administrator and system actions';
    element = <Logs />;
  } else if (root === 'security') {
    title = 'Security';
    subtitle = 'Access model, session status and security controls';
    element = <Security viewer={viewer} />;
  } else if (root === 'admins') {
    title = 'Admin Management';
    subtitle = 'Owner-only administrator access and role management';
    element = <Security viewer={viewer} />;
  } else if (root === 'settings') {
    title = 'Settings';
    subtitle = 'Preferences, non-secret configuration and system status';
    element = <Settings viewer={viewer} />;
  } else if (root) {
    title = 'Page not found';
    subtitle = '';
    element = <NotFound />;
  }

  return { title, subtitle, element };
}

function AppInner() {
  const route = useHashRoute();
  const session = useAsync(() => callEndpoint('getSettings', {}), []);

  if (session.loading && !session.data && !session.error) {
    return (
      <div className="min-h-screen flex items-center justify-center p-5">
        <div className="glass w-full p-6 text-center" style={{ maxWidth: 380 }}>
          <span className="avatar-badge mx-auto" style={{ width: 50, height: 50, fontSize: '1.1rem', borderRadius: 15 }}>LF</span>
          <div className="mt-4"><PageLoading label="Verifying your administrator session…" /></div>
        </div>
      </div>
    );
  }

  if (!session.data) {
    if (session.error) return <Gate error={session.error} onRetry={session.reload} />;
    return <PageLoading label="Loading…" />;
  }

  const viewer = session.data.viewer;
  const { title, subtitle, element } = resolveRoute(route, viewer);

  return (
    <Layout route={route} viewer={viewer} title={title} subtitle={subtitle}>
      {session.error ? (
        <div className="mb-4">
          <ErrorState error={session.error} onRetry={session.reload} />
        </div>
      ) : null}
      <div key={route.join('/') || 'home'} className="page-enter">
        {element}
      </div>
    </Layout>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AppInner />
      </ToastProvider>
    </ThemeProvider>
  );
}
