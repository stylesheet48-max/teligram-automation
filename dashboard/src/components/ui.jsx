// Reusable UI primitives shared by all LinkFlow Admin screens.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, CopyIcon, InfoIcon, XIcon,
} from './Icons.jsx';
import { copyToClipboard } from '../lib/api.js';
import { contentStatusTone, publicationStatusTone, taskStatusTone, titleCase } from '../lib/format.js';

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

const ToastContext = createContext({ push: () => {} });

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const counter = useRef(0);

  const dismiss = useCallback((id) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const push = useCallback((message, tone = 'success') => {
    counter.current += 1;
    const id = counter.current;
    setToasts((list) => [...list.slice(-3), { id, message: String(message || ''), tone }]);
    window.setTimeout(() => {
      setToasts((list) => list.filter((t) => t.id !== id));
    }, tone === 'error' ? 6500 : 4200);
  }, []);

  const value = useMemo(() => ({ push }), [push]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-stack" aria-live="polite" aria-atomic="false">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.tone}`} role="status">
            <span className={t.tone === 'error' ? 'text-danger' : t.tone === 'info' ? 'text-accent' : 'text-success'} style={{ marginTop: 1 }}>
              {t.tone === 'error' ? <AlertIcon size={17} /> : t.tone === 'info' ? <InfoIcon size={17} /> : <CheckIcon size={17} />}
            </span>
            <span style={{ flex: 1, wordBreak: 'break-word' }}>{t.message}</span>
            <button type="button" className="btn btn-ghost btn-sm" style={{ minHeight: 26, padding: '0.15rem' }} onClick={() => dismiss(t.id)} aria-label="Dismiss notification">
              <XIcon size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

// ---------------------------------------------------------------------------
// Basics
// ---------------------------------------------------------------------------

export function Button({ children, variant = 'ghost', size = '', loading = false, disabled = false, className = '', type = 'button', ...rest }) {
  const classes = ['btn', variant !== 'ghost' ? `btn-${variant}` : '', size === 'sm' ? 'btn-sm' : '', className].filter(Boolean).join(' ');
  return (
    <button type={type} className={classes} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <span className="spinner" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

export function Card({ title, subtitle, actions, children, className = '', tone = null }) {
  return (
    <section className={`glass p-4 sm:p-5 ${className}`}>
      {(title || actions) ? (
        <div className="flex items-start justify-between gap-3 mb-3">
          <div style={{ minWidth: 0 }}>
            {title ? <h2 className="text-[0.98rem] font-bold leading-snug">{title}</h2> : null}
            {subtitle ? <p className="text-xs text-muted mt-0.5">{subtitle}</p> : null}
          </div>
          {actions ? <div className="flex items-center gap-2 flex-wrap justify-end">{actions}</div> : null}
        </div>
      ) : null}
      {tone === 'warning' ? <div className="notice notice-warning mb-3"><AlertIcon size={17} /><div>Warning</div></div> : null}
      {children}
    </section>
  );
}

export function Badge({ children, tone = 'muted', className = '' }) {
  return <span className={`badge badge-${tone} ${className}`}>{children}</span>;
}

export function StatusBadge({ status, kind = 'generic' }) {
  const tone = kind === 'content' ? contentStatusTone(status)
    : kind === 'publication' ? publicationStatusTone(status)
      : kind === 'task' ? taskStatusTone(status)
        : 'muted';
  const label = kind === 'generic' && status ? titleCase(status) : titleCase(status);
  return <Badge tone={tone}>{label}</Badge>;
}

export function Notice({ tone = 'info', icon = true, children, className = '' }) {
  const ToneIcon = tone === 'success' ? CheckIcon : tone === 'danger' || tone === 'warning' ? AlertIcon : InfoIcon;
  return (
    <div className={`notice notice-${tone} ${className}`} role={tone === 'danger' ? 'alert' : undefined}>
      {icon ? <span style={{ marginTop: 2, flexShrink: 0 }}><ToneIcon size={17} /></span> : null}
      <div style={{ minWidth: 0, flex: 1 }}>{children}</div>
    </div>
  );
}

export function InlineError({ error, onRetry = null, className = '' }) {
  if (!error) return null;
  return (
    <div className={`notice notice-danger ${className}`} role="alert">
      <span style={{ marginTop: 2, flexShrink: 0 }}><AlertIcon size={17} /></span>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="font-semibold text-[0.82rem]" style={{ wordBreak: 'break-word' }}>
          {error.message || 'Something went wrong.'}
        </div>
        {error.code ? <div className="text-[0.72rem] text-muted mt-0.5 mono">{error.code}</div> : null}
      </div>
      {onRetry ? <Button size="sm" onClick={onRetry}>Retry</Button> : null}
    </div>
  );
}

export function EmptyState({ icon = null, title, message = null, action = null }) {
  return (
    <div className="flex flex-col items-center justify-center text-center gap-2 py-8 px-3">
      {icon ? (
        <div className="media-thumb" style={{ width: 48, height: 48 }}>{icon}</div>
      ) : null}
      <div className="font-semibold text-[0.92rem]">{title}</div>
      {message ? <div className="text-xs text-muted" style={{ maxWidth: 360 }}>{message}</div> : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

export function Skeleton({ className = '', style = {} }) {
  return <div className={`skeleton ${className}`} style={style} aria-hidden="true" />;
}

export function SkeletonCards({ count = 3 }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3" aria-label="Loading">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="glass p-4 space-y-2">
          <Skeleton style={{ width: '45%', height: 12 }} />
          <Skeleton style={{ width: '72%', height: 22 }} />
          <Skeleton style={{ width: '60%', height: 10 }} />
        </div>
      ))}
    </div>
  );
}

export function PageLoading({ label = 'Loading…' }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-14 text-muted" role="status">
      <span className="spinner spinner-lg" aria-hidden="true" />
      <span className="text-sm">{label}</span>
    </div>
  );
}

export function ErrorState({ error, onRetry = null }) {
  return (
    <div className="glass p-6">
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="media-thumb" style={{ color: 'var(--danger)', width: 48, height: 48 }}><AlertIcon size={22} /></div>
        <div>
          <div className="font-bold">Could not load this page</div>
          <div className="text-sm text-muted mt-1" style={{ wordBreak: 'break-word' }}>{error?.message || 'Unexpected error.'}</div>
          {error?.code ? <div className="text-xs text-muted mono mt-1">{error.code}</div> : null}
        </div>
        {onRetry ? <Button variant="primary" onClick={onRetry}>Try again</Button> : null}
      </div>
    </div>
  );
}

export function Field({ label, hint = null, htmlFor, children, className = '' }) {
  return (
    <div className={className}>
      {label ? <label className="field-label" htmlFor={htmlFor}>{label}</label> : null}
      {children}
      {hint ? <div className="field-hint">{hint}</div> : null}
    </div>
  );
}

export function ToggleRow({ label, description = null, checked, onChange, disabled = false, id = undefined }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2.5">
      <div style={{ minWidth: 0 }}>
        <div className="text-sm font-semibold" id={id ? `${id}-label` : undefined}>{label}</div>
        {description ? <div className="text-xs text-muted mt-0.5">{description}</div> : null}
      </div>
      <button
        type="button"
        className="switch"
        role="switch"
        aria-checked={checked ? 'true' : 'false'}
        aria-label={label}
        aria-labelledby={id ? `${id}-label` : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      />
    </div>
  );
}

export function CopyButton({ text, label = 'Copy', size = 'sm' }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const onCopy = async () => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopied(true);
      toast.push('Copied to clipboard.', 'success');
      window.setTimeout(() => setCopied(false), 1600);
    } else {
      toast.push('Could not copy automatically. Select and copy the link manually.', 'error');
    }
  };
  return (
    <Button size={size} onClick={onCopy} disabled={!text} aria-label={label}>
      {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
      <span>{copied ? 'Copied' : label}</span>
    </Button>
  );
}

export function Pagination({ total, limit, offset, onChange, disabled = false }) {
  const safeTotal = Number.isFinite(total) ? total : 0;
  const from = safeTotal === 0 ? 0 : Math.min(offset + 1, safeTotal);
  const to = Math.min(offset + limit, safeTotal);
  const pages = Math.max(1, Math.ceil(safeTotal / limit));
  const page = Math.floor(offset / limit) + 1;
  const canPrev = !disabled && offset > 0;
  const canNext = !disabled && offset + limit < safeTotal;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
      <div className="text-xs text-muted" aria-live="polite">
        {safeTotal === 0 ? 'No results' : `Showing ${from}–${to} of ${safeTotal}`}
        {safeTotal > 0 ? <span className="hidden sm:inline"> · Page {page} of {pages}</span> : null}
      </div>
      <div className="flex items-center gap-2">
        <Button size="sm" onClick={() => onChange(Math.max(0, offset - limit))} disabled={!canPrev} aria-label="Previous page">
          <ChevronLeftIcon size={15} /> Prev
        </Button>
        <Button size="sm" onClick={() => onChange(offset + limit)} disabled={!canNext} aria-label="Next page">
          Next <ChevronRightIcon size={15} />
        </Button>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open, title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel',
  tone = 'primary', busy = false, confirmDisabled = false, onConfirm, onCancel, children = null,
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (ev) => {
      if (ev.key === 'Escape' && !busy) onCancel?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(ev) => {
        if (ev.target === ev.currentTarget && !busy) onCancel?.();
      }}
    >
      <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title">
        <h2 id="confirm-dialog-title" className="font-bold text-base">{title}</h2>
        {message ? <div className="text-sm text-muted mt-2 prewrap">{message}</div> : null}
        {children ? <div className="mt-3">{children}</div> : null}
        <div className="flex items-center justify-end gap-2 mt-5">
          <Button onClick={onCancel} disabled={busy} autoFocus>{cancelLabel}</Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} loading={busy} disabled={confirmDisabled}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function SegmentedControl({ options, value, onChange, ariaLabel = undefined }) {
  return (
    <div className="seg" role="tablist" aria-label={ariaLabel}>
      {options.map(([val, label]) => (
        <button
          key={val}
          type="button"
          role="tab"
          aria-selected={value === val ? 'true' : 'false'}
          className={`seg-btn ${value === val ? 'active' : ''}`}
          onClick={() => onChange(val)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
