// Shared constants and allowlists for LinkFlow Bot.

export const CONTENT_STATUS = Object.freeze({
  RECEIVED: 'received',
  VALIDATING: 'validating',
  VALIDATED: 'validated',
  PROVIDER_PENDING: 'provider_pending',
  SHORTENING: 'shortening',
  READY: 'ready',
  PUBLISHING: 'publishing',
  PUBLISHED: 'published',
  RETRY_WAIT: 'retry_wait',
  FAILED: 'failed',
  REJECTED: 'rejected',
});

export const CONTENT_STATUSES = Object.freeze(Object.values(CONTENT_STATUS));

// Internal storage type (kept for Telegram post rendering). Categories carry
// the user-facing content classification.
export const CONTENT_TYPES = Object.freeze(['video', 'website']);

// Built-in content categories required by the product. Custom categories are
// stored in the `categories` table and validated separately.
export const CONTENT_CATEGORIES = Object.freeze([
  'videos',
  'images',
  'documents',
  'links',
  'text-posts',
]);

export const CONTENT_CATEGORY_LABELS = Object.freeze({
  videos: 'Videos',
  images: 'Images',
  documents: 'Documents/Files',
  links: 'Links',
  'text-posts': 'Text Posts',
});

// Legacy/alias labels accepted during intake and mapped to built-ins so old
// submissions and existing rows keep working.
export const CATEGORY_ALIASES = Object.freeze({
  video: 'videos',
  image: 'images',
  photo: 'images',
  document: 'documents',
  file: 'documents',
  files: 'documents',
  link: 'links',
  news: 'links',
  tutorial: 'links',
  promotion: 'links',
  website: 'links',
  general: 'links',
  text: 'text-posts',
  'text post': 'text-posts',
  'text-posts': 'text-posts',
  other: 'links',
  entertainment: 'videos',
});

export const DEFAULT_CONTENT_CATEGORY = 'links';
export const CATEGORY_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,39}$/;

export const PUBLICATION_STATUS = Object.freeze({
  PENDING: 'pending',
  PUBLISHING: 'publishing',
  PUBLISHED: 'published',
  RETRY_WAIT: 'retry_wait',
  FAILED: 'failed',
  UNKNOWN_NEEDS_RECONCILIATION: 'unknown_needs_reconciliation',
});

export const PUBLICATION_STATUSES = Object.freeze(Object.values(PUBLICATION_STATUS));

export const PROVIDER_APPROVAL = Object.freeze({
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  SUSPENDED: 'suspended',
});

export const PROVIDER_APPROVAL_STATUSES = Object.freeze(Object.values(PROVIDER_APPROVAL));

export const CREDENTIAL_STATUS = Object.freeze({
  MISSING: 'missing',
  VERIFIED: 'verified',
  REJECTED: 'rejected',
});

export const ADMIN_ROLES = Object.freeze(['owner', 'admin']);
export const ADMIN_STATUSES = Object.freeze(['active', 'disabled']);
export const GROUP_TYPES = Object.freeze(['source', 'destination']);
export const GROUP_STATUSES = Object.freeze(['active', 'inactive']);

export const SELECTION_MODES = Object.freeze(['manual', 'single', 'automatic']);

export const TASK_TYPE = Object.freeze({
  PROCESS_CONTENT: 'processContent',
  GENERATE_SHORT_LINK: 'generateShortLink',
  PUBLISH_CONTENT: 'publishContent',
  RETRY_PUBLICATION: 'retryPublication',
  SYNC_EARNINGS: 'syncEarnings',
});

export const TASK_STATUS = Object.freeze({
  QUEUED: 'queued',
  SCHEDULED: 'scheduled',
  RUNNING: 'running',
  DONE: 'done',
  FAILED: 'failed',
});

export const SETTING_KEY = Object.freeze({
  AUTOMATION_PAUSED: 'automation_paused',
  NOTIFY_ON_FAILURE: 'notify_on_failure',
  ALLOW_HTTP_URLS: 'allow_http_urls',
  ALLOW_HTTP_MEDIA: 'allow_http_media',
  MAX_PUBLICATION_RETRIES: 'max_publication_retries',
});

// Bounded retry policy: at most two retries after the initial send attempt
// (30s, 2m). Attempt 3 is terminal. Delays respect Telegram retry_after.
export const MAX_PUBLICATION_RETRIES = 2;
export const PUBLICATION_RETRY_DELAYS = Object.freeze([30, 120]);
export const MAX_PUBLICATION_ATTEMPTS = MAX_PUBLICATION_RETRIES + 1;

// Stored in the settings table as JSON strings. API responses use camelCase.
// Provider selection lives in the provider_rules table (see lib/providers/rules.js).
export const SETTING_DEFAULTS = Object.freeze({
  automationPaused: false,
  notifyOnFailure: true,
  allowHttpUrls: false,
  allowHttpMedia: false,
  maxPublicationRetries: MAX_PUBLICATION_RETRIES,
});

export const SETTING_API_TO_DB = Object.freeze({
  automationPaused: SETTING_KEY.AUTOMATION_PAUSED,
  notifyOnFailure: SETTING_KEY.NOTIFY_ON_FAILURE,
  allowHttpUrls: SETTING_KEY.ALLOW_HTTP_URLS,
  allowHttpMedia: SETTING_KEY.ALLOW_HTTP_MEDIA,
  maxPublicationRetries: SETTING_KEY.MAX_PUBLICATION_RETRIES,
});

// Exact required publication brand footer + monetization disclosure.
export const POST_FIXED_FOOTER = 'Shared via STYLE SHEET | AI Automation. Some links may be monetized. Please review the destination before continuing.';

// Application PIN lock & session policy (enforced in the Mini App and backend).
export const APP_PIN_LENGTH = 4;
export const SESSION_TTL_HOURS = 12;
export const AUTO_LOCK_MINUTES = 1;
export const MAX_PIN_ATTEMPTS = 5;
export const PIN_LOCKOUT_SECONDS = 15 * 60;

// Generic endpoint rate limiting (per verified administrator).
export const RATE_LIMIT_WINDOW_SECONDS = 60;
export const RATE_LIMIT_DEFAULT_MAX = 120;
export const RATE_LIMIT_SENSITIVE_MAX = 20;

// Earnings freshness threshold: data older than this is marked stale.
export const EARNINGS_STALE_HOURS = 24;

export const LIMITS = Object.freeze({
  DEFAULT_PAGE_SIZE: 25,
  MAX_PAGE_SIZE: 100,
  MAX_TITLE_LENGTH: 300,
  MAX_DESCRIPTION_LENGTH: 3000,
  MAX_URL_LENGTH: 2048,
  TITLE_MIN_LENGTH: 1,
  DESCRIPTION_MIN_LENGTH: 1,
  MAX_LOG_MESSAGE_LENGTH: 500,
  MAX_USERNAME_LENGTH: 64,
  MAX_CATEGORY_LENGTH: 40,
  MAX_BACKUP_ROWS: 5000,
});

// Task platform limits: tasks.enqueue accepts at most 10 calls per module run.
export const MAX_ENQUEUES_PER_RUN = 8;

// Staleness thresholds (seconds) for recoverPending.
export const STALE_QUEUED_TASK_SECONDS = 300;
export const STALE_RUNNING_TASK_SECONDS = 900;
export const STALE_PUBLISHING_SECONDS = 900;

// Bounded page sizes for recovery passes.
export const RECOVERY_BATCH_SIZE = 50;

export const TELEGRAM_MAX_TEXT_LENGTH = 4096;
export const TELEGRAM_MAX_CAPTION_LENGTH = 1024;

export const SETTINGS_TABLE_LOCK_KEY = 'bootstrap:owner';
