// Typed application errors used inside handlers, tasks and endpoints.
// `code` matches the public error-code allowlist in API.md.

export class AppError extends Error {
  constructor(code, message, details = null) {
    super(message || code);
    this.name = 'AppError';
    this.code = code || 'INTERNAL_ERROR';
    this.details = details;
  }
}

export function appError(code, message, details = null) {
  return new AppError(code, message, details);
}

export function asAppError(err, fallbackCode = 'INTERNAL_ERROR', fallbackMessage = 'An unexpected error occurred.') {
  if (err instanceof AppError) return err;
  return new AppError(fallbackCode, fallbackMessage, { cause: err && err.message ? String(err.message) : undefined });
}

// Codes that represent expected client/configuration outcomes. They are
// returned to clients as EndpointError and do not need an error_logs row.
export const CLIENT_ERROR_CODES = Object.freeze(new Set([
  'AUTH_REQUIRED',
  'ADMIN_ONLY',
  'OWNER_ONLY',
  'SETUP_DISABLED',
  'SETUP_COMPLETED',
  'INVALID_INPUT',
  'INVALID_URL',
  'DUPLICATE_CONTENT',
  'CONTENT_NOT_FOUND',
  'ALREADY_PUBLISHED',
  'PUBLICATION_RECONCILIATION_REQUIRED',
  'PROVIDER_DISABLED',
  'PROVIDER_NOT_APPROVED',
  'PROVIDER_CREDENTIALS_UNAVAILABLE',
  'RATE_LIMITED',
  'INVALID_PIN',
  'PIN_NOT_CONFIGURED',
  'SESSION_REQUIRED',
  'SESSION_EXPIRED',
  'SESSION_REVOKED',
  'SESSION_INVALID',
  'BACKUP_INVALID',
]));

// Codes that should be written to error_logs when they surface at an endpoint.
export const LOGGED_ERROR_CODES = Object.freeze(new Set([
  'PROVIDER_API_ERROR',
  'TELEGRAM_API_ERROR',
  'TASK_QUEUE_ERROR',
  'INTERNAL_ERROR',
]));
