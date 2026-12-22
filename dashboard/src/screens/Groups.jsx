import { useState } from 'react';
import { callEndpoint } from '../lib/api.js';
import { useAsync } from '../lib/hooks.js';
import {
  AlertIcon, CheckIcon, ClockIcon, RefreshIcon, SendIcon, UsersIcon,
} from '../components/Icons.jsx';
import {
  Badge, Button, Card, EmptyState, ErrorState, Field, Notice, Skeleton, useToast,
} from '../components/ui.jsx';
import { formatDateTime, titleCase } from '../lib/format.js';

const GROUP_ID_PATTERN = /^-\d{4,20}$/;

function GroupCard({ type, title, description, icon, groups, viewer, onChanged }) {
  const toast = useToast();
  const isOwner = Boolean(viewer?.isOwner);
  const roleLabel = type === 'destination' ? 'channel' : 'group';
  const ofType = groups.filter((g) => g.groupType === type);
  const activeGroup = ofType.find((g) => g.status === 'active') || null;
  const inactiveGroups = ofType.filter((g) => g.status !== 'active');

  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({ telegramGroupId: '', groupName: '', status: 'active', testConnection: true });
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState(null);
  const [formError, setFormError] = useState(null);
  const [checkResult, setCheckResult] = useState(null);

  const startEdit = (group) => {
    setFormError(null);
    setCheckResult(null);
    if (group) {
      setEditingId(group.id);
      setForm({
        telegramGroupId: group.telegramGroupId,
        groupName: group.groupName || '',
        status: group.status,
        testConnection: true,
      });
    } else {
      setEditingId('new');
      setForm({ telegramGroupId: '', groupName: '', status: 'active', testConnection: true });
    }
  };

  const cancelEdit = () => {
    setEditingId(null);
    setFormError(null);
  };

  const setField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const save = async (ev) => {
    ev.preventDefault();
    setFormError(null);
    setCheckResult(null);
    const groupId = form.telegramGroupId.trim();
    if (!GROUP_ID_PATTERN.test(groupId)) {
      setFormError(`Enter a negative numeric Telegram ${roleLabel} chat ID, for example -1001234567890.`);
      return;
    }
    setSaving(true);
    try {
      const payload = {
        telegramGroupId: groupId,
        groupType: type,
        status: form.status,
        testConnection: Boolean(form.testConnection),
      };
      if (form.groupName.trim()) payload.groupName = form.groupName.trim();
      if (editingId !== 'new' && editingId !== null) payload.id = editingId;
      const result = await callEndpoint('saveGroup', payload);
      if (result.check) {
        setCheckResult({ ok: Boolean(result.check.ok), message: result.check.ok ? 'Connection test passed.' : (result.check.error || 'Connection test failed.'), at: result.check.checkedAt });
      }
      toast.push(
        result.check && !result.check.ok
          ? 'Chat saved, but the connection test failed.'
          : 'Chat configuration saved.',
        result.check && !result.check.ok ? 'info' : 'success',
      );
      setEditingId(null);
      await onChanged();
    } catch (err) {
      setFormError(err.message || 'The chat could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const testExisting = async (group) => {
    setCheckResult(null);
    setTestingId(group.id);
    try {
      const result = await callEndpoint('saveGroup', {
        id: group.id,
        telegramGroupId: group.telegramGroupId,
        groupType: group.groupType,
        groupName: group.groupName || undefined,
        status: group.status,
        testConnection: true,
      });
      const ok = Boolean(result.check?.ok);
      setCheckResult({
        ok,
        message: ok
          ? `Connection test passed${result.check.chatTitle ? ` — “${result.check.chatTitle}”` : ''}.`
          : (result.check?.error || 'Connection test failed.'),
        at: result.check?.checkedAt,
      });
      toast.push(ok ? 'Connection test passed.' : 'Connection test failed.', ok ? 'success' : 'error');
      await onChanged();
    } catch (err) {
      setCheckResult({ ok: false, message: err.message || 'Connection test failed.' });
      toast.push(err.message || 'Connection test failed.', 'error');
    } finally {
      setTestingId(null);
    }
  };

  return (
    <Card
      title={title}
      subtitle={description}
      actions={activeGroup ? <Badge tone="success">Active</Badge> : <Badge tone="warning">Not configured</Badge>}
    >
      {activeGroup ? (
        <div className="rounded-xl p-3.5" style={{ background: 'var(--surface-soft)', border: '1px solid var(--border)' }}>
          <div className="flex items-start gap-3">
            <span className="media-thumb" style={{ width: 42, height: 42 }}>{icon}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-[0.94rem]" style={{ wordBreak: 'break-word' }}>
                  {activeGroup.groupName || `${titleCase(type)} ${roleLabel}`}
                </span>
                <Badge tone="success">Active</Badge>
              </div>
              <div className="mono text-[0.78rem] text-muted mt-1" style={{ wordBreak: 'break-all' }}>{activeGroup.telegramGroupId}</div>
              <div className="text-[0.72rem] text-muted mt-1.5 flex items-center gap-1.5">
                <ClockIcon size={12} />
                Last checked: {activeGroup.lastCheckedAt ? formatDateTime(activeGroup.lastCheckedAt) : 'Never'}
              </div>
            </div>
          </div>
          {isOwner ? (
            <div className="flex flex-wrap gap-2 mt-3">
              <Button size="sm" onClick={() => testExisting(activeGroup)} loading={testingId === activeGroup.id} disabled={saving}>
                <RefreshIcon size={14} /> Test connection
              </Button>
              <Button size="sm" onClick={() => startEdit(activeGroup)} disabled={saving || testingId !== null}>
                Edit configuration
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="rounded-xl" style={{ background: 'var(--surface-soft)', border: '1px dashed var(--border-strong)' }}>
          <EmptyState
            icon={icon}
            title={`No active ${type} ${roleLabel}`}
            message={type === 'source'
              ? 'Messages are only accepted from the active source group. Configure one to start receiving submissions.'
              : 'Publications stay pending until an active destination channel is configured.'}
            action={isOwner && editingId === null ? (
              <Button variant="primary" size="sm" onClick={() => startEdit(null)}>Configure {type} {roleLabel}</Button>
            ) : null}
          />
        </div>
      )}

      {inactiveGroups.length > 0 ? (
        <div className="mt-3">
          <div className="text-[0.7rem] font-bold uppercase tracking-wider text-muted mb-1.5">
            Other configured {type} {roleLabel}{inactiveGroups.length === 1 ? '' : 's'}
          </div>
          <div className="space-y-2">
            {inactiveGroups.map((group) => (
              <div key={group.id} className="rounded-xl px-3 py-2.5 flex items-start justify-between gap-2 flex-wrap" style={{ background: 'var(--surface-soft)', border: '1px solid var(--border)' }}>
                <div style={{ minWidth: 0 }}>
                  <div className="text-[0.85rem] font-semibold">{group.groupName || 'Unnamed chat'}</div>
                  <div className="mono text-[0.74rem] text-muted">{group.telegramGroupId}</div>
                  <div className="text-[0.7rem] text-muted mt-0.5">
                    {titleCase(group.status)} · last checked {group.lastCheckedAt ? formatDateTime(group.lastCheckedAt) : 'never'}
                  </div>
                </div>
                {isOwner ? (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Button size="sm" onClick={() => testExisting(group)} loading={testingId === group.id} disabled={saving}>
                      Test
                    </Button>
                    <Button size="sm" onClick={() => startEdit(group)} disabled={saving || testingId !== null}>
                      Edit
                    </Button>
                  </div>
                ) : (
                  <Badge tone="muted">{titleCase(group.status)}</Badge>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {isOwner && activeGroup && editingId === null ? (
        <div className="mt-3">
          <Button size="sm" onClick={() => startEdit(null)} disabled={saving || testingId !== null}>
            Add another {type} {roleLabel}
          </Button>
        </div>
      ) : null}

      {isOwner && editingId !== null ? (
        <form className="mt-3 rounded-xl p-3.5" style={{ background: 'var(--surface-soft)', border: '1px solid var(--border)' }} onSubmit={save}>
          <div className="font-semibold text-[0.88rem] mb-2.5">
            {editingId === 'new' ? `Configure ${type} ${roleLabel}` : `Edit ${roleLabel} configuration`}
          </div>
          <div className="form-grid form-grid-2">
            <Field
              label={`Telegram ${roleLabel} chat ID`}
              htmlFor={`${type}-group-id`}
              hint={type === 'source'
                ? 'Telegram group or supergroup chat ID only (not a channel). Negative numeric ID, for example -1001234567890.'
                : 'Telegram channel chat ID only (not a group or supergroup). Negative numeric ID, for example -1001234567890.'}
            >
              <input
                id={`${type}-group-id`}
                className="input mono"
                type="text"
                inputMode="numeric"
                value={form.telegramGroupId}
                onChange={(ev) => setField('telegramGroupId', ev.target.value)}
                placeholder="-1001234567890"
                maxLength={21}
                autoComplete="off"
                disabled={saving}
                required
              />
            </Field>
            <Field label={`${type === 'source' ? 'Group' : 'Channel'} name (optional)`} htmlFor={`${type}-group-name`} hint="Shown only in this dashboard. Max 128 characters.">
              <input
                id={`${type}-group-name`}
                className="input"
                type="text"
                value={form.groupName}
                onChange={(ev) => setField('groupName', ev.target.value)}
                placeholder={type === 'source' ? 'Admin source group' : 'Destination channel'}
                maxLength={128}
                autoComplete="off"
                disabled={saving}
              />
            </Field>
            <Field label="Status" htmlFor={`${type}-group-status`} hint="Only one active source group and one active destination channel are allowed.">
              <select
                id={`${type}-group-status`}
                className="select"
                value={form.status}
                onChange={(ev) => setField('status', ev.target.value)}
                disabled={saving}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </Field>
            <div className="flex items-end">
              <label className="flex items-start gap-2 text-[0.82rem] pb-2" style={{ cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={form.testConnection}
                  onChange={(ev) => setField('testConnection', ev.target.checked)}
                  disabled={saving}
                  style={{ marginTop: 3, width: 16, height: 16, accentColor: 'var(--primary)' }}
                />
                <span>
                  Record a connection-test activity when saving
                  <span className="block text-[0.72rem] text-muted">Every save calls Telegram getChat to verify the chat type and that this bot can see it. This also logs a test entry.</span>
                </span>
              </label>
            </div>
          </div>
          {formError ? (
            <div className="notice notice-danger mt-3" role="alert">
              <span style={{ marginTop: 2, flexShrink: 0 }}><AlertIcon size={16} /></span>
              <div style={{ minWidth: 0 }}>{formError}</div>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <Button type="submit" variant="primary" size="sm" loading={saving}>
              Save configuration
            </Button>
            <Button size="sm" onClick={cancelEdit} disabled={saving}>Cancel</Button>
          </div>
        </form>
      ) : null}

      {checkResult ? (
        <div className={`notice ${checkResult.ok ? 'notice-success' : 'notice-danger'} mt-3`} role={checkResult.ok ? 'status' : 'alert'}>
          <span style={{ marginTop: 2, flexShrink: 0 }}>
            {checkResult.ok ? <CheckIcon size={16} /> : <AlertIcon size={16} />}
          </span>
          <div style={{ minWidth: 0 }}>
            <div className="text-[0.82rem] font-semibold">{checkResult.message}</div>
            {checkResult.at ? <div className="text-[0.7rem] text-muted mt-0.5">Checked {formatDateTime(checkResult.at)}</div> : null}
          </div>
        </div>
      ) : null}

      {!isOwner ? (
        <p className="text-[0.74rem] text-muted mt-3">
          Only the owner can change group configuration or run connection tests.
        </p>
      ) : null}
    </Card>
  );
}

export default function Groups({ viewer }) {
  const { data, loading, error, reload } = useAsync(() => callEndpoint('getGroups', {}), []);
  const groups = data?.groups || [];

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">
          One active source group (group or supergroup only) receives submissions; one active destination channel receives published posts.
        </p>
        <Button size="sm" onClick={reload} loading={loading}>
          <RefreshIcon size={15} /> Refresh
        </Button>
      </div>

      {error && !data ? <ErrorState error={error} onRetry={reload} /> : null}

      {!data && loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4" aria-label="Loading groups">
          {[0, 1].map((i) => (
            <div key={i} className="glass p-4 space-y-3">
              <Skeleton style={{ width: '40%', height: 15 }} />
              <Skeleton style={{ width: '75%', height: 11 }} />
              <Skeleton style={{ height: 76, borderRadius: 12 }} />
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

          {!viewer?.isOwner ? (
            <Notice tone="info">
              You are signed in as an administrator. Group configuration and connection tests are owner-only and are hidden.
            </Notice>
          ) : null}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <GroupCard
              type="source"
              title="Source group"
              description="Admin-only Telegram group or supergroup where LinkFlow reads formatted submissions"
              icon={<UsersIcon size={20} />}
              groups={groups}
              viewer={viewer}
              onChanged={reload}
            />
            <GroupCard
              type="destination"
              title="Destination channel"
              description="Telegram channel where published posts are delivered by the same bot"
              icon={<SendIcon size={20} />}
              groups={groups}
              viewer={viewer}
              onChanged={reload}
            />
          </div>

          <Card title="How to connect the source group and destination channel" subtitle="Confirmed setup: one bot administrator in both chats">
            <ol className="space-y-2.5 text-[0.85rem]" style={{ paddingLeft: '1.15rem', listStyle: 'decimal' }}>
              <li>
                Add the LinkFlow bot (<span className="mono">@Stylesheet_user_bot</span>) to the <strong>source group</strong> or
                supergroup as an administrator so it can read submissions. A Telegram channel cannot be used as the source.
                Only messages from active LinkFlow administrators are accepted.
              </li>
              <li>
                Add the same bot as an administrator of the <strong>destination channel</strong> with permission to post
                messages. A group or supergroup cannot be used as the destination. Published posts use a photo, video or text
                message containing the generated short link.
              </li>
              <li>
                Open the chat&apos;s Telegram info to copy its numeric chat ID (supergroups and channels usually start with
                <span className="mono">-100</span>), paste it here, choose <strong>Active</strong> and save. LinkFlow verifies
                the real chat type through Telegram <span className="mono">getChat</span> before saving; the numeric ID prefix
                is never trusted to infer the type. Activating one chat automatically deactivates the previously active
                {' '}chat of the same role.
              </li>
              <li>
                Every save verifies the chat with Telegram <span className="mono">getChat</span> and stores the last checked
                time. Use <strong>Test connection</strong> to re-run verification; the same bot must remain an administrator
                in both the source group and destination channel.
              </li>
            </ol>
            <div className="notice notice-info mt-3">
              <div>
                If no source group is active, every incoming message is ignored. If no destination channel is active,
                processed content waits safely instead of failing.
              </div>
            </div>
          </Card>
        </>
      ) : null}
    </div>
  );
}
