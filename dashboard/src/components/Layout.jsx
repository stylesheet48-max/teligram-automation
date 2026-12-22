// App shell: desktop sidebar, sticky header with theme control & profile,
// mobile bottom navigation (Home, Content, Links, Analytics, Settings).

import {
  ChartIcon, FileTextIcon, HomeIcon, LinkIcon, ListIcon, MoonIcon, PlugIcon, SendIcon,
  SettingsIcon, ShieldIcon, SunIcon, UsersIcon,
} from './Icons.jsx';
import { useTheme } from '../lib/theme.jsx';

const PRIMARY_NAV = [
  { label: 'Home', path: '/', icon: HomeIcon, match: (r) => r.length === 0 || r[0] === '' },
  { label: 'Content', path: '/content', icon: FileTextIcon, match: (r) => r[0] === 'content' },
  { label: 'Links', path: '/links', icon: LinkIcon, match: (r) => r[0] === 'links' },
  { label: 'Analytics', path: '/analytics', icon: ChartIcon, match: (r) => r[0] === 'analytics' },
  {
    label: 'Settings',
    path: '/settings',
    icon: SettingsIcon,
    match: (r) => ['settings', 'groups', 'providers', 'publishing', 'logs', 'security', 'admins'].includes(r[0]),
  },
];

function logKindFromLocation() {
  try {
    const hash = typeof window !== 'undefined' ? window.location.hash || '' : '';
    const queryIndex = hash.indexOf('?');
    if (queryIndex === -1) return 'activity';
    const raw = new URLSearchParams(hash.slice(queryIndex + 1)).get('kind');
    return raw === 'error' ? 'error' : 'activity';
  } catch {
    return 'activity';
  }
}

const EXTRA_NAV = [
  { label: 'Publishing Manager', path: '/publishing', icon: SendIcon, match: (r) => r[0] === 'publishing' },
  { label: 'Telegram Groups', path: '/groups', icon: UsersIcon, match: (r) => r[0] === 'groups' },
  { label: 'Provider Management', path: '/providers', icon: PlugIcon, match: (r) => r[0] === 'providers' },
  { label: 'Activity Logs', path: '/logs?kind=activity', icon: ListIcon, match: (r) => r[0] === 'logs' && logKindFromLocation() === 'activity' },
  { label: 'Error Logs', path: '/logs?kind=error', icon: ListIcon, match: (r) => r[0] === 'logs' && logKindFromLocation() === 'error' },
  { label: 'Security', path: '/security', icon: ShieldIcon, match: (r) => r[0] === 'security' },
  { label: 'Admin Management', path: '/admins', icon: UsersIcon, match: (r) => r[0] === 'admins', ownerOnly: true },
];

function ProfileChip({ viewer }) {
  if (!viewer) return null;
  const label = viewer.username ? `@${viewer.username}` : `ID ${viewer.telegramId}`;
  return (
    <div className="flex items-center gap-2" title={`${label} · ${viewer.role}`}>
      <span className="avatar-badge" aria-hidden="true">
        {(viewer.username || viewer.telegramId || '?').slice(0, 2).toUpperCase()}
      </span>
      <div className="hidden sm:block leading-tight">
        <div className="text-xs font-semibold truncate" style={{ maxWidth: 120 }}>{label}</div>
        <div className="text-[0.66rem] text-muted">{viewer.isOwner ? 'Owner' : 'Administrator'}</div>
      </div>
    </div>
  );
}

export default function Layout({ route, viewer, title, subtitle, children }) {
  const { theme, toggleTheme } = useTheme();
  const settingsActive = PRIMARY_NAV[4].match(route);
  const extraNav = EXTRA_NAV.filter((item) => !item.ownerOnly || Boolean(viewer?.isOwner));

  return (
    <div className="min-h-screen">
      {/* Desktop sidebar */}
      <aside
        className="hidden lg:flex flex-col fixed inset-y-0 left-0 z-40"
        style={{ width: 256, borderRight: '1px solid var(--border)', background: 'color-mix(in srgb, var(--surface) 78%, transparent)', backdropFilter: 'blur(20px)' }}
        aria-label="Main navigation"
      >
        <div className="px-4 pt-5 pb-4 flex items-center gap-3">
          <span className="avatar-badge" style={{ width: 40, height: 40, fontSize: '1rem' }}>LF</span>
          <div className="leading-tight">
            <div className="font-extrabold text-[1.02rem] tracking-tight">LinkFlow</div>
            <div className="text-[0.68rem] text-muted uppercase tracking-widest">Admin console</div>
          </div>
        </div>

        <nav className="px-3 flex-1 overflow-y-auto pb-4">
          <div className="text-[0.65rem] font-bold uppercase tracking-widest text-muted px-3 pt-2 pb-1.5">Workspace</div>
          <div className="space-y-0.5">
            {PRIMARY_NAV.slice(0, 4).map((item) => {
              const active = item.match(route);
              return (
                <a key={item.path} href={`#${item.path}`} className={`nav-item ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
                  <item.icon size={18} />
                  <span>{item.label}</span>
                </a>
              );
            })}
          </div>

          <div className="text-[0.65rem] font-bold uppercase tracking-widest text-muted px-3 pt-5 pb-1.5">Operations</div>
          <div className="space-y-0.5">
            {extraNav.map((item) => {
              const active = item.match(route);
              return (
                <a key={item.path} href={`#${item.path}`} className={`nav-item ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
                  <item.icon size={18} />
                  <span>{item.label}</span>
                </a>
              );
            })}
          </div>

          <div className="text-[0.65rem] font-bold uppercase tracking-widest text-muted px-3 pt-5 pb-1.5">Account</div>
          <div className="space-y-0.5">
            <a href="#/settings" className={`nav-item ${settingsActive ? 'active' : ''}`} aria-current={settingsActive ? 'page' : undefined}>
              <SettingsIcon size={18} />
              <span>Settings</span>
            </a>
          </div>
        </nav>

        <div className="p-3">
          <div className="glass p-3 flex items-center gap-2.5">
            <ProfileChip viewer={viewer} />
          </div>
          <div className="text-[0.66rem] text-muted text-center mt-2">Backend-authorized · v1.0</div>
        </div>
      </aside>

      {/* Main column */}
      <div className="lg:pl-[256px] min-h-screen flex flex-col">
        <header className="glass-header sticky top-0 z-30">
          <div className="flex items-center gap-3 px-4 sm:px-6 lg:px-8 h-16">
            <div className="flex items-center gap-2 lg:hidden" style={{ minWidth: 0 }}>
              <span className="avatar-badge" style={{ width: 34, height: 34, fontSize: '0.82rem' }}>LF</span>
            </div>
            <div className="flex-1" style={{ minWidth: 0 }}>
              <h1 className="font-extrabold tracking-tight text-[1.02rem] sm:text-[1.15rem] leading-tight truncate">{title}</h1>
              {subtitle ? <p className="text-[0.7rem] sm:text-xs text-muted truncate hidden sm:block">{subtitle}</p> : null}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? 'Switch to Premium Light Glass theme' : 'Switch to Dark Glass theme'}
                title={theme === 'dark' ? 'Switch to Light Glass' : 'Switch to Dark Glass'}
              >
                {theme === 'dark' ? <SunIcon size={18} /> : <MoonIcon size={18} />}
              </button>
              <ProfileChip viewer={viewer} />
            </div>
          </div>
        </header>

        <main className="flex-1 w-full mx-auto px-4 sm:px-6 lg:px-8 pt-4 sm:pt-5 pb-28 lg:pb-10" style={{ maxWidth: 1180 }}>
          {children}
        </main>
      </div>

      {/* Mobile bottom navigation */}
      <nav className="bottom-nav lg:hidden fixed bottom-0 left-0 right-0 z-40" aria-label="Primary mobile navigation">
        <div className="grid grid-cols-5 gap-1 px-1.5 pt-1">
          {PRIMARY_NAV.map((item) => {
            const active = item.match(route);
            return (
              <a key={item.path} href={`#${item.path}`} className={`bottom-item ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
                <item.icon size={20} />
                <span>{item.label}</span>
              </a>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
