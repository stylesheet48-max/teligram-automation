# LinkFlow Bot — Database Specification

**Version:** 1.0

## 1. Database Rules

- Use the database API and schema DSL from the actual official scaffold.
- All database calls are asynchronous.
- Do not assume foreign-key support.
- Enforce relationships and cleanup in application services.
- Store Telegram IDs as TEXT to avoid numeric precision issues.
- Store timestamps as UTC Unix seconds or ISO-8601 consistently.
- Add indexes for status, creation time, and lookup keys.
- Do not store bot tokens or provider API secrets as plaintext.

## 2. Tables

### admins
- `id`: primary identifier.
- `telegram_id`: unique Telegram user ID (TEXT).
- `username`: optional display username.
- `role`: `owner` or `admin`.
- `status`: `active` or `disabled`.
- `created_at`, `updated_at`.

### groups
- `id`.
- `telegram_group_id`: unique Telegram chat ID (TEXT).
- `group_name`.
- `group_type`: `source` or `destination`.
- `status`.
- `last_checked_at`.
- `created_at`, `updated_at`.

Business rule: at most one active source and one active destination group for the initial release.

### content
- `id`.
- `source_chat_id`.
- `source_message_id`.
- `sender_telegram_id`.
- `title`.
- `description`.
- `original_url`.
- `content_type`: `video` or `website`.
- `processing_status`.
- `idempotency_key`: unique.
- `last_error`.
- `created_at`, `updated_at`.

Unique constraint: `(source_chat_id, source_message_id)`.

### media
- `id`.
- `content_id`.
- `telegram_file_id`.
- `file_unique_id`.
- `media_type`: `photo`, `video`, `document`, `none`.
- `file_size`.
- `created_at`.

### providers
- `id`.
- `provider_name`: unique.
- `adapter_name`.
- `enabled`: boolean, default false.
- `approval_status`: `pending`, `approved`, `rejected`, `suspended`.
- `selection_priority`.
- `created_at`, `updated_at`.

### provider_credentials
- `id`.
- `provider_id`.
- `secret_reference` only.
- `credential_status`.
- `updated_at`.

Do not persist the secret itself unless the platform explicitly provides a suitable encrypted secret facility and the design has been reviewed.

### provider_rules
- `id`.
- `selection_mode`: `manual`, `single`, or policy-approved `automatic`.
- `default_provider_id`.
- `updated_at`.

### short_links
- `id`.
- `content_id`.
- `provider_id`.
- `original_url`.
- `short_url`.
- `provider_link_id`.
- `status`.
- `created_at`.

### provider_logs
- `id`.
- `provider_id`.
- `content_id`.
- `request_status`.
- `error_code`.
- `created_at`.

Never store secret-bearing request/response headers or full credential values.

### publications
- `id`.
- `content_id`: unique for the initial one-destination workflow.
- `destination_group_id`.
- `destination_message_id`.
- `publication_status`.
- `attempts`.
- `last_error`.
- `published_at`.
- `updated_at`.

Statuses include `pending`, `publishing`, `published`, `retry_wait`, `failed`, `unknown_needs_reconciliation`.

### task_records
- `id`.
- `content_id`.
- `task_type`.
- `task_status`.
- `attempts`.
- `max_attempts`.
- `next_run_at`.
- `last_error`.
- `created_at`, `updated_at`.

### provider_earnings
- `id`.
- `provider_id`.
- `report_date`.
- `reported_clicks`.
- `valid_visits`.
- `reported_earnings`.
- `currency`.
- `synced_at`.

Unique constraint: `(provider_id, report_date)` when reports are daily aggregates.

### activity_logs
- `id`.
- `admin_id`.
- `action`.
- `target_type`.
- `target_id`.
- `created_at`.

### error_logs
- `id`.
- `module`.
- `error_code`.
- `error_message` (redacted).
- `content_id`.
- `created_at`.

### settings
- `id`.
- `setting_key`: unique.
- `setting_value`.
- `updated_at`.

Never use settings as an unencrypted secret store.

Reserved settings keys:
- `bootstrap:owner` — non-secret atomic claim written by `initializeOwner` holding `{ "telegramId": "<configured owner id>" }`. It prevents concurrent or replayed first-owner initialization; it is not a credential.
- `automation_paused`, `notify_on_failure`, `allow_http_urls`, `provider_selection_mode`, `default_provider_id` — non-secret runtime configuration.

## 3. Indexes

At minimum:
- Unique `(source_chat_id, source_message_id)`.
- Unique `idempotency_key`.
- Index `content.processing_status`.
- Index `content.created_at`.
- Index `task_records.task_status`.
- Index `task_records.next_run_at`.
- Index `publications.publication_status`.
- Index `short_links.content_id`.
- Unique `(provider_id, report_date)` for earnings aggregates.

## 4. Migration Rules

1. Generate schema using the official platform schema API.
2. Inspect the schema diff.
3. Confirm compatibility with current production data.
4. Back up/export data if supported and required.
5. Run migration only after explicit approval.
6. Verify tables and indexes after migration.

Do not assume a local SQLite file can be copied into the platform database.
