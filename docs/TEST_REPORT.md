# LinkFlow Bot — Local Test, Build & Security Audit Report

**Date:** 2026-12-19  
**Environment:** Local Termux / Node.js v24.24.0 (in-memory SDK mock for Telegram Serverless APIs)

## 1. Automated Test Suite

Tests run against the real `tgcloud/` modules and `dashboard/src/` helpers using the local SDK mock (`tests/mocks/sdk.js`, `tests/mocks/sdk-db.js`, `tests/mocks/db-mock.js`) implementing the documented Telegram Serverless API surface (`docs/tgcloud-sdk.md`). The mock now also implements injectable outbound `fetch` (`onFetch`) and persistent `kv` operations for the provider adapter and credential-provisioning tests.

Command executed (from `/mnt/sdcard/teligram` using the runner config in `$HOME/linkflow-deps` that points at `/mnt/sdcard/teligram`):

```bash
node "$HOME/linkflow-deps/node_modules/vitest/vitest.mjs" run \
  --config "$HOME/linkflow-deps/vitest.runner.config.mjs"
```

Result: **11 test files passed, 228 tests passed (0 failed, 0 skipped)**.

| Test File | Passed | Coverage Summary |
|---|---|---|
| `tests/smoke.test.js` | 3 | Fail-closed first-owner initialization flow, seeded-admin dashboard, unauthenticated rejection |
| `tests/urls.test.js` | 11 | HTTPS/HTTP policy, unsafe scheme blocking, IDNA, SSRF IPv4/IPv6/local host blocking, length limits |
| `tests/handlers.message.test.js` | 26 | Source-group allowlist, active-admin enforcement, labeled & caption parsing, photo/video `file_id` capture without download, deduplication |
| `tests/providers.test.js` | 26 | Default disabled/pending state, fail-closed eligibility, `selectionPriority` ordering (ascending) & selection modes, invalid response rejection, secret-free error logging, owner-only management, unavailable earnings |
| `tests/provider-adapters.test.js` | 30 | Provider `kv` credential helpers (store/read/trim/delete/fail-closed), URL-encoded fixed-endpoint requests, GPLinks/ShrinkMe response normalization, host pinning, HTTP-200 error envelopes, 429/`Retry-After`, daily quota mapping, malformed/oversized/network-error handling, credential redaction, owner-only `saveProviderCredential` store/rotate/remove flow, live-validation failure cleanup, full mocked enable + `generateShortLink` path, no token in DB/logs/responses |
| `tests/publishing.test.js` | 28 | Text/photo/video Bot API publishing, `publishing` pre-send lock, 429 bounded retry (`30s`/`2m`/`10m`) & `retry_after`, 4xx terminal failure, ambiguous timeout/5xx → `unknown_needs_reconciliation`, pause deferral |
| `tests/tasks.recovery.test.js` | 35 | Task record persistence, atomic claim, `max_attempts`, recovery attempt boundary, crash handling, `recoverPending` stale running/queued/scheduled/publishing sweeps, enqueue budget caps |
| `tests/endpoints.test.js` | 27 | Auth/role enforcement across all 20 endpoints, fail-closed owner initialization (disabled/wrong-user/atomic/replay), stable publication ordering by `created_at` + ID, pagination/filters, dashboard & analytics aggregates, manual retry & reconciliation gate, logs, group & admin management |
| `tests/security.test.js` | 10 | Token/header/query redaction, zero hardcoded credentials in `tgcloud/` & `dashboard/`, runtime API compliance (no timers/`Buffer`/`process.env`/`.references()`), built bundle secret scan, SQL injection safety, SSRF checks |
| `tests/dashboard.test.js` | 20 | Formatting helpers, `Telegram.WebApp.Serverless.call` bridge normalization, endpoint existence check (all 20 endpoints), 13 required sections/routes check, owner-only Admin Management navigation gating, XSS/CSP/static source invariants, Light/Dark Glass & navigation checks |
| `tests/telegram-config.test.js` | 12 | Single-bot/source-group/destination-channel configuration rules and regression scenarios |

## 2. Frontend Production Build

Command executed (from `/mnt/sdcard/teligram` using the local Vite runner config):

```bash
node "$HOME/linkflow-deps/node_modules/vite/bin/vite.js" build \
  --config "$HOME/linkflow-deps/vite.runner.config.mjs"
```

Result: **Succeeded** in 1.19s (`36 modules transformed`), outputting to `dashboard/dist/`:
- `dashboard/dist/index.html` (`0.82 kB`, gzip `0.47 kB`)
- `dashboard/dist/assets/index-D5H94guv.css` (`34.58 kB`, gzip `7.48 kB`)
- `dashboard/dist/assets/index-JAr4Gw0s.js` (`374.85 kB`, gzip `103.53 kB`)

The security test also scans this built bundle for token literals and `secretReference`/`initDataUnsafe` strings; it passed.

## 3. Dependency Vulnerability Audit

The project ships `pnpm-lock.yaml` (lockfileVersion 9.0) whose direct dependency specifiers match `package.json` (`react` 19.3.1, `react-dom` 19.3.1, `vite` 8.4.4, `vitest` 5.1.2, `tailwindcss` 4.3.5, `@tailwindcss/vite` 4.3.5, `@vitejs/plugin-react` 6.3.1). `npm audit` requires a `package-lock.json`, so a lockfile was generated from a copy of `package.json` under `/tmp/opencode/audit` (project files untouched):

```bash
npm install --package-lock-only --ignore-scripts --no-audit --no-fund
npm audit --audit-level=high --json
```

Result: **0 vulnerabilities** (0 info, 0 low, 0 moderate, 0 high, 0 critical; 94 total dependencies in the temporary lockfile resolution; exit code 0). Re-run during final audit confirmed the same result. No dependencies were added for the provider implementation (`fetch` and `kv` are platform SDK APIs).

## 4. Known Blockers & Unverified Cloud Steps

The following items are intentionally **not** claimed complete and require external verification or explicit user authorization:
1. **Provider activation (`gplinks`, `shrinkme`, or custom adapters)**: GPLinks and ShrinkMe adapters and the owner-only `kv` credential-provisioning flow are implemented and covered by mocked tests. Activation remains **BLOCKED** until fresh, unexposed provider tokens pass live credentialed API tests (and the GPLinks success shape/short-link domain are confirmed live), and the owner separately approves provider enablement. No platform-native secret/env injection API exists; `kv` is an owner-approved interim store with documented residual risk. Providers remain disabled/pending with missing credentials.
2. **Provider Earnings Reporting (`syncEarnings`)**: Remains disabled (`"enabled": false` in `tgcloud.jsonc`); UI displays `Not available`; neither provider documents a reporting API.
3. **Cloud Database Migration (`tgcloud migrate`) & Live Bot/Webhook Tests (`tgcloud push`, `tgcloud run`)**: Not executed; require cloud login/token and explicit user approval per [DEPLOYMENT.md](../DEPLOYMENT.md).
4. **First-owner initialization on production**: Requires setting `ownerInitConfig.initialOwnerTelegramId` in `tgcloud/lib/owner-config.js` before deployment; setup is disabled by default.
