# Security Audit Report

> **Post-implementation update (2026-12-19):** Historical snapshot. GPLinks/ShrinkMe adapters and the owner-only interim `kv` credential flow are now implemented and mock-tested (**11 files, 228 tests passed**); tokens are stored only in `kv` via owner-only `saveProviderCredential`, never in DB columns/settings/logs/frontend, with fixed redacted errors and evidence-free live validation. Providers remain disabled/pending with missing credentials; live activation remains **BLOCKED**. Current provider security status: [PROVIDER_FINAL_READINESS.md](./PROVIDER_FINAL_READINESS.md) and [PROVIDER_SECURITY_AUDIT.md](./PROVIDER_SECURITY_AUDIT.md).

**Audit date:** 2026-12-18  
**Specification:** `SECURITY.md` (v1.0), `PRD.md` §10, `API.md` §7, `AGENTS.md` §5–6.  
**Scope:** Runtime code `tgcloud/`, dashboard source/build, schema, configuration, tests, and documentation.

## 1. Overall security verdict

| Area | Status | Summary |
|---|---|---|
| Authentication/authorization | PASS | Platform-verified `ctx.initData.user`; active-admin allowlist; server-side owner checks; no body identity trust; 19 endpoints covered |
| First-owner initialization | PASS | Fail-closed configured ID + empty admins + atomic unique settings claim; replay/wrong-user/unconfigured tested |
| Group submission control | PASS | Exact active source chat + active admin sender; ignores other groups/bots/commands; tests pass |
| Secrets/credential handling | PASS (provider activation BLOCKED) | No tokens/keys in source/DB/settings/bundle/logs; credential submission rejected; adapters disabled/unverified; no secure SDK secret API exists |
| URL/SSRF safety | PASS (no arbitrary fetch) | Scheme/host/IP/Unicode/credential/length validation; provider-returned URLs validated; no user-URL fetching code |
| Injection safety | PASS | Parameterized SDK query builder; allowlisted filters; SQL metacharacter tests |
| Duplicate/ambiguous publication safety | PASS | Unique keys/constraints; pre-send `publishing` lock; reconciliation state; no automatic ambiguous retry; stale recovery |
| Audit logging/redaction | PASS | Redacted errors/logs; activity logs for critical actions; tests verify secret removal |
| Dependency/build security | PASS | Source and built bundle scans clean; Vite build succeeded; `npm audit` 0 vulnerabilities |
| Provider terms/credentials verification | BLOCKED | External provider docs/terms/traffic permissions and secure secret mechanism unverified |
| Real-platform/production security review | BLOCKED / NOT TESTED | No live bot/Mini App/cloud deployment in scope without approval |

**Local security findings:** no unresolved critical/high/medium local findings after fixes. **External blockers remain** per §5.

## 2. Threat-by-threat assessment (`SECURITY.md` §3)

### Unauthorized Mini App access
- **Implementation:** `tgcloud/lib/auth.js` (`getVerifiedTelegramUser`, `resolveAdmin`), `tgcloud/lib/endpoint.js` (`defineEndpoint`), `initializeOwner.js`.
- **Controls:** Only `ctx.initData.user` (platform-verified) is accepted; numeric Telegram ID validated `^[1-9]\d{0,19}$` (string coercion); caller must have active `admins` row; owner endpoints use `requireOwner` (`role === 'owner'`); request body fields (`telegramId`, `userId`, `admin`) ignored.
- **Tests:** `endpoints.test.js`: all 19 endpoints reject missing/empty/bad-ID context (`AUTH_REQUIRED`), non-admin (`ADMIN_ONLY`), disabled admin (`ADMIN_ONLY`), body spoof ignored, six owner-only endpoints reject non-owner (`OWNER_ONLY`), all other endpoints don't return permission errors for active admin.
- **Status:** PASS.

### Unauthorized first-owner claim (bootstrap)
- **Implementation:** `tgcloud/lib/owner-config.js` (default empty = disabled), `tgcloud/lib/auth.js` (`initializeConfiguredOwner`), `tgcloud/endpoints/initializeOwner.js`, `settings.bootstrap:owner` unique claim, `owner.bootstrap` activity log, `getSettings` reports configured/disabled boolean only.
- **Controls:** Ordinary endpoints never call bootstrap and return `ADMIN_ONLY` when no admin exists. `initializeOwner` requires verified user, configured matching Telegram ID, and empty `admins` table. Atomic insert into unique `settings.setting_key` `bootstrap:owner` returns winning claim; loser/retry checked; claim holds only Telegram ID (non-secret); replay returns `SETUP_COMPLETED`, mismatch `ADMIN_ONLY`, unconfigured `SETUP_DISABLED`. Owner row insert after claim; crash recovery only by same claimed user.
- **Tests:** `smoke.test.js` and `endpoints.test.js` cover never-bootstrap, default `SETUP_DISABLED`, wrong user `ADMIN_ONLY`, successful init + claim + role + activity log, replay `SETUP_COMPLETED`, existing admin `SETUP_COMPLETED`, second user blocked; dashboard source check rejects stale first-caller copy.
- **Status:** PASS.

### Unauthorized group submissions
- **Implementation:** `tgcloud/handlers/message.js` checks active `source` group exact `chat.id` and sender active admin; ignores non-group/bot/command/non-source messages; parse/validate/dedupe before persistence; responses redacted.
- **Tests:** `handlers.message.test.js` covers outside group, no active source, bots/non-group chats, `/start`, non-admin, disabled admin, duplicate chat/message ID.
- **Least privilege:** Deployment docs require granting only required destination/source permissions; actual BotFather/group permission check is BLOCKED (requires real bot/groups).
- **Status:** PASS (code/tests) / BLOCKED (live group permissions).

### Credential leakage
- **Implementation/controls:** No secret literal/token columns in schema; `provider_credentials` reference only (`secret_reference` stays null); settings non-secret JSON; `saveProvider` rejects credential-like fields; adapters unverified; redaction module applied in logs/error replies; serializers omit secret references; dashboard calls only endpoints and never uses `initDataUnsafe`; bundle scan passes.
- **Tests:** `security.test.js` scans `tgcloud/` and `dashboard/` for bot/app/provider token patterns; scans built bundle for secrets/initDataUnsafe; verifies all read endpoints return JSON without `secretReference`/`apiKey`/`token` keys; verifies API-shaped errors redacted; redaction tests cover tokens, headers, key=value, query values.
- **Provider caveat:** Verified SDK documents no secure secret/env injection API. Provider activation remains disabled/fail-closed until platform mechanism + provider docs/terms exist.
- **Status:** PASS (local leakage prevention) / BLOCKED (provider credentials integration).

### SSRF and unsafe URLs
- **Implementation:** `tgcloud/lib/urls.js` validates original/short URLs: allow HTTP(S) only (HTTPS default unless `allowHttpUrls` setting on), reject unsafe schemes (`javascript:`, `data:`, `file:`, etc.), embedded credentials/whitespace/control chars, malformed Unicode via IDNA, blocked localhost/private/loopback/link-local/multicast/reserved IPv4/IPv6 ranges, `localhost`/`.local`/`.internal` etc., max lengths. `parseSubmission`/content validation use it; provider response validation validates returned `shortUrl`; no runtime code fetches user-submitted URLs. Redirect/DNS revalidation is not applicable while no outbound fetch of user URLs/provider adapters is active.
- **Tests:** `urls.test.js` (11 tests) and `security.test.js` unsafe URL rejection.
- **Status:** PASS (current no-fetch design); any future outbound provider/user fetch must re-run redirect/DNS SSRF checks.

### SQL injection
- **Implementation:** All queries use `sdk/db` query builder/parameterized `sql`; no string-built SQL from input; filter/sort enums/fields allowlisted.
- **Tests:** `security.test.js` treats SQL metacharacters in `search`/filter inputs as plain values; endpoint input validation rejects invalid enums/numbers.
- **Status:** PASS.

### Duplicate processing
- **Implementation:** `content.idempotency_key` unique; unique `(source_chat_id, source_message_id)`; handler pre-check + `onConflictDoNothing` race handling; persisted processing statuses; conditional atomic updates for task claims/publication transitions; queued tasks check state before work.
- **Tests:** `handlers.message.test.js` duplicate suppression; `tasks.recovery.test.js` task claim/concurrency/stale tests; `publishing.test.js` no duplicate sends.
- **Status:** PASS.

### Duplicate Telegram publication
- **Implementation:** `publisher.js` persists `publishing` + increments attempts atomically before Bot API send; confirmed success stores destination chat/message ID + `published`; 429 retries bounded/scheduled with `retry_after`; confirmed 4xx fails terminally; ambiguous timeout/5xx/non-Message→`unknown_needs_reconciliation` + content `failed` + admin notify; `recoverPending` never auto-replays `publishing`/unknown, moves stale `publishing` to reconciliation; `retryContent` requires `confirmReconciliation` and resets state only on manual request, logged.
- **Tests:** `publishing.test.js` text/photo/video, already-published guard, 403/400 terminal, 429 backoff/retry_after, timeout/5xx/unknown-safe, pause deferrals, reconciliation gate/reset; `tasks.recovery.test.js` stale publishing reconciliation and recovery exclusions.
- **Status:** PASS (local) / real Bot API integration BLOCKED.

### Provider abuse / invalid traffic
- **Implementation:** No click/visit automation, no incentivized click or spam flows, no fake traffic/earnings; provider adapters fail-closed unverified; provider selection requires approved+enabled+verified adapter+credentials; earnings display only stored provider-reported rows or “Not available”; no fabricated metrics; `syncEarnings` disabled schedule.
- **Tests:** `providers.test.js`, tasks earnings tests, dashboard `Not available` formatting tests.
- **Provider terms:** Documented blocker; no provider activated.
- **Status:** PASS (code/policy) / BLOCKED (provider terms/approval).

### Admin misuse
- **Implementation:** Role-based authorization server-side; owner-only group/provider/settings/admin management; critical changes logged in `activity_logs`; admin UI hides/read-onlys owner-only controls and confirms disable/pause/retry actions; last-active-owner and self-disable protections; retries state-validated.
- **Tests:** endpoint role matrix, admin management guards, provider/settings owner-only, dashboard source gating + confirmations.
- **Status:** PASS (local).

## 3. Logging policy compliance (`SECURITY.md` §4)

| Policy item | Status | Evidence |
|---|---|---|
| Allowed fields only (module, code, content id, provider id, timestamp, redacted diagnostic) | PASS | `logger.js` writes only `module`, `error_code`, redacted `error_message`, `content_id`, `created_at`; `provider_logs` only provider/content/status/code; activity log action/target/admin |
| Forbidden bot token/provider key/Auth headers/full secret URLs/sensitive PII not needed | PASS | `redaction.js` patterns cover Telegram bot tokens, app tokens, Bearer/Basic headers, key=value secrets, query params; `security.test.js` verifies; no PII beyond admin username needed for display |
| Redaction/truncation consistent | PASS | Error messages redacted/truncated before DB/notify; tests pass |

## 4. Security test evidence

| Test file | Tests | Focus |
|---|---:|---|
| `tests/security.test.js` | 10 | Redaction, source/bundle secret scans, runtime API restrictions, read-endpoint secret exclusion, API error redaction, SQL injection, unsafe URL rejection |
| `tests/urls.test.js` | 11 | Scheme/host/SSRF/Unicode/length/short-URL validation |
| `tests/endpoints.test.js` | 27 | Auth/role across all 19 endpoints, owner init, input validation, retry/reconciliation, admin safeguards |
| `tests/publishing.test.js` | 28 | Duplicate/ambiguous publication safety, bounded retries, retry_after, terminal errors |
| `tests/tasks.recovery.test.js` | 35 | Persisted task state, atomic claims, crash/stale recovery, no ambiguous replay |
| `tests/providers.test.js` | 26 | Fail-closed provider eligibility, response validation, secret-free provider errors/logs, owner-only management |
| `tests/handlers.message.test.js` | 26 | Source/admin authorization, validation, dedupe, file_id-only storage |
| `tests/dashboard.test.js` | 20 | No initDataUnsafe/raw fetch/innerHTML/eval, CSP/static security, no secrets in source, owner-only nav gating |
| `tests/smoke.test.js` | 3 | Unauthenticated rejection, fail-closed owner init, seeded admin dashboard |

Additional security controls:
- `tgcloud.jsonc` static headers: `Referrer-Policy: no-referrer`, restrictive `Permissions-Policy`, CSP with `frame-ancestors` allowing Telegram, `default-src 'self'`, script/connect restricted to `self` + `https://telegram.org`, `object-src 'none'`, `form-action 'none'`, `base-uri 'self'`.
- Dashboard `index.html` loads official `https://telegram.org/js/telegram-web-app.js` with no inline scripts/handlers (tested).
- Dependencies audited: `npm audit --audit-level=high --json` → 0 vulnerabilities (all severities) over 94 resolved deps; Vite build succeeded.

## 5. Release gates and blockers (`SECURITY.md` §5)

| Release gate | Status |
|---|---|
| Unauthorized endpoint tests pass | PASS |
| Owner/admin role tests pass | PASS |
| Secrets scan passes | PASS |
| URL validation tests pass | PASS |
| Provider terms and credential handling verified | BLOCKED — no documented Telegram Serverless secure secret mechanism; official provider API/terms/Telegram traffic permission unverified; providers stay disabled |
| Duplicate/ambiguous publication tests pass | PASS |
| Logs are redacted | PASS |
| Dependency and build audit complete | PASS (0 vulns; Vite build succeeded) |
| Real bot token/cloud deployment security review | BLOCKED/not authorized |

**Security readiness:** locally strong and release-gate compliant for all code-executable checks; overall production release remains blocked on provider verification/credential mechanism and live deployment/security verification.
