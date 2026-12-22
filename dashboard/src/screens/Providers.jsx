import { useEffect, useState } from 'react';
import { callEndpoint } from '../lib/api.js';
import { useAsync } from '../lib/hooks.js';
import {
  AlertIcon, CheckIcon, EditIcon, LockIcon, PlugIcon, PlusIcon, RefreshIcon,
} from '../components/Icons.jsx';
import {
  Badge, Button, Card, EmptyState, ErrorState, Field, Notice, Skeleton, useToast,
} from '../components/ui.jsx';
import {
  PROVIDER_APPROVAL_OPTIONS, SELECTION_MODES, formatDateTime, titleCase,
} from '../lib/format.js';

const EMPTY_EDITOR = {
  open: false,
  id: null,
  providerName: '',
  adapterName: '',
  approvalStatus: 'pending',
  selectionPriority: '0',
};

const MODE_HELP = {
  manual: 'No automatic provider use. Content waits unless an approved provider is selected explicitly.',
  single: 'Use the default provider when it is approved, enabled and has verified credentials.',
  automatic: 'Allow automatic selection among eligible, verified providers (highest priority first).',
};

function approvalTone(status) {
  if (status === 'approved') return 'success';
  if (status === 'pending') return 'warning';
  if (status === 'rejected') return 'danger';
  if (status === 'suspended') return 'warning';
  return 'muted';
}

function ProviderCard({ provider, isOwner, busy, action, onTest, onToggle, onEdit }) {
  const p = provider;
  const canToggleOn = isOwner && !p.enabled;
  return (
    <div className="rounded-15 p-3.5" style={{ background: 'var(--surface-soft)', border: '1px solid var(--border)', borderRadius: 15 }}>
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div style={{ minWidth: 0 }}>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[0.95rem] font-bold">{p.providerName}</span>
            <Badge tone={p.enabled ? 'success' : 'muted'}>{p.enabled ? 'Enabled' : 'Disabled'}</Badge>
            <Badge tone={approvalTone(p.approvalStatus)}>{titleCase(p.approvalStatus)}</Badge>
            <Badge tone={p.adapterStatus === 'verified' ? 'success' : 'warning'}>Adapter: {titleCase(p.adapterStatus)}</Badge>
          </div>
          <div className="text-[0.74rem] text-muted mt-1">
            Adapter <span className="mono">{p.adapterName}</span>
            {p.adapterKnown === false ? ' (not registered)' : ''} · priority {p.selectionPriority}
          </div>
        </div>
        <Badge tone={p.usable ? 'success' : 'danger'}>{p.usable ? 'Ready' : 'Blocked'}</Badge>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-3">
        <div className="rounded-xl px-3 py-2" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
          <div className="text-[0.66rem] font-bold uppercase tracking-wider text-muted flex items-center gap-1">
            <LockIcon size={11} /> Credential status
          </div>
          <div className="text-[0.8rem] font-semibold mt-0.5">{p.credentialStatusLabel || titleCase(p.credentialStatus)}</div>
          <div className="text-[0.68rem] text-muted mt-0.5">Secret values are stored only server-side and never displayed.</div>
        </div>
        <div className="rounded-xl px-3 py-2" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
          <div className="text-[0.66rem] font-bold uppercase tracking-wider text-muted">Last request result</div>
          {p.lastRequestAt ? (
            <>
              <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                <Badge tone={p.lastRequestStatus === 'success' ? 'success' : 'danger'}>{titleCase(p.lastRequestStatus)}</Badge>
                {p.lastRequestErrorCode ? <span className="mono text-[0.7rem] text-muted">{p.lastRequestErrorCode}</span> : null}
              </div>
              <div className="text-[0.68rem] text-muted mt-0.5">{formatDateTime(p.lastRequestAt)}</div>
            </>
          ) : (
            <div className="text-[0.8rem] text-muted mt-0.5">No requests recorded yet.</div>
          )}
        </div>
      </div>

      {!p.usable && p.blockMessage ? (
        <div className="notice notice-warning mt-3">
          <span style={{ marginTop: 2, flexShrink: 0 }}><AlertIcon size={15} /></span>
          <div style={{ minWidth: 0 }}>
            <div className="text-[0.8rem]" style={{ wordBreak: 'break-word' }}>{p.blockMessage}</div>
            {p.blockReason ? <div className="mono text-[0.68rem] text-muted mt-0.5">{p.blockReason}</div> : null}
          </div>
        </div>
      ) : null}

      {action && action.providerId === p.id ? (
        <div className={`notice ${action.ok ? 'notice-success' : 'notice-danger'} mt-3`} role={action.ok ? 'status' : 'alert'}>
          <span style={{ marginTop: 2, flexShrink: 0 }}>
            {action.ok ? <CheckIcon size={15} /> : <AlertIcon size={15} />}
          </span>
          <div style={{ minWidth: 0 }}>
            <div className="text-[0.8rem]" style={{ wordBreak: 'break-word' }}>{action.message}</div>
            {action.code ? <div className="mono text-[0.68rem] text-muted mt-0.5">{action.code}</div> : null}
          </div>
        </div>
      ) : null}

      {isOwner ? (
        <div className="flex flex-wrap gap-2 mt-3">
          <Button size="sm" onClick={() => onTest(p)} loading={busy === `test:${p.id}`} disabled={Boolean(busy)}>
            Test connection
          </Button>
          {p.enabled ? (
            <Button size="sm" variant="danger" onClick={() => onToggle(p, false)} loading={busy === `toggle:${p.id}`} disabled={Boolean(busy)}>
              Disable
            </Button>
          ) : (
            <Button
              size="sm"
              variant="success"
              onClick={() => onToggle(p, true)}
              loading={busy === `toggle:${p.id}`}
              disabled={!canToggleOn || !p.usable || Boolean(busy)}
              title={!p.usable ? (p.blockMessage || 'This provider is not eligible to be enabled.') : 'Enable provider'}
            >
              Enable
            </Button>
          )}
          <Button size="sm" onClick={() => onEdit(p)} disabled={Boolean(busy)}>
            <EditIcon size={14} /> Edit
          </Button>
        </div>
      ) : null}
      {isOwner && !p.enabled && !p.usable ? (
        <div className="text-[0.7rem] text-muted mt-2">
          Enable is locked until the adapter is verified, the provider is approved and secure credentials exist.
        </div>
      ) : null}
    </div>
  );
}

export default function Providers({ viewer }) {
  const toast = useToast();
  const isOwner = Boolean(viewer?.isOwner);
  const { data, loading, error, reload } = useAsync(() => callEndpoint('getProviders', {}), []);
  const [editor, setEditor] = useState(EMPTY_EDITOR);
  const [savingEditor, setSavingEditor] = useState(false);
  const [editorError, setEditorError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [action, setAction] = useState(null);
  const [mode, setMode] = useState('manual');
  const [defaultProviderId, setDefaultProviderId] = useState('');
  const [savingRules, setSavingRules] = useState(false);
  const [rulesError, setRulesError] = useState(null);
  const [credentialProviderId, setCredentialProviderId] = useState('');
  const [credentialToken, setCredentialToken] = useState('');
  const [credentialSaving, setCredentialSaving] = useState(false);
  const [credentialError, setCredentialError] = useState(null);
  const [credentialResult, setCredentialResult] = useState(null);

  const providers = data?.providers || [];
  const adapters = data?.adapters || [];
  const rules = data?.rules || { selectionMode: 'manual', defaultProviderId: null };

  useEffect(() => {
    if (!data) return;
    setMode(data.rules?.selectionMode || 'manual');
    setDefaultProviderId(data.rules?.defaultProviderId ? String(data.rules.defaultProviderId) : '');
  }, [data]);

  const openAdd = () => {
    setEditorError(null);
    setEditor({
      open: true,
      id: null,
      providerName: '',
      adapterName: adapters[0]?.adapterName || '',
      approvalStatus: 'pending',
      selectionPriority: '0',
    });
  };

  const openEdit = (p) => {
    setEditorError(null);
    setEditor({
      open: true,
      id: p.id,
      providerName: p.providerName,
      adapterName: p.adapterName,
      approvalStatus: p.approvalStatus,
      selectionPriority: String(p.selectionPriority ?? 0),
    });
  };

  const closeEditor = () => {
    if (savingEditor) return;
    setEditor(EMPTY_EDITOR);
    setEditorError(null);
  };

  const saveProvider = async (ev) => {
    ev.preventDefault();
    setEditorError(null);
    const name = editor.providerName.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{1,62}$/.test(name)) {
      setEditorError('Provider name must be 2–63 characters: lowercase letters, digits, hyphens or underscores.');
      return;
    }
    const adapterName = editor.adapterName.trim().toLowerCase();
    if (!adapterName) {
      setEditorError('Choose an adapter for this provider.');
      return;
    }
    const priority = Number(editor.selectionPriority);
    if (!Number.isInteger(priority) || priority < 0 || priority > 1000) {
      setEditorError('Selection priority must be an integer between 0 and 1000.');
      return;
    }
    setSavingEditor(true);
    try {
      const payload = {
        providerName: name,
        adapterName,
        approvalStatus: editor.approvalStatus,
        selectionPriority: priority,
      };
      if (editor.id !== null) payload.id = editor.id;
      const result = await callEndpoint('saveProvider', payload);
      if (result.autoDisabled) {
        toast.push('Provider saved, but it was disabled because it is not eligible to run.', 'info');
      } else {
        toast.push(editor.id === null ? 'Provider added.' : 'Provider updated.', 'success');
      }
      setEditor(EMPTY_EDITOR);
      await reload();
    } catch (err) {
      setEditorError(err.message || 'The provider could not be saved.');
    } finally {
      setSavingEditor(false);
    }
  };

  const testProvider = async (p) => {
    setBusy(`test:${p.id}`);
    setAction(null);
    try {
      const result = await callEndpoint('testProvider', { providerId: p.id });
      setAction({ providerId: p.id, ok: true, message: result.message || 'Provider connection test succeeded.', code: null });
      toast.push('Provider connection test succeeded.', 'success');
    } catch (err) {
      setAction({ providerId: p.id, ok: false, message: err.message || 'Provider connection test failed.', code: err.code || null });
      toast.push(err.message || 'Provider connection test failed.', 'error');
    } finally {
      setBusy(null);
      reload();
    }
  };

  const toggleProvider = async (p, enabled) => {
    setBusy(`toggle:${p.id}`);
    setAction(null);
    try {
      const result = await callEndpoint('setProviderStatus', { providerId: p.id, enabled });
      const dispatched = result.dispatchedPendingContent || 0;
      setAction({
        providerId: p.id,
        ok: true,
        message: enabled
          ? `Provider enabled.${dispatched > 0 ? ` ${dispatched} waiting item${dispatched === 1 ? '' : 's'} re-queued.` : ''}`
          : 'Provider disabled. New content will not use it.',
        code: null,
      });
      toast.push(enabled ? 'Provider enabled.' : 'Provider disabled.', 'success');
    } catch (err) {
      setAction({ providerId: p.id, ok: false, message: err.message || 'Could not update provider status.', code: err.code || null });
      toast.push(err.message || 'Could not update provider status.', 'error');
    } finally {
      setBusy(null);
      reload();
    }
  };

  const saveCredential = async (ev) => {
    ev.preventDefault();
    setCredentialError(null);
    setCredentialResult(null);
    const token = credentialToken.trim();
    // Clear the field immediately; the token is never kept in component state
    // after submission and is never displayed again.
    setCredentialToken('');
    if (!credentialProviderId) {
      setCredentialError('Choose a provider.');
      return;
    }
    if (!/^[\x21-\x7e]{8,512}$/.test(token)) {
      setCredentialError('API token must be 8–512 visible characters without whitespace.');
      return;
    }
    setCredentialSaving(true);
    try {
      const result = await callEndpoint('saveProviderCredential', {
        providerId: Number(credentialProviderId),
        apiToken: token,
      });
      setCredentialResult(result.message || 'Provider credential stored and verified.');
      toast.push('Provider credential stored and verified.', 'success');
      await reload();
    } catch (err) {
      setCredentialError(err.message || 'The provider credential could not be verified.');
      toast.push(err.message || 'The provider credential could not be verified.', 'error');
    } finally {
      setCredentialSaving(false);
    }
  };

  const saveRules = async (ev) => {
    ev.preventDefault();
    setRulesError(null);
    setSavingRules(true);
    try {
      const result = await callEndpoint('saveSettings', {
        providerSelectionMode: mode,
        defaultProviderId: defaultProviderId === '' ? null : Number(defaultProviderId),
      });
      const dispatched = result.dispatchedPendingContent || 0;
      toast.push(
        `Provider selection rules saved.${dispatched > 0 ? ` ${dispatched} waiting item${dispatched === 1 ? '' : 's'} re-queued.` : ''}`,
        'success',
      );
      await reload();
    } catch (err) {
      setRulesError(err.message || 'Could not save selection rules.');
    } finally {
      setSavingRules(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">
          Providers fail closed: a provider must be approved, have a verified adapter and verified secure credentials before use.
        </p>
        <div className="flex items-center gap-2">
          {isOwner ? (
            <Button size="sm" variant="primary" onClick={openAdd} disabled={Boolean(busy) || editor.open}>
              <PlusIcon size={15} /> Add provider
            </Button>
          ) : null}
          <Button size="sm" onClick={reload} loading={loading}>
            <RefreshIcon size={15} /> Refresh
          </Button>
        </div>
      </div>

      {error && !data ? <ErrorState error={error} onRetry={reload} /> : null}

      {!data && loading ? (
        <div className="space-y-3" aria-label="Loading providers">
          {[0, 1].map((i) => (
            <div key={i} className="glass p-4 space-y-3">
              <Skeleton style={{ width: '35%', height: 16 }} />
              <Skeleton style={{ width: '70%', height: 11 }} />
              <Skeleton style={{ height: 58, borderRadius: 12 }} />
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

          {!isOwner ? (
            <Notice tone="info">
              You are signed in as an administrator. Provider configuration, connection tests and enable/disable controls are owner-only.
            </Notice>
          ) : null}

          {data.credentialStorage && data.credentialStorage.available ? (
            <Notice tone="info">
              <strong>Credential storage: persistent kv (owner-approved interim).</strong> {data.credentialStorage.message}
            </Notice>
          ) : null}

          {data.credentialStorage && !data.credentialStorage.available ? (
            <Notice tone="warning">
              <strong>Secure credential storage is not available.</strong> {data.credentialStorage.message}
            </Notice>
          ) : null}

          {isOwner && data.credentialStorage && data.credentialStorage.available ? (
            <Card
              title="Store provider API token"
              subtitle="Owner-only. The token is sent directly to the backend, stored server-side in persistent kv, verified with a live API test, and never returned to this screen."
            >
              <form onSubmit={saveCredential} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field label="Provider" htmlFor="credential-provider" hint="Only registered adapters that support credential storage are accepted.">
                    <select
                      id="credential-provider"
                      className="select"
                      value={credentialProviderId}
                      onChange={(ev) => setCredentialProviderId(ev.target.value)}
                      disabled={credentialSaving}
                      required
                    >
                      <option value="">Select provider…</option>
                      {providers.map((p) => (
                        <option key={p.id} value={String(p.id)}>
                          {p.providerName} ({p.adapterName})
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="API token" htmlFor="credential-token" hint="8–512 visible characters. Cleared immediately after submission and never displayed again.">
                    <input
                      id="credential-token"
                      className="input mono"
                      type="password"
                      value={credentialToken}
                      onChange={(ev) => setCredentialToken(ev.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={512}
                      disabled={credentialSaving}
                      required
                    />
                  </Field>
                </div>
                <div className="notice notice-warning">
                  <div>
                    Submit only a freshly generated token directly here. Do not paste tokens into chat, source files, reports,
                    or logs. Providers remain disabled until verification succeeds and the owner explicitly enables them.
                  </div>
                </div>
                {credentialError ? (
                  <div className="notice notice-danger" role="alert">
                    <span style={{ marginTop: 2, flexShrink: 0 }}><AlertIcon size={16} /></span>
                    <div style={{ minWidth: 0 }}>{credentialError}</div>
                  </div>
                ) : null}
                {credentialResult ? (
                  <div className="notice notice-success" role="status">
                    <span style={{ marginTop: 2, flexShrink: 0 }}><CheckIcon size={16} /></span>
                    <div style={{ minWidth: 0 }}>{credentialResult}</div>
                  </div>
                ) : null}
                <Button type="submit" variant="primary" size="sm" loading={credentialSaving}>Store and verify token</Button>
              </form>
            </Card>
          ) : null}

          {editor.open && isOwner ? (
            <Card
              title={editor.id === null ? 'Add provider metadata' : `Edit provider metadata`}
              subtitle="Only non-secret metadata is configured here"
            >
              <form onSubmit={saveProvider} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field label="Provider name" htmlFor="provider-name" hint="2–63 lowercase letters, digits, hyphens or underscores.">
                    <input
                      id="provider-name"
                      className="input mono"
                      type="text"
                      value={editor.providerName}
                      onChange={(ev) => setEditor((prev) => ({ ...prev, providerName: ev.target.value }))}
                      placeholder="gplinks"
                      maxLength={63}
                      autoComplete="off"
                      disabled={savingEditor}
                      required
                    />
                  </Field>
                  <Field label="Adapter" htmlFor="provider-adapter" hint="Adapters are implemented; activation still requires live credential verification.">
                    <select
                      id="provider-adapter"
                      className="select"
                      value={editor.adapterName}
                      onChange={(ev) => setEditor((prev) => ({ ...prev, adapterName: ev.target.value }))}
                      disabled={savingEditor}
                    >
                      <option value="">Select adapter…</option>
                      {adapters.map((a) => (
                        <option key={a.adapterName} value={a.adapterName}>
                          {a.displayName} ({a.adapterName}) — {titleCase(a.verificationStatus)}
                        </option>
                      ))}
                      {editor.adapterName && !adapters.some((a) => a.adapterName === editor.adapterName) ? (
                        <option value={editor.adapterName}>{editor.adapterName} (not registered)</option>
                      ) : null}
                    </select>
                  </Field>
                  <Field label="Approval status" htmlFor="provider-approval" hint="Approval is metadata only; verified credentials and explicit enable are still required.">
                    <select
                      id="provider-approval"
                      className="select"
                      value={editor.approvalStatus}
                      onChange={(ev) => setEditor((prev) => ({ ...prev, approvalStatus: ev.target.value }))}
                      disabled={savingEditor}
                    >
                      {PROVIDER_APPROVAL_OPTIONS.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
                    </select>
                  </Field>
                  <Field label="Selection priority" htmlFor="provider-priority" hint="Integer 0–1000. Lower values are considered first.">
                    <input
                      id="provider-priority"
                      className="input"
                      type="number"
                      min="0"
                      max="1000"
                      step="1"
                      value={editor.selectionPriority}
                      onChange={(ev) => setEditor((prev) => ({ ...prev, selectionPriority: ev.target.value }))}
                      disabled={savingEditor}
                    />
                  </Field>
                </div>
                <div className="notice notice-info">
                  <div>
                    Never enter API keys, tokens, passwords or secret references here. Use the owner-only API token form
                    above; this endpoint rejects secret-like fields.
                  </div>
                </div>
                {editorError ? (
                  <div className="notice notice-danger" role="alert">
                    <span style={{ marginTop: 2, flexShrink: 0 }}><AlertIcon size={16} /></span>
                    <div style={{ minWidth: 0 }}>{editorError}</div>
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" variant="primary" size="sm" loading={savingEditor}>Save provider</Button>
                  <Button size="sm" onClick={closeEditor} disabled={savingEditor}>Cancel</Button>
                </div>
              </form>
            </Card>
          ) : null}

          <Card
            title="Configured providers"
            subtitle="Provider metadata, eligibility and credential status (secret values are never shown)"
          >
            {providers.length === 0 ? (
              <EmptyState
                icon={<PlugIcon size={22} />}
                title="No providers configured"
                message={isOwner ? 'Add provider metadata to review eligibility. Providers stay disabled until verified.' : 'No provider metadata has been added yet.'}
                action={isOwner ? <Button size="sm" variant="primary" onClick={openAdd}><PlusIcon size={14} /> Add provider</Button> : null}
              />
            ) : (
              <div className="space-y-3">
                {providers.map((p) => (
                  <ProviderCard
                    key={p.id}
                    provider={p}
                    isOwner={isOwner}
                    busy={busy}
                    action={action}
                    onTest={testProvider}
                    onToggle={toggleProvider}
                    onEdit={openEdit}
                  />
                ))}
              </div>
            )}
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card title="Default selection" subtitle="How LinkFlow chooses a short-link provider for new content">
              {isOwner ? (
                <form onSubmit={saveRules} className="space-y-3">
                  <Field label="Selection mode" htmlFor="selection-mode" hint={MODE_HELP[mode] || ''}>
                    <select
                      id="selection-mode"
                      className="select"
                      value={mode}
                      onChange={(ev) => setMode(ev.target.value)}
                      disabled={savingRules}
                    >
                      {SELECTION_MODES.map((m) => <option key={m} value={m}>{titleCase(m)}</option>)}
                    </select>
                  </Field>
                  <Field label="Default provider" htmlFor="default-provider" hint="Used by single/manual selection when eligible.">
                    <select
                      id="default-provider"
                      className="select"
                      value={defaultProviderId}
                      onChange={(ev) => setDefaultProviderId(ev.target.value)}
                      disabled={savingRules}
                    >
                      <option value="">None</option>
                      {providers.map((p) => (
                        <option key={p.id} value={String(p.id)}>
                          {p.providerName}{p.usable ? '' : ' (blocked)'}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {rulesError ? (
                    <div className="notice notice-danger" role="alert">
                      <span style={{ marginTop: 2, flexShrink: 0 }}><AlertIcon size={16} /></span>
                      <div style={{ minWidth: 0 }}>{rulesError}</div>
                    </div>
                  ) : null}
                  <Button type="submit" variant="primary" size="sm" loading={savingRules}>Save selection rules</Button>
                </form>
              ) : (
                <div className="space-y-2 text-[0.85rem]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted">Selection mode</span>
                    <Badge tone="info">{titleCase(rules.selectionMode)}</Badge>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted">Default provider</span>
                    <span className="font-semibold">
                      {providers.find((p) => p.id === rules.defaultProviderId)?.providerName || 'None'}
                    </span>
                  </div>
                  <p className="text-[0.74rem] text-muted">Only the owner can change provider selection rules.</p>
                </div>
              )}
            </Card>

            <Card title="Adapter registry" subtitle="Activation still requires approval, verified credentials and explicit enable">
              {adapters.length === 0 ? (
                <EmptyState icon={<PlugIcon size={22} />} title="No adapters registered" message="Only registered adapters can be attached to a provider." />
              ) : (
                <div className="space-y-2">
                  {adapters.map((a) => (
                    <div key={a.adapterName} className="rounded-xl px-3 py-2.5" style={{ background: 'var(--surface-soft)', border: '1px solid var(--border)' }}>
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-[0.88rem] font-semibold">{a.displayName} <span className="mono text-[0.72rem] text-muted">({a.adapterName})</span></span>
                        <Badge tone={a.verificationStatus === 'verified' ? 'success' : 'warning'}>{titleCase(a.verificationStatus)}</Badge>
                      </div>
                      <div className="text-[0.72rem] text-muted mt-1">
                        Reporting: {a.supportsReporting ? 'Supported' : 'Not available'} · Automatic selection: {a.allowAutomaticSelection ? 'Allowed' : 'Not allowed'}
                      </div>
                      {a.notes ? <div className="text-[0.72rem] text-muted mt-1">{a.notes}</div> : null}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
