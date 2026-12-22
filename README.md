# LinkFlow Bot

Admin-only Telegram link processing and publishing platform built on **Telegram Serverless**, paired with a responsive **React + Vite + Tailwind CSS** Mini App dashboard.

## Overview

LinkFlow Bot receives formatted content submissions from active administrators in one configured Telegram group or supergroup (source), validates the fields and destination URL, tracks durable task/publication state, delegates link shortening only to approved and verified provider adapters, and publishes the resulting post (text, photo, or video via `file_id`) to one configured Telegram channel (destination).

See the project specifications for full details:
- [PRD.md](./PRD.md) — Product requirements and workflow
- [ARCHITECTURE.md](./ARCHITECTURE.md) — Platform boundary and module layout
- [DATABASE.md](./DATABASE.md) — Schema and migration rules
- [API.md](./API.md) — Mini App endpoint contract
- [SECURITY.md](./SECURITY.md) — Threat model and redaction policy
- [UI_UX.md](./UI_UX.md) — Mini App design and navigation spec
- [docs/COMPATIBILITY.md](./docs/COMPATIBILITY.md) — Verified scaffold & SDK compatibility report
- [docs/TEST_REPORT.md](./docs/TEST_REPORT.md) — Local test, build, and dependency audit report
- [FULL_PROJECT_AUDIT.md](./FULL_PROJECT_AUDIT.md) — Full project audit findings and readiness
- [FIXES_CHANGELOG.md](./FIXES_CHANGELOG.md) — Concise list of fixes made during finalization
- [TELEGRAM_CONFIGURATION_AUDIT.md](./TELEGRAM_CONFIGURATION_AUDIT.md) — Source-group/destination-channel validation audit and blockers
- [TELEGRAM_SETUP_CHECKLIST.md](./TELEGRAM_SETUP_CHECKLIST.md) — Post-approval Telegram setup and activation checklist
- [FINAL_READINESS_REPORT.md](./FINAL_READINESS_REPORT.md) — Readiness status, prerequisites and blockers
- [DOCUMENTATION_COMPLIANCE_MATRIX.md](./DOCUMENTATION_COMPLIANCE_MATRIX.md), [REQUIREMENT_TRACEABILITY.md](./REQUIREMENT_TRACEABILITY.md), [DATABASE_COMPLIANCE_REPORT.md](./DATABASE_COMPLIANCE_REPORT.md), [API_COMPLIANCE_REPORT.md](./API_COMPLIANCE_REPORT.md), [SECURITY_AUDIT_REPORT.md](./SECURITY_AUDIT_REPORT.md), [UI_UX_COMPLIANCE_REPORT.md](./UI_UX_COMPLIANCE_REPORT.md), [ACCEPTANCE_TEST_RESULTS.md](./ACCEPTANCE_TEST_RESULTS.md) — Detailed requirement-level audit reports

## Project Structure

- `tgcloud/schema.js` — Telegram Serverless database schema (`admins`, `groups`, `content`, `media`, `providers`, `provider_credentials`, `provider_rules`, `short_links`, `provider_logs`, `publications`, `task_records`, `provider_earnings`, `activity_logs`, `error_logs`, `settings`).
- `tgcloud/handlers/` — Bot update handlers (`message.js`).
- `tgcloud/endpoints/` — 20 Mini App endpoints (`getDashboard`, `getGroups`, `saveGroup`, `getContent`, `getContentDetails`, `getLinks`, `getPublications`, `retryContent`, `getProviders`, `saveProvider`, `saveProviderCredential`, `testProvider`, `setProviderStatus`, `getAnalytics`, `getEarnings`, `getLogs`, `getSettings`, `saveSettings`, `manageAdmins`, `initializeOwner`). All except the explicit configured-owner initialization endpoint require an authenticated active administrator.
- `tgcloud/tasks/` — Background tasks (`processContent`, `generateShortLink`, `publishContent`, `retryPublication`, `recoverPending`, `syncEarnings`).
- `tgcloud/lib/` — Domain services: parser, URL/SSRF validation, auth and fail-closed initial-owner configuration (`owner-config.js`), provider adapter registry & selection, duplicate-safe publisher, task store, redaction, and serializers.
- `dashboard/` — React + Vite + Tailwind CSS Mini App frontend (Premium Light Glass default, optional Dark Glass, mobile bottom nav & desktop sidebar).
- `tests/` — Vitest unit and integration suite using a faithful in-memory SDK mock (`tests/mocks/`).
- `tgcloud.jsonc` — Static asset hosting and schedule configuration.

## Security & Fail-Closed Guarantees

- **Platform-verified Mini App authentication**: Every endpoint authenticates via `ctx.initData.user`; client-supplied user IDs and `initDataUnsafe` are never trusted.
- **Role-based authorization**: All dashboard endpoints require an active admin; owner-only operations (`saveGroup`, `saveProvider`, `saveProviderCredential`, `testProvider`, `setProviderStatus`, `saveSettings`, `manageAdmins`) enforce `role === 'owner'` server-side. Public endpoints never auto-create an owner.
- **Fail-closed owner initialization**: First-owner setup is disabled by default. The intended owner's Telegram user ID must be configured server-side in `tgcloud/lib/owner-config.js` (`ownerInitConfig.initialOwnerTelegramId`) before deployment. Only the matching platform-verified Telegram account can call `initializeOwner`, and only while the `admins` table is completely empty; the claim is atomic and replay returns `SETUP_COMPLETED`.
- **Fail-closed provider boundary**: Candidate providers (`gplinks`, `shrinkme`) are disabled (`enabled: false`, `approvalStatus: 'pending'`) with `missing` credentials by default. Adapters are implemented and mock-tested with fixed HTTPS endpoints, URL-encoded query parameters, bounded/parsed responses, pinned short-link hostnames, and redacted typed errors. Provider API tokens are stored only server-side in the persistent `kv` store via the owner-only `saveProviderCredential` endpoint after a live validation call; `provider_credentials.secret_reference` holds only an opaque pointer (`kv:provider:<adapter>:api_token`). Tokens are never written to ordinary DB columns, settings, logs, activity logs, or frontend bundles. `kv` is an owner-approved interim store, not a dedicated vault; platform-native secret injection remains preferred if ever available.
- **Duplicate & ambiguous send safety**: Content deduplicates on `(source_chat_id, source_message_id)`. Publications persist `publishing` before sending; HTTP 429 uses bounded retries (`30s`, `2m`, `10m`) respecting `retry_after`; ambiguous errors/timeouts move to `unknown_needs_reconciliation` and require explicit manual confirmation before retry.
- **Redacted logging**: Bot tokens, app tokens, bearer/basic headers, secret key/value pairs, and URL query values are redacted before writing logs or admin notices.

## Integrations Requiring Credentials or Approval (Blockers)

1. **Short-link providers (`gplinks`, `shrinkme`, or custom adapters)**:
   - GPLinks and ShrinkMe adapters plus owner-only `kv` credential provisioning (`saveProviderCredential`, store/rotate/remove) are implemented and covered by mocked tests (2026-12-19). Credential provisioning performs a live validation call that creates/reuses a short link for the fixed test URL `https://example.com/`; that link is not stored.
   - Live activation is still **blocked**: fresh, unexposed provider tokens are required for live credentialed API tests; the GPLinks success response shape/short-link domain and full login-gated parameter table remain unconfirmed live. No platform-native secret/env injection API exists, so `kv` is an owner-approved interim store with documented residual risk (no at-rest encryption/access audit documented).
   - Providers remain disabled and fail closed (approval status `approved` + verified adapter + verified credential + enabled all required; `PROVIDER_NOT_APPROVED` / `PROVIDER_CREDENTIALS_UNAVAILABLE` otherwise). No provider is enabled until the owner provisions a verified credential, approves it, and explicitly enables it.
   - Provider audit (2026-12-19): [PROVIDER_FINAL_READINESS.md](./PROVIDER_FINAL_READINESS.md), [PROVIDER_INTEGRATION_READINESS.md](./PROVIDER_INTEGRATION_READINESS.md), with [PROVIDER_SETUP_STATUS.md](./PROVIDER_SETUP_STATUS.md), [GPLINKS_API_COMPATIBILITY.md](./GPLINKS_API_COMPATIBILITY.md), [SHRINKME_API_COMPATIBILITY.md](./SHRINKME_API_COMPATIBILITY.md), [GPLINKS_LIVE_API_TEST.md](./GPLINKS_LIVE_API_TEST.md), [SHRINKME_LIVE_API_TEST.md](./SHRINKME_LIVE_API_TEST.md), and [PROVIDER_SECURITY_AUDIT.md](./PROVIDER_SECURITY_AUDIT.md).
2. **Provider earnings reporting (`syncEarnings`)**:
   - Scheduled disabled (`"enabled": false` in `tgcloud.jsonc`); analytics and earnings endpoints report `Not available` rather than fabricating metrics.
3. **Production bot token, login, database migration, webhook sync, and deployment**:
   - Not executed locally; require explicit user authorization and credentials (see [DEPLOYMENT.md](./DEPLOYMENT.md)).

## Local Development, Build, and Tests

```bash
# Run unit & integration tests (11 files, 228 tests)
npm test

# Build the Mini App static bundle to dashboard/dist
npm run build

# Dependency vulnerability audit (requires a lockfile; see TEST_REPORT.md)
npm run audit
```

> **Note (Android / Termux shared storage):** Because `/storage/emulated/0` does not support POSIX symlinks or `dlopen` of native `.node` bindings, local runs in this environment can execute Vitest and Vite via the runner configs in `$HOME/linkflow-deps/` (`vitest.runner.config.mjs`, `vite.runner.config.mjs`).

## License

[MIT](./LICENSE)
