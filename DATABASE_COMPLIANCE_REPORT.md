# Database Compliance Report

> **Post-implementation update (2026-12-19):** Historical snapshot. `provider_credentials.secret_reference` is used only as an opaque pointer (`kv:provider:<adapter>:api_token`) after live validation; provider API tokens live only in persistent `kv` via the owner-only endpoint. No schema/token-column change was made and no migration was executed. Current status: [PROVIDER_FINAL_READINESS.md](./PROVIDER_FINAL_READINESS.md).

**Audit date:** 2026-12-18  
**Specification:** `DATABASE.md` (v1.0), `ARCHITECTURE.md` §3/§6, `API.md` §6, `SECURITY.md` §3/§4.  
**Schema file:** `tgcloud/schema.js` (platform `sdk/db` DSL, SQLite-backed Telegram Serverless DB).

## 1. Overall status

| Rule | Status | Evidence |
|---|---|---|
| Use official platform schema DSL | PASS | `table`, `integer`, `text`, `real`, `boolean`, `index`, `uniqueIndex`, `sql` from `sdk/db` |
| All database calls asynchronous | PASS | Every select/insert/update/delete/`$count` awaited in `tgcloud/`; tests run async mock |
| No foreign keys assumed | PASS | Zero `.references()`/`foreignKey()`; relationships enforced in `repository.js`, `group-service.js`, `publisher.js`, `auth.js` |
| Telegram IDs stored as TEXT | PASS | `admins.telegram_id`, `groups.telegram_group_id`, `content.source_chat_id/source_message_id/sender_telegram_id`, `publications.destination_group_id/destination_message_id` |
| Timestamps UTC Unix seconds consistently | PASS | Helper columns use `integer(..., { mode: 'timestamp' })`; defaults `sql\`(unixepoch())\`` |
| Indexes for status, creation time, lookup keys | PASS | See §3; added `idx_publications_created_at` to resolve creation-time ordering |
| Never store bot tokens/provider secrets plaintext | PASS | No token/secret columns; `provider_credentials.secret_reference` only; `settings` non-secret; tests/response scans confirm |
| Relationships/cleanup enforced in services | PASS | Parent-before-child inserts; missing-child lookups tolerate null; uniqueness constraints; conditional updates; no orphan cleanup requirement beyond tested flows |
| Cloud migration rules followed | BLOCKED | No cloud migration executed without approval; schema diff/apply pending deployment approval |

## 2. Table-by-table compliance

| Table | Required columns from `DATABASE.md` | Implementation status | Notes |
|---|---|---|---|
| `admins` | id, telegram_id unique TEXT, username, role, status, created_at, updated_at | PASS | All present; `telegram_id` `.notNull().unique()`; role/status defaults `admin`/`active`; initialized owner created active/owner |
| `groups` | id, telegram_group_id unique TEXT, group_name, group_type, status, last_checked_at, created_at, updated_at | PASS | All present; index `(group_type,status)` supports active-group lookup; single-active-per-type rule enforced in `group-service.js` and tested |
| `content` | id, source_chat_id, source_message_id, sender_telegram_id, title, description, original_url, content_type, processing_status, idempotency_key unique, last_error, created_at, updated_at | PASS | Unique `idempotency_key`; unique index `(source_chat_id, source_message_id)`; indexes `processing_status` and `created_at`; content_type validated `video`/`website` |
| `media` | id, content_id, telegram_file_id, file_unique_id, media_type, file_size, created_at | PASS | All present; index on `content_id`; handler persists file_id metadata only and never downloads |
| `providers` | id, provider_name unique, adapter_name, enabled default false, approval_status, selection_priority, created_at, updated_at | PASS | All present; defaults disabled/pending; defaults seeded idempotently disabled/pending |
| `provider_credentials` | id, provider_id, secret_reference only, credential_status, updated_at | PASS | All present; unique index on `provider_id`; `secret_reference` stays null because no secure platform mechanism exists |
| `provider_rules` | id, selection_mode, default_provider_id, updated_at | PASS | All present; selection_mode validated `manual`/`single`/`automatic`; defaults manual/null |
| `short_links` | id, content_id, provider_id, original_url, short_url, provider_link_id, status, created_at | PASS | All present; indexes on `content_id` and `status`; URL validated before insert |
| `provider_logs` | id, provider_id, content_id, request_status, error_code, created_at | PASS | All present; index on `content_id`; no credentials/headers/response bodies stored; redaction tests |
| `publications` | id, content_id unique, destination_group_id, destination_message_id, publication_status, attempts, last_error, published_at, updated_at | PASS (plus `created_at` per conflict C-01) | All required columns present; `content_id` `.notNull().unique()`; indexes on status, `created_at`, `updated_at`; all six statuses used |
| `task_records` | id, content_id, task_type, task_status, attempts, max_attempts, next_run_at, last_error, created_at, updated_at | PASS | All present; indexes on task_status, next_run_at, content_id |
| `provider_earnings` | id, provider_id, report_date, reported_clicks, valid_visits, reported_earnings, currency, synced_at | PASS | All present; unique `(provider_id, report_date)`; reporting disabled until verified |
| `activity_logs` | id, admin_id, action, target_type, target_id, created_at | PASS | All present; created_at index; actions logged for auth/group/settings/provider/admin/retry/bootstrap events |
| `error_logs` | id, module, error_code, error_message (redacted), content_id, created_at | PASS | All present; created_at and module indexes; `logger.js` redacts before insert |
| `settings` | id, setting_key unique, setting_value, updated_at | PASS | All present; reserved keys `bootstrap:owner`, `automation_paused`, `notify_on_failure`, `allow_http_urls`, `provider_selection_mode`, `default_provider_id` handled as non-secret JSON/config values |

## 3. Required indexes and constraints

| Requirement | Name in schema | Status |
|---|---|---|
| Unique `content (source_chat_id, source_message_id)` | `uq_content_source_message` | PASS |
| Unique `content.idempotency_key` | column `.unique()` | PASS |
| Index `content.processing_status` | `idx_content_processing_status` | PASS |
| Index `content.created_at` | `idx_content_created_at` | PASS |
| Index `task_records.task_status` | `idx_task_records_task_status` | PASS |
| Index `task_records.next_run_at` | `idx_task_records_next_run_at` | PASS |
| Index `publications.publication_status` | `idx_publications_publication_status` | PASS |
| Index `short_links.content_id` | `idx_short_links_content_id` | PASS |
| Unique `(provider_id, report_date)` | `uq_provider_earnings_provider_date` | PASS |
| Additional lookup/status indexes | `idx_groups_type_status`, `idx_media_content_id`, `uq_provider_credentials_provider`, `idx_short_links_status`, `idx_provider_logs_content_id`, `idx_task_records_content_id`, `idx_activity_logs_created_at`, `idx_error_logs_created_at`, `idx_error_logs_module`, `idx_publications_updated_at`, `idx_publications_created_at` | PASS (extra indexes support queries/ordering) |

- `publications.content_id` unique prevents a second publication workflow for the same content row.
- `provider_credentials.provider_id` unique ensures one credential-status row per provider.
- No table-level check constraints are required by spec; enum-like values are validated in services/constants/serializers/tests.

## 4. Conflict C-01 resolution: `publications.created_at`

- `API.md` §6 requires stable pagination ordering by creation timestamp and ID.
- `DATABASE.md` §2 lists `publications` columns without `created_at`, while §1 says add indexes for status, creation time, and lookup keys. Ordering by `updated_at` is not creation-stable because updates mutate it.
- **Resolution:** added `createdAt: createdAt()` (timestamp, non-null, default `unixepoch()`), index `idx_publications_created_at`, write timestamp in `handlers/message.js`, `ensurePublication`, and test seeding; added `createdAt` to `publicationDto`; `getPublications` now orders `desc(publications.createdAt), desc(publications.id)`.
- Migration implication: adding a column/index is additive and supported by `tgcloud migrate`, but migration has **not** been run; deployment requires explicit approval and cloud schema diff review.

## 5. Security-related database checks

| Check | Status | Evidence |
|---|---|---|
| No plaintext bot/provider secrets in columns/settings | PASS | Schema audit; `provider_credentials.secret_reference` null; settings only non-secret JSON; security tests |
| Provider log minimization/redaction | PASS | `provider_logs` stores only status/error code; `logError` redacts; no headers/responses persisted |
| Error log redaction/truncation | PASS | `redact`/`redactError`, limits in `constants.js`/`logger.js`; tests verify token/secret removal |
| Activity audit trail | PASS | `logActivity` on bootstrap, content received/retry, group save/test, settings update, provider save/test/status, admin add/disable/enable |
| Parameterized queries / no SQL injection | PASS | Query builder parameterizes values; allowlisted enum/string filters; `security.test.js` metacharacter test |
| Time conversion consistency | PASS | Builder `timestamp` mode returns `Date`; serializers emit ISO via `toIso`; UTC seconds stored |
| `bootstrap:owner` atomic claim | PASS | Unique `setting_key` + `onConflictDoNothing().returning()`; stores only winning Telegram ID; replay/race tests |

## 6. Pending migration and verification requirements

Production migration is **BLOCKED** pending explicit user approval and cloud access. Before running:

1. Review schema diff (`tgcloud status` / `tgcloud diff`) including the additive `publications.created_at` column/index.
2. Confirm compatibility with existing production rows (default `unixepoch()` populates new non-null values; verify behavior on the target platform).
3. Verify backup/export capability per `DEPLOYMENT.md` §7 (platform backup API not documented; must not assume local SQLite copy).
4. Obtain explicit approval, run `tgcloud migrate`, verify all 15 tables + indexes + queries.
