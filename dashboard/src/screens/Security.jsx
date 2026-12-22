import { useState } from 'react';
import { callEndpoint } from '../lib/api.js';
import { useAsync } from '../lib/hooks.js';
import {
  AlertIcon, CheckIcon, LockIcon, PlusIcon, RefreshIcon, ShieldIcon, UsersIcon,
} from '../components/Icons.jsx';
import {
  Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, Notice, Skeleton, useToast,
} from '../components/ui.jsx';
import { formatDateTime, titleCase } from '../lib/format.js';

const TELEGRAM_ID_PATTERN = /^[1-9]\d{0,19}$/;

function adminName(admin) {
  if (!admin) return '—';
  return admin.username ? `@${admin.username}` : `ID ${admin.telegramId}`;
}

export default function Security({ viewer }) {
  const toast = useToast();
  const isOwner = Boolean(viewer?.isOwner);
  const { data, loading, error, reload, setData } = useAsync(
    () => (isOwner ? callEndpoint('manageAdmins', { action: 'list' }) : Promise.resolve(null)),
    [isOwner],
  );

  const [telegramId, setTelegramId] = useState('');
  const [role, setRole] = useState('admin');
  const [username, setUsername] = useState('');
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState(null);

  const [confirmTarget, setConfirmTarget] = useState(null);
  const [busy, setBusy] = useState(null);
  const [rowError, setRowError] = useState(null);

  const admins = data?.admins || [];
  const activeOwners = admins.filter((a) => a.role === 'owner' && a.status === 'active').length;

  const applyAdmins = (result) => {
    if (result && Array.isArray(result.admins)) {
      setData((prev) => ({ ...(prev || {}), admins: result.admins, viewer: result.viewer || prev?.viewer || viewer }));
    }
  };

  const addAdmin = async (ev) => {
    ev.preventDefault();
    setAddError(null);
    const id = telegramId.trim();
    if (!TELEGRAM_ID_PATTERN.test(id)) {
      setAddError('Telegram user ID must be a positive number (digits only).');
      return;
    }
    const cleanUsername = username.trim().replace(/^@/, '');
    if (cleanUsername && cleanUsername.length > 64) {
      setAddError('Username must be 64 characters or fewer.');
      return;
    }
    setAdding(true);
    try {
      const result = await callEndpoint('manageAdmins', {
        action: 'add',
        telegramId: id,
        role,
        ...(cleanUsername ? { username: cleanUsername } : {}),
      });
      applyAdmins(result);
      toast.push(`Administrator ${result.admin?.username ? `@${result.admin.username}` : id} added.`, 'success');
      setTelegramId('');
      setUsername('');
      setRole('admin');
    } catch (err) {
      setAddError(err.message || 'The administrator could not be added.');
    } finally {
      setAdding(false);
    }
  };

  const enableAdmin = async (admin) => {
    setBusy(`enable:${admin.telegramId}`);
    setRowError(null);
    try {
      const result = await callEndpoint('manageAdmins', { action: 'enable', telegramId: admin.telegramId });
      applyAdmins(result);
      toast.push(`Administrator ${adminName(admin)} re-enabled.`, 'success');
    } catch (err) {
      setRowError({ code: err.code || null, message: err.message || 'The administrator could not be enabled.' });
      toast.push(err.message || 'The administrator could not be enabled.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const confirmDisable = async () => {
    if (!confirmTarget) return;
    const admin = confirmTarget;
    setBusy(`disable:${admin.telegramId}`);
    setRowError(null);
    try {
      const result = await callEndpoint('manageAdmins', { action: 'disable', telegramId: admin.telegramId });
      applyAdmins(result);
      toast.push(`Administrator ${adminName(admin)} disabled.`, 'success');
      setConfirmTarget(null);
    } catch (err) {
      setRowError({ code: err.code || null, message: err.message || 'The administrator could not be disabled.' });
      toast.push(err.message || 'The administrator could not be disabled.', 'error');
      setConfirmTarget(null);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">
          Access is enforced server-side on every endpoint using the platform-verified Telegram Mini App session.
        </p>
        {isOwner ? (
          <Button size="sm" onClick={reload} loading={loading}>
            <RefreshIcon size={15} /> Refresh
          </Button>
        ) : null}
      </div>

      {!isOwner ? (
        <Card title="Administrator management is owner-only" subtitle="Your session and security model">
          <div className="flex items-start gap-3">
            <span className="media-thumb" style={{ width: 44, height: 44 }}><LockIcon size={20} /></span>
            <div style={{ minWidth: 0 }}>
              <div className="font-semibold text-[0.92rem]">
                {viewer?.username ? `@${viewer.username}` : `ID ${viewer?.telegramId}`}
                <Badge tone="info" className="ml-2">{titleCase(viewer?.role || 'admin')}</Badge>
              </div>
              <p className="text-[0.82rem] text-muted mt-1">
                You are signed in as an active administrator. Adding, disabling and enabling administrators is restricted
                to owners by the backend. Ask an owner if you need access changes.
              </p>
            </div>
          </div>
        </Card>
      ) : null}

      {isOwner && error && !data ? <ErrorState error={error} onRetry={reload} /> : null}

      {isOwner && !data && loading ? (
        <Card aria-label="Loading administrators">
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-3">
                <Skeleton style={{ width: 38, height: 38, borderRadius: 12, flexShrink: 0 }} />
                <div className="flex-1 space-y-1.5">
                  <Skeleton style={{ width: '40%', height: 13 }} />
                  <Skeleton style={{ width: '28%', height: 10 }} />
                </div>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {isOwner && data ? (
        <>
          {error ? (
            <div className="notice notice-danger" role="alert">
              <div style={{ flex: 1 }}>Refresh failed: {error.message}</div>
              <Button size="sm" onClick={reload}>Retry</Button>
            </div>
          ) : null}

          {rowError ? (
            <div className="notice notice-danger" role="alert">
              <span style={{ marginTop: 2, flexShrink: 0 }}><AlertIcon size={16} /></span>
              <div style={{ minWidth: 0 }}>
                <div className="text-[0.82rem]">{rowError.message}</div>
                {rowError.code ? <div className="mono text-[0.68rem] text-muted mt-0.5">{rowError.code}</div> : null}
              </div>
            </div>
          ) : null}

          <Card
            title="Add administrator"
            subtitle="Grant dashboard access by Telegram user ID"
          >
            <form onSubmit={addAdmin} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Field label="Telegram user ID" htmlFor="admin-id" hint="Numeric ID from the user's Telegram profile.">
                  <input
                    id="admin-id"
                    className="input mono"
                    type="text"
                    inputMode="numeric"
                    value={telegramId}
                    onChange={(ev) => setTelegramId(ev.target.value)}
                    placeholder="123456789"
                    maxLength={20}
                    autoComplete="off"
                    disabled={adding}
                    required
                  />
                </Field>
                <Field label="Role" htmlFor="admin-role" hint="Owners can change settings, groups, providers and admins.">
                  <select
                    id="admin-role"
                    className="select"
                    value={role}
                    onChange={(ev) => setRole(ev.target.value)}
                    disabled={adding}
                  >
                    <option value="admin">Administrator</option>
                    <option value="owner">Owner</option>
                  </select>
                </Field>
                <Field label="Username (optional)" htmlFor="admin-username" hint="Displayed in activity logs.">
                  <input
                    id="admin-username"
                    className="input"
                    type="text"
                    value={username}
                    onChange={(ev) => setUsername(ev.target.value)}
                    placeholder="@username"
                    maxLength={65}
                    autoComplete="off"
                    disabled={adding}
                  />
                </Field>
              </div>
              {addError ? (
                <div className="notice notice-danger" role="alert">
                  <span style={{ marginTop: 2, flexShrink: 0 }}><AlertIcon size={16} /></span>
                  <div style={{ minWidth: 0 }}>{addError}</div>
                </div>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" variant="primary" size="sm" loading={adding}>
                  <PlusIcon size={14} /> Add administrator
                </Button>
                <span className="text-[0.72rem] text-muted">
                  New admins can open the Mini App from the bot right away; no invitation is needed.
                </span>
              </div>
            </form>
          </Card>

          <Card
            title="Administrators"
            subtitle={`${admins.length} account${admins.length === 1 ? '' : 's'} · ${activeOwners} active owner${activeOwners === 1 ? '' : 's'}`}
          >
            {admins.length === 0 ? (
              <EmptyState icon={<UsersIcon size={22} />} title="No administrators found" message="Administrators added here can open the dashboard from the bot. Initial owner setup is disabled unless the server-configured initial owner initializes it first." />
            ) : (
              <>
                {/* Mobile cards */}
                <div className="space-y-2.5 md:hidden">
                  {admins.map((admin) => {
                    const isSelf = String(admin.telegramId) === String(viewer?.telegramId);
                    const active = admin.status === 'active';
                    const lastOwnerBlocked = active && admin.role === 'owner' && activeOwners <= 1;
                    return (
                      <div key={admin.id} className="rounded-xl p-3.5" style={{ background: 'var(--surface-soft)', border: '1px solid var(--border)' }}>
                        <div className="flex items-start justify-between gap-2">
                          <div style={{ minWidth: 0 }}>
                            <div className="font-semibold text-[0.9rem] flex items-center gap-1.5 flex-wrap">
                              {adminName(admin)}
                              {isSelf ? <Badge tone="info">You</Badge> : null}
                            </div>
                            <div className="mono text-[0.72rem] text-muted mt-0.5">ID {admin.telegramId}</div>
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap justify-end">
                            <Badge tone={admin.role === 'owner' ? 'purple' : 'info'}>{titleCase(admin.role)}</Badge>
                            <Badge tone={active ? 'success' : 'muted'}>{titleCase(admin.status)}</Badge>
                          </div>
                        </div>
                        <div className="text-[0.7rem] text-muted mt-1.5">
                          Added {formatDateTime(admin.createdAt)} · updated {formatDateTime(admin.updatedAt)}
                        </div>
                        <div className="flex flex-wrap gap-2 mt-2.5">
                          {active ? (
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={isSelf || lastOwnerBlocked || Boolean(busy)}
                              title={isSelf ? 'You cannot disable your own account.' : lastOwnerBlocked ? 'At least one active owner is required.' : 'Disable this administrator'}
                              onClick={() => setConfirmTarget(admin)}
                            >
                              Disable…
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="success"
                              loading={busy === `enable:${admin.telegramId}`}
                              disabled={Boolean(busy)}
                              onClick={() => enableAdmin(admin)}
                            >
                              Enable
                            </Button>
                          )}
                        </div>
                        {isSelf || lastOwnerBlocked ? (
                          <div className="text-[0.68rem] text-muted mt-1.5">
                            {isSelf ? 'You cannot disable your own account.' : 'At least one active owner is required.'}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                {/* Desktop table */}
                <div className="hidden md:block">
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Administrator</th>
                          <th>Telegram ID</th>
                          <th>Role</th>
                          <th>Status</th>
                          <th>Added</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {admins.map((admin) => {
                          const isSelf = String(admin.telegramId) === String(viewer?.telegramId);
                          const active = admin.status === 'active';
                          const lastOwnerBlocked = active && admin.role === 'owner' && activeOwners <= 1;
                          return (
                            <tr key={admin.id}>
                              <td>
                                <div className="font-semibold text-[0.84rem] flex items-center gap-1.5 flex-wrap">
                                  {adminName(admin)}
                                  {isSelf ? <Badge tone="info">You</Badge> : null}
                                </div>
                                {admin.username ? <div className="text-[0.68rem] text-muted mt-0.5">@{admin.username}</div> : null}
                              </td>
                              <td className="mono text-xs">{admin.telegramId}</td>
                              <td><Badge tone={admin.role === 'owner' ? 'purple' : 'info'}>{titleCase(admin.role)}</Badge></td>
                              <td><Badge tone={active ? 'success' : 'muted'}>{titleCase(admin.status)}</Badge></td>
                              <td className="text-xs text-muted whitespace-nowrap">{formatDateTime(admin.createdAt)}</td>
                              <td>
                                {active ? (
                                  <div>
                                    <Button
                                      size="sm"
                                      variant="danger"
                                      disabled={isSelf || lastOwnerBlocked || Boolean(busy)}
                                      title={isSelf ? 'You cannot disable your own account.' : lastOwnerBlocked ? 'At least one active owner is required.' : 'Disable this administrator'}
                                      onClick={() => setConfirmTarget(admin)}
                                    >
                                      Disable…
                                    </Button>
                                    {isSelf || lastOwnerBlocked ? (
                                      <div className="text-[0.66rem] text-muted mt-1" style={{ maxWidth: 170 }}>
                                        {isSelf ? 'You cannot disable your own account.' : 'At least one active owner is required.'}
                                      </div>
                                    ) : null}
                                  </div>
                                ) : (
                                  <Button
                                    size="sm"
                                    variant="success"
                                    loading={busy === `enable:${admin.telegramId}`}
                                    disabled={Boolean(busy)}
                                    onClick={() => enableAdmin(admin)}
                                  >
                                    Enable
                                  </Button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </Card>
        </>
      ) : null}

      <Card title="Security model" subtitle="How LinkFlow protects access, secrets and publishing">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {[
            ['Verified sessions only', 'Every endpoint authenticates the platform-verified Telegram Mini App initData. Client-supplied user IDs are never trusted.'],
            ['Server-side authorization', 'Every endpoint requires an active administrator; owner-only actions are re-checked on the backend regardless of what the UI shows.'],
            ['No secret exposure', 'Tokens, provider credentials and secret references are never stored in plaintext, returned to the dashboard or written to logs.'],
            ['Safe publishing', 'Ambiguous Telegram send outcomes are marked for manual reconciliation and never retried automatically.'],
            ['Redacted logs', 'Activity and error logs strip tokens, authorization headers and URL query values before storage.'],
            ['Owner initialization', 'No public endpoint creates an owner. Initial setup requires a server-configured initial owner Telegram ID, a matching verified Telegram session and an empty admin list.'],
          ].map(([title, text]) => (
            <div key={title} className="rounded-xl p-3" style={{ background: 'var(--surface-soft)', border: '1px solid var(--border)' }}>
              <div className="flex items-center gap-2">
                <span className="text-success" style={{ display: 'inline-flex' }}><CheckIcon size={15} /></span>
                <span className="text-[0.84rem] font-semibold">{title}</span>
              </div>
              <p className="text-[0.74rem] text-muted mt-1">{text}</p>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-2 mt-3">
          <a href="#/logs?kind=error" className="btn btn-ghost btn-sm"><ShieldIcon size={14} /> Error logs</a>
          <a href="#/settings" className="btn btn-ghost btn-sm">Settings</a>
        </div>
      </Card>

      <ConfirmDialog
        open={Boolean(confirmTarget)}
        title="Disable administrator?"
        message={confirmTarget
          ? `Disable ${adminName(confirmTarget)} (ID ${confirmTarget.telegramId})? They will immediately lose access to the LinkFlow dashboard. Their record and audit trail are kept and can be re-enabled later.`
          : ''}
        confirmLabel="Disable administrator"
        tone="danger"
        busy={Boolean(confirmTarget) && busy === `disable:${confirmTarget.telegramId}`}
        onCancel={() => { if (!busy) setConfirmTarget(null); }}
        onConfirm={confirmDisable}
      />

      {isOwner && !data && !loading && !error ? (
        <Notice tone="info">Administrator data is not available right now.</Notice>
      ) : null}
    </div>
  );
}
