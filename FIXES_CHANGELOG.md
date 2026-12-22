# LinkFlow Bot — Fixes Changelog

**Date:** 2026-12-18 (updated 2026-12-19 for Telegram configuration audit)  
**Scope:** All local audit and finalization fixes across security, reliability, database/API ordering, dashboard, tests, Telegram configuration validation, and documentation. No production deployment, migration, webhook, GitHub, release, BotFather, Telegram login, or CLI token operation was performed (approval boundaries preserved).

## Telegram Configuration Audit Fixes (2026-12-19)

**Target confirmed:** one bot `@Stylesheet_user_bot`; source = group/supergroup only; destination = channel only; same bot administrator in both; `@Stylesheet_admin_bot` excluded; Serverless waitlist architecture preserved.

- **Updated `tgcloud/lib/owner-config.js`:** reset `initialOwnerTelegramId` to `''` pending user confirmation of the exact numeric Telegram Owner ID. Empty/malformed keeps first-owner initialization disabled (fail-closed; `initializeOwner` returns `SETUP_DISABLED`).
- **Rewrote `tgcloud/lib/group-service.js`:** `checkGroupConnection(telegramGroupId, { groupType })` now always calls Telegram `api.getChat({ chat_id })` and enforces the returned `chat.type`:
  - source role: `group` or `supergroup` only;
  - destination role: `channel` only;
  - unsupported/missing type or `getChat` failure returns `ok: false` with a redacted error;
  - chat-ID prefix/numeric shape is never trusted to infer chat type.
- **Updated `tgcloud/endpoints/saveGroup.js`:** mandatory `getChat` verification on every save before any database write; rejects invalid role/type combinations before persistence; records `lastCheckedAt`; keeps one active row per role; preserves owner-only authorization, conflict checks, activity logs (`group.save`, optional `group.test`), and `testConnection` behavior.
- **Updated backend/dashboard copy for accuracy:** `tgcloud/lib/publisher.js`, `tgcloud/endpoints/getGroups.js`, `tgcloud/endpoints/getContentDetails.js`, `tgcloud/tasks/recoverPending.js`, `dashboard/src/App.jsx`, `dashboard/src/screens/Groups.jsx`, `dashboard/src/screens/Publishing.jsx`, `dashboard/src/screens/ContentDetails.jsx`, `dashboard/src/screens/Settings.jsx` now describe source group vs destination channel and mandatory `getChat` verification.
- **Verified `tgcloud/handlers/message.js`:** accepts only group/supergroup messages from the exact active configured source group; ignores other chats/channel-type messages/bots; requires active LinkFlow admin sender; preserves duplicate prevention on source chat + message ID, media metadata (`file_id` only), parser, and queue-failure persistence.
- **Verified `tgcloud/lib/publisher.js`:** active destination-only publishing via `sendMessage`/`sendPhoto`/`sendVideo`; preserves bounded `429 retry_after` retry handling, terminal permission-error handling, and ambiguous-send `unknown_needs_reconciliation` protection requiring explicit reconciliation confirmation.
- **Added `tests/telegram-config.test.js` (12 tests):** source group/supergroup accepted; source channel rejected; destination channel accepted; destination group/supergroup rejected; unsupported private chat rejected; chat-ID prefix not trusted; wrong chat ignored; channel-type message with matching source ID ignored; unauthorized sender rejected; token redaction in `getChat` failures/save responses; default empty owner ID and `SETUP_DISABLED` fail-closed behavior.
- **Updated `tests/endpoints.test.js`:** group endpoint tests now mock mandatory `getChat` and assert verified `chatType`/`chatTitle` on save; conflict/validation and owner-only tests preserved.
- **Updated `tests/publishing.test.js`:** renamed tests/copy from destination group to destination channel; text/photo/video and retry/reconciliation tests preserved.
- **Created `TELEGRAM_SETUP_CHECKLIST.md` and `TELEGRAM_CONFIGURATION_AUDIT.md`; updated `FINAL_AUDIT_REPORT.md`, `FIXES_CHANGELOG.md`, and `SERVERLESS_ACTIVATION_CHECKLIST.md`.**
- **CLI token policy:** CLI access token was not requested, used, or stored. Interactive entry is documented only after explicit Telegram Serverless approval; required placeholder added: `[WAITING_FOR_TELEGRAM_SERVERLESS_APPROVAL_AND_CLI_ACCESS_TOKEN]`.
- **Remaining blockers:** no valid source group/supergroup ID confirmed (`-1005907794528` is a channel and invalid as source); `@Stylesheet_user_bot` not admin in a confirmed source group; owner ID not confirmed; Telegram Serverless approval/CLI access token pending; migration/deploy/webhook/BotFather require separate approvals; plaintext tokens outside repository still need securing/rotation.

Verification after these changes:
- Tests: `cd /root/linkflow-deps && node node_modules/vitest/vitest.mjs run --config vitest.runner.config.mjs` → **10 files passed, 198 tests passed, 0 failed, 0 skipped** (~4.34s).
- Build: `cd /root/linkflow-deps && node node_modules/vite/bin/vite.js build --config vite.runner.config.mjs` → **succeeded**, 36 modules transformed; `dashboard/dist/assets/index-D2i7Qilc.js`, `assets/index-D5H94guv.css`.

## Security Fixes (Earlier Finalization)

### CRIT-01 — Remove public first-owner bootstrap; add fail-closed explicit initialization
- **Added** `tgcloud/lib/owner-config.js`: `ownerInitConfig.initialOwnerTelegramId = ''` default (empty/invalid = setup disabled) with `getInitialOwnerTelegramId()` and `isInitialOwnerConfigured()`.
- **Rewrote** `tgcloud/lib/auth.js`:
  - `resolveAdmin(ctx)` no longer accepts or performs bootstrap; ordinary endpoints return `ADMIN_ONLY` if no active admin row exists.
  - Added `initializeConfiguredOwner(ctx)` with verified-user check, configured-ID match, empty `admins` check, atomic `settings` claim (`bootstrap:owner`), owner creation, and `owner.bootstrap` activity log.
- **Added** `tgcloud/endpoints/initializeOwner.js`: sole endpoint that can create the first owner, with sanitized error handling (`SETUP_DISABLED`, `ADMIN_ONLY`, `SETUP_COMPLETED`).
- **Updated** `tgcloud/lib/endpoint.js`: calls `resolveAdmin(ctx)` without bootstrap option.
- **Updated** `tgcloud/lib/errors.js`: added `SETUP_DISABLED` and `SETUP_COMPLETED` client error codes.
- **Updated** `tgcloud/endpoints/getSettings.js`: `system` exposes `ownerInitializationConfigured` boolean and `ownerInitializationNote`; never returns the configured owner ID.
- **Updated** `dashboard/src/App.jsx`: Gate shows "Initialize owner" only on `ADMIN_ONLY` (not bridge failure), calls `initializeOwner`, shows setup errors, and explains fail-closed setup.
- **Updated** `dashboard/src/screens/Settings.jsx` and `Security.jsx`: status/copy reflect fail-closed server-configured initialization; removed stale first-caller bootstrap text.

## Reliability Hardening (Earlier Finalization)

- **Updated** `tgcloud/lib/task-store.js`: `queueTask` uses `normalizeDelaySeconds` for delay normalization, preventing `NaN` schedule values from invalid input.
- Re-audited recovery/retry/idempotency/reconciliation; confirmed `recoverPending` re-enqueues stale records with bounded attempts, respects pause, never auto-retries `unknown_needs_reconciliation` publications.
- **Added regression test** (final audit): `tests/tasks.recovery.test.js` — "re-enqueues a stale queued record at the last recoverable boundary so one claimed run remains" (2/4 recoverable, 3/4 exhausted), locking the recovery attempt-boundary logic.

## Database / API Ordering Fixes (Final Audit)

- **Added** `publications.createdAt` timestamp column (default `unixepoch()`) and `idx_publications_created_at` index in `tgcloud/schema.js`, resolving conflict C-01 (`API.md` §6 requires creation-time + ID stable ordering; `DATABASE.md` §2 column list omitted `created_at`).
- **Updated write paths** to populate `createdAt`: `tgcloud/handlers/message.js`, `tgcloud/lib/repository.js` (`ensurePublication`), `tests/helpers.js` (`seedPublication`).
- **Updated** `tgcloud/lib/serializers.js`: `publicationDto` includes `createdAt`.
- **Updated** `tgcloud/endpoints/getPublications.js`: ordering changed to `desc(publications.createdAt), desc(publications.id)` for stable creation-time snapshots/pagination.
- **Added test** in `tests/endpoints.test.js`: "orders publications by creation timestamp then ID for stable pagination" with distinct and tied timestamps across pages.

## Dashboard / Navigation Fixes

- **Updated** `dashboard/src/components/Layout.jsx`: desktop Operations navigation explicitly exposes Publishing Manager, Telegram Groups, Provider Management, Activity Logs, Error Logs, Security, and Admin Management with hash-query-aware active states; Admin Management nav entry gated by `viewer?.isOwner` (conflict C-02 resolution: least privilege/not exposing role-unusable controls, while owners still see the explicit entry).
- **Updated** `dashboard/src/screens/Settings.jsx`: More pages includes Publishing Manager, Telegram Groups, Provider Management, Activity Logs, Error Logs, Security, Admin Management; `ownerOnly` entries filtered by `isOwner`.
- **Updated** `dashboard/src/App.jsx`: added `#/admins` route, distinct Activity/Error log titles from hash query, aligned section titles; removed unused `viewer` prop from `ContentDetails` route element.
- **Added test** in `tests/dashboard.test.js`: "gates owner-only Admin Management navigation by viewer.isOwner" source invariant.
- Rebuilt `dashboard/dist/` production bundle (final hash `assets/index-DaJ2GNk-.js`).

## Test Suite Updates

- **Updated** `tests/endpoints.js` and `tests/endpoints.test.js`: 19 endpoints, fail-closed owner initialization regressions (disabled default, wrong verified user, no public auto-bootstrap, atomic claim, replay refusal, closure after any admin), resetting `ownerInitConfig` per test; plus publication ordering/pagination regression.
- **Updated** `tests/smoke.test.js`: verifies blocked public bootstrap and explicit configured-owner flow.
- **Updated** `tests/dashboard.test.js`: all 19 called endpoints exist; 13-required-sections/routes check; owner-only nav gating; stale-copy regression checks.
- **Updated** `tests/tasks.recovery.test.js`: recovery attempt-boundary regression.
- Test totals: 180 → 183 (initial finalization) → **186 passed across 9 files** (final audit).

## Documentation Reconciled (Final Audit)

- Corrected `README.md`: test count 186; links updated to required final reports (`FULL_PROJECT_AUDIT.md`, `FINAL_READINESS_REPORT.md`, and the detailed audits) instead of missing legacy-only links.
- Updated `docs/TEST_REPORT.md`: 186 tests, per-file counts (endpoints 27, tasks.recovery 35, dashboard 20), build output hash/sizes, Node version, re-confirmed npm audit 0 vulnerabilities.
- Reconciled legacy root reports (`TEST_REPORT.md`, `FINAL_AUDIT_REPORT.md`, `DEPLOYMENT_READINESS.md`) to final counts/results and cross-referenced the canonical 10-report set.
- Created final required deliverables: `DOCUMENTATION_COMPLIANCE_MATRIX.md`, `REQUIREMENT_TRACEABILITY.md`, `FULL_PROJECT_AUDIT.md`, `DATABASE_COMPLIANCE_REPORT.md`, `API_COMPLIANCE_REPORT.md`, `SECURITY_AUDIT_REPORT.md`, `UI_UX_COMPLIANCE_REPORT.md`, `ACCEPTANCE_TEST_RESULTS.md`, `FIXES_CHANGELOG.md` (this file), `FINAL_READINESS_REPORT.md`.
- Recorded specification conflicts C-01…C-07 and external blockers (provider credential mechanism/terms, cloud login/migration/deployment, live integration/device tests) without inventing SDK APIs or claiming unexecuted checks.

## Files Created (Cumulative)

- `tgcloud/lib/owner-config.js`
- `tgcloud/endpoints/initializeOwner.js`
- Final audit reports: `DOCUMENTATION_COMPLIANCE_MATRIX.md`, `REQUIREMENT_TRACEABILITY.md`, `FULL_PROJECT_AUDIT.md`, `DATABASE_COMPLIANCE_REPORT.md`, `API_COMPLIANCE_REPORT.md`, `SECURITY_AUDIT_REPORT.md`, `UI_UX_COMPLIANCE_REPORT.md`, `ACCEPTANCE_TEST_RESULTS.md`, `FINAL_READINESS_REPORT.md`
- Legacy retained reports: `FINAL_AUDIT_REPORT.md`, `FIXES_CHANGELOG.md`, `TEST_REPORT.md`, `DEPLOYMENT_READINESS.md`
- Telegram configuration audit (2026-12-19): `tgcloud/lib/group-service.js`, `tests/telegram-config.test.js`, `TELEGRAM_SETUP_CHECKLIST.md`, `TELEGRAM_CONFIGURATION_AUDIT.md`
- Clean source archive: `LinkFlow_Bot_Source.zip` (133 files; excludes `node_modules/`, `.tgcloud/`, temp files; includes final reports and built `dashboard/dist/`)

## Files Modified (Cumulative)

- Backend: `tgcloud/schema.js`, `tgcloud/lib/auth.js`, `tgcloud/lib/endpoint.js`, `tgcloud/lib/errors.js`, `tgcloud/lib/task-store.js`, `tgcloud/lib/serializers.js`, `tgcloud/lib/repository.js`, `tgcloud/handlers/message.js`, `tgcloud/endpoints/getSettings.js`, `tgcloud/endpoints/getPublications.js`
- Dashboard: `dashboard/src/App.jsx`, `dashboard/src/components/Layout.jsx`, `dashboard/src/screens/Settings.jsx`, `dashboard/src/screens/Security.jsx`, `dashboard/src/screens/ContentDetails.jsx`, rebuilt `dashboard/dist/`
- Tests: `tests/helpers.js`, `tests/endpoints.js`, `tests/endpoints.test.js`, `tests/smoke.test.js`, `tests/dashboard.test.js`, `tests/tasks.recovery.test.js`
- Docs: `README.md`, `docs/TEST_REPORT.md`, `docs/COMPATIBILITY.md`, `FINAL_AUDIT_REPORT.md`, `TEST_REPORT.md`, `DEPLOYMENT_READINESS.md`, `API.md`, `SECURITY.md`, `DEPLOYMENT.md`, `DATABASE.md`, `ARCHITECTURE.md`, `UI_UX.md`, `PRD.md`, `AGENTS.md`, `MASTER_PROMPT.md`, `ACCEPTANCE_TESTS.md`

## Verification After Telegram Configuration Audit (2026-12-19)

- Tests: **10 files / 198 tests passed, 0 failed, 0 skipped** (`cd /root/linkflow-deps && node node_modules/vitest/vitest.mjs run --config vitest.runner.config.mjs`, ~4.34s).
- Build: **succeeded**, 36 modules transformed (`cd /root/linkflow-deps && node node_modules/vite/bin/vite.js build --config vite.runner.config.mjs`), outputs `dashboard/dist/index.html`, `assets/index-D5H94guv.css`, `assets/index-D2i7Qilc.js`.
- Audit (prior): **0 vulnerabilities** (`/tmp/opencode/audit`: `npm audit --audit-level=high --json`, 94 resolved deps).

## Earlier Verification (2026-12-18)

- Tests: **9 files / 186 tests passed** (`/root/linkflow-deps`: `node node_modules/vitest/vitest.mjs run --config vitest.runner.config.mjs`).
- Build: **succeeded**, 36 modules (`/root/linkflow-deps`: `node node_modules/vite/bin/vite.js build --config vite.runner.config.mjs`).
- Audit: **0 vulnerabilities** (`/tmp/opencode/audit`: `npm audit --audit-level=high --json`, 94 resolved deps).
