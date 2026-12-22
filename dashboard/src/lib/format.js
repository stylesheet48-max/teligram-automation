// Display formatting, labels, status tones and safe clipboard/download helpers.
// Tones map to the badge classes defined in styles.css:
// success | warning | danger | info | purple | muted.

export const CONTENT_STATUSES = [
  'received',
  'validating',
  'validated',
  'provider_pending',
  'shortening',
  'ready',
  'publishing',
  'published',
  'retry_wait',
  'failed',
  'rejected',
];

export const PUBLICATION_STATUSES = [
  'pending',
  'publishing',
  'published',
  'retry_wait',
  'failed',
  'unknown_needs_reconciliation',
];

export const PROVIDER_APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'suspended'];
export const SELECTION_MODES = ['manual', 'single', 'automatic'];
export const ADMIN_ROLES = ['admin', 'owner'];
export const CONTENT_TYPES = ['video', 'website'];

export const CONTENT_STATUS_OPTIONS = CONTENT_STATUSES;
export const PUBLICATION_STATUS_OPTIONS = PUBLICATION_STATUSES;
export const PROVIDER_APPROVAL_OPTIONS = PROVIDER_APPROVAL_STATUSES;

const STATUS_LABELS = {
  received: 'Received',
  validating: 'Validating',
  validated: 'Validated',
  provider_pending: 'Awaiting provider',
  shortening: 'Shortening',
  ready: 'Ready',
  publishing: 'Publishing',
  published: 'Published',
  retry_wait: 'Retry wait',
  failed: 'Failed',
  rejected: 'Rejected',
  pending: 'Pending',
  approved: 'Approved',
  suspended: 'Suspended',
  unknown_needs_reconciliation: 'Needs reconciliation',
  queued: 'Queued',
  scheduled: 'Scheduled',
  running: 'Running',
  done: 'Done',
  active: 'Active',
  inactive: 'Inactive',
  disabled: 'Disabled',
  enabled: 'Enabled',
  verified: 'Verified',
  unverified: 'Unverified',
  unknown: 'Unknown',
  missing: 'Missing',
};

const ACTION_LABELS = {
  'owner.bootstrap': 'Owner bootstrapped',
  'content.received': 'Content received',
  'content.retry': 'Content retry requested',
  'group.save': 'Group saved',
  'group.test': 'Group connection tested',
  'settings.update': 'Settings updated',
  'provider.save': 'Provider saved',
  'provider.credential.save': 'Provider credential stored',
  'provider.credential.remove': 'Provider credential removed',
  'provider.test': 'Provider tested',
  'provider.enable': 'Provider enabled',
  'provider.disable': 'Provider disabled',
  'admin.add': 'Administrator added',
  'admin.disable': 'Administrator disabled',
  'admin.enable': 'Administrator enabled',
};

export const ACTIVITY_ACTIONS = Object.keys(ACTION_LABELS);

export function titleCase(value) {
  if (value === null || value === undefined || value === '') return '—';
  const s = String(value);
  if (STATUS_LABELS[s]) return STATUS_LABELS[s];
  return s
    .replace(/[_.-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export const humanize = titleCase;

export function contentTypeLabel(value) {
  if (value === 'video') return 'Video';
  if (value === 'website') return 'Website';
  if (!value) return '—';
  return titleCase(value);
}

export function mediaLabel(value) {
  if (value === 'photo') return 'Photo';
  if (value === 'video') return 'Video';
  if (value === 'none' || !value) return 'Text only';
  return titleCase(value);
}

export function taskTypeLabel(taskType) {
  switch (taskType) {
    case 'processContent': return 'Process content';
    case 'generateShortLink': return 'Generate short link';
    case 'publishContent': return 'Publish content';
    case 'retryPublication': return 'Retry publication';
    case 'syncEarnings': return 'Sync earnings';
    default: return titleCase(taskType);
  }
}

export function actionLabel(action) {
  if (ACTION_LABELS[action]) return ACTION_LABELS[action];
  return titleCase(action);
}

export function contentStatusTone(status) {
  switch (status) {
    case 'published':
      return 'success';
    case 'failed':
    case 'rejected':
      return 'danger';
    case 'retry_wait':
    case 'provider_pending':
      return 'warning';
    case 'validating':
    case 'shortening':
    case 'publishing':
      return 'purple';
    case 'received':
    case 'validated':
    case 'ready':
      return 'info';
    default:
      return 'muted';
  }
}

export function publicationStatusTone(status) {
  switch (status) {
    case 'published':
      return 'success';
    case 'failed':
      return 'danger';
    case 'retry_wait':
    case 'pending':
      return 'warning';
    case 'publishing':
      return 'info';
    case 'unknown_needs_reconciliation':
      return 'purple';
    default:
      return 'muted';
  }
}

export function taskStatusTone(status) {
  switch (status) {
    case 'done':
      return 'success';
    case 'failed':
      return 'danger';
    case 'queued':
    case 'scheduled':
      return 'warning';
    case 'running':
      return 'info';
    default:
      return 'muted';
  }
}

// Generic tone helper kept for callers that render non-status values.
export function statusTone(status) {
  if (PUBLICATION_STATUSES.includes(status)) return publicationStatusTone(status);
  if (CONTENT_STATUSES.includes(status)) return contentStatusTone(status);
  if (['queued', 'scheduled', 'running', 'done'].includes(status)) return taskStatusTone(status);
  switch (status) {
    case 'approved':
    case 'active':
    case 'verified':
    case 'enabled':
    case 'usable':
      return 'success';
    case 'rejected':
    case 'suspended':
    case 'disabled':
      return 'danger';
    case 'pending':
    case 'unverified':
      return 'warning';
    default:
      return 'muted';
  }
}

export function formatDateTime(value) {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

export function formatRelative(value) {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const diffSec = Math.round((Date.now() - d.getTime()) / 1000);
  if (Math.abs(diffSec) < 45) return 'just now';
  const mins = Math.round(diffSec / 60);
  if (Math.abs(mins) < 60) return mins > 0 ? `${mins}m ago` : `in ${-mins}m`;
  const hours = Math.round(mins / 60);
  if (Math.abs(hours) < 24) return hours > 0 ? `${hours}h ago` : `in ${-hours}h`;
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 14) return days > 0 ? `${days}d ago` : `in ${-days}d`;
  return formatDateTime(d);
}

export function formatNumber(value) {
  if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return 'Not available';
  try {
    return new Intl.NumberFormat().format(Number(value));
  } catch {
    return String(value);
  }
}

export function formatCount(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return formatNumber(value);
}

export function formatMoney(amount, currency = null) {
  if (amount === null || amount === undefined || amount === '' || !Number.isFinite(Number(amount))) return 'Not available';
  const cur = typeof currency === 'string' && currency.trim() ? currency.trim().toUpperCase() : null;
  if (!cur) return String(amount);
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur }).format(Number(amount));
  } catch {
    return `${Number(amount)} ${cur}`;
  }
}

export const formatCurrency = formatMoney;

export function formatBytes(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function truncate(value, max = 48) {
  const s = String(value ?? '');
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(0, max - 1))}…`;
}

export function shortDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toISOString().slice(0, 10);
}

export function isSafeHttpUrl(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim());
}

export async function copyText(text) {
  const value = String(text ?? '');
  if (!value) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to the legacy copy path (WebViews without clipboard permission).
  }
  try {
    if (typeof document === 'undefined') return false;
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function downloadJson(filename, data) {
  downloadBlob(filename, JSON.stringify(data, null, 2), 'application/json');
}

export function downloadText(filename, text, mime = 'text/plain;charset=utf-8') {
  downloadBlob(filename, text, mime);
}

function downloadBlob(filename, content, mime) {
  try {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1200);
    return true;
  } catch {
    return false;
  }
}
