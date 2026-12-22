# Documentation Compliance Matrix

> **Post-implementation update (2026-12-19):** Historical snapshot. Current local state: **20 endpoints** (adds owner-only `saveProviderCredential`), **11 test files / 228 tests passed**; provider adapters and owner-only interim `kv` credential flow implemented and mock-tested; live provider tests/activation remain **BLOCKED**. See [docs/TEST_REPORT.md](./docs/TEST_REPORT.md) and [PROVIDER_FINAL_READINESS.md](./PROVIDER_FINAL_READINESS.md).

**Audit date:** 2026-12-18  
**Scope:** All 10 project specification documents as source of truth, reconciled against `tgcloud/`, `dashboard/`, `tests/`, and `docs/`.  
**Status legend:** `PASS` = locally implemented and verified; `PARTIAL` = locally implemented but a sub-part is unverified/disabled; `FAIL` = required behavior missing; `NOT TESTED` = not executable in this environment; `BLOCKED` = depends on external credentials/platform/provider approval; `CONFLICT` = specification contradiction recorded and resolved conservatively.

## 1. Document-level matrix

| # | Document | Overall local compliance | Key local evidence | Remaining external / blocked items |
|---|---|---|---|---|
| 1 | `PRD.md` | PASS (local) | Intake, parsing, validation, dedupe, provider fail-closed boundary, publishing, retry/reconciliation, 13 dashboard sections, analytics `Not available`, server auth, tests | Provider approval/activation BLOCKED; real Telegram/Bot API integration BLOCKED |
| 2 | `ARCHITECTURE.md` | PASS (local) | Exact `tgcloud/{schema.js,handlers,endpoints,tasks,lib}` layout; flat handler/endpoint/task dirs; ESM `.js` imports; React/Vite/Tailwind in `dashboard/`; durable `task_records`; owner-config + `initializeOwner` | Live `tgcloud run` scaffold execution NOT TESTED/BLOCKED |
| 3 | `DATABASE.md` | PASS (local), with documented conflicts | All 15 tables, required columns, indexes, unique constraints, async DB calls, no FKs, TEXT Telegram IDs, UTC timestamp columns, no plaintext provider secrets | Production schema migration BLOCKED (requires approval + cloud login); `publications.created_at` conflict below |
| 4 | `API.md` | PASS (local) | All 19 endpoints exist; 18 use `defineEndpoint` auth wrapper; `initializeOwner` uses fail-closed configured-owner flow; owner-only set enforced; envelopes/errors normalized; pagination stable `created_at`+`id`; 19-endpoint test matrix | Real Mini App `POST /api/<name>` platform invocation NOT TESTED/BLOCKED |
| 5 | `SECURITY.md` | PASS (local), provider gates BLOCKED | Platform-verified init data only; active-admin allowlist; owner role; fail-closed owner init; redaction; URL/SSRF validation; parameterized queries; CSP headers; no secrets in repo/bundle/logs; `npm audit` 0 vulnerabilities | Provider terms/API/credential injection BLOCKED; real bot token/cloud security review NOT TESTED |
| 6 | `UI_UX.md` | PASS (implemented/build), live UI NOT TESTED | 13 screens/routes, Premium Light Glass default + Dark Glass, mobile 5-item bottom nav, desktop sidebar, 360px+ responsive CSS, loading/empty/error/success/disabled states, confirmations, logs CSV, redirects | Real browser/Terminal Telegram visual, touch, clipboard, and device E2E NOT TESTED; Admin Management nav conflict below |
| 7 | `DEPLOYMENT.md` | Local readiness PASS; production BLOCKED | Preflight documentation, schema/build/test commands, `tgcloud.jsonc` static+headers+schedules, owner-config step, release gates documented | BotFather activation, cloud login, `tgcloud push`, `tgcloud migrate`, webhook sync, live group tests, deployment BLOCKED/not authorized |
| 8 | `ACCEPTANCE_TESTS.md` | Local automated PASS; external BLOCKED | 9 test files / 186 tests covering intake, URLs, providers fail-closed, publishing, recovery, auth, dashboard source/routes, security; production build + audit pass | Provider live timeout/rate-limit/terms checks, real Telegram publishing, migration, live platform integration, real mobile/desktop device tests BLOCKED/NOT TESTED |
| 9 | `AGENTS.md` | PASS (local) | Runtime rules, security rules, reliability rules, UI rules, testing/reporting rules, approval boundaries honored | GitHub/release/BotFather/production login/migration/webhook/deploy intentionally NOT performed (approval boundary) |
| 10 | `MASTER_PROMPT.md` | PASS (local), deliverable-name conflict | Phases 1–7 satisfied locally; compatibility and test reports present; clean source archive possible (excludes `node_modules`/dist/temp) | Live cloud steps BLOCKED; deliverable filename conflict below |

## 2. Requirement-level status roll-up

| Area | PASS | PARTIAL | FAIL | NOT TESTED | BLOCKED | CONFLICT |
|---|---:|---:|---:|---:|---:|---:|
| Product/workflow (`PRD.md`) | 24 | 1 (provider activation disabled by design) | 0 | 0 | 2 | 0 |
| Architecture/platform (`ARCHITECTURE.md`) | 20 | 0 | 0 | 1 | 1 | 0 |
| Database (`DATABASE.md`) | 24 | 0 | 0 | 0 | 1 | 1 |
| API (`API.md`) | 20 | 0 | 0 | 1 | 1 | 0 |
| Security (`SECURITY.md`) | 21 | 1 (credentials storage unavailable) | 0 | 1 | 3 | 0 |
| UI/UX (`UI_UX.md`) | 22 | 2 (live visual/E2E) | 0 | 2 | 0 | 1 |
| Deployment (`DEPLOYMENT.md`) | 5 | 0 | 0 | 0 | 11 | 0 |
| Acceptance tests (`ACCEPTANCE_TESTS.md`) | 46 | 2 | 0 | 3 | 8 | 0 |
| AGENTS/MASTER (`AGENTS.md`, `MASTER_PROMPT.md`) | 22 | 0 | 0 | 1 | 2 | 1 |

Full requirement-by-requirement entries are in `REQUIREMENT_TRACEABILITY.md`.

## 3. Conflicts and conservative resolutions

| ID | Source A | Source B | Conflict | Resolution | Status |
|---|---|---|---|---|---|
| C-01 | `API.md` §6: “Stable ordering by creation timestamp and ID.” | `DATABASE.md` §2 `publications` column list omits `created_at`; `DATABASE.md` §1 says add indexes for “status, creation time, and lookup keys”. | `publications` had only `updated_at`, so `getPublications` could order only by `id`. | Added `publications.created_at` (timestamp, default `unixepoch()`), index `idx_publications_created_at`, write-path timestamps, DTO field, and `ORDER BY created_at DESC, id DESC`. Conservative: preserves stable snapshots/pagination and satisfies explicit API ordering contract; requires migration approval before cloud apply. | CONFLICT recorded / locally resolved |
| C-02 | `UI_UX.md` §2 desktop: “Explicit navigation entries for all secondary sections, including ... Admin Management (`#/admins`).” | `UI_UX.md` §2 mobile and §3: “Admin Management (Owner only)”; §4: “Do not expose controls the current role cannot use.” | Showing Admin Management nav to non-owner admins exposes a screen/link they cannot use. | Kept explicit navigation entry for owners; hid link for non-owner admins in desktop sidebar and Settings secondary links while retaining backend `OWNER_ONLY` enforcement and route-level owner-only notice. | CONFLICT recorded / locally resolved |
| C-03 | `MASTER_PROMPT.md` deliverables: `FINAL_AUDIT_REPORT.md`, `FIXES_CHANGELOG.md`, `TEST_REPORT.md`, `DEPLOYMENT_READINESS.md`. | Current audit instruction requires 10 named reports (`DOCUMENTATION_COMPLIANCE_MATRIX.md`, `REQUIREMENT_TRACEABILITY.md`, `FULL_PROJECT_AUDIT.md`, `DATABASE_COMPLIANCE_REPORT.md`, `API_COMPLIANCE_REPORT.md`, `SECURITY_AUDIT_REPORT.md`, `UI_UX_COMPLIANCE_REPORT.md`, `ACCEPTANCE_TEST_RESULTS.md`, `FIXES_CHANGELOG.md`, `FINAL_READINESS_REPORT.md`). | Different report filenames. | Produced the 10 required reports; mapped `FINAL_AUDIT_REPORT.md` → `FULL_PROJECT_AUDIT.md`, `DEPLOYMENT_READINESS.md` → `FINAL_READINESS_REPORT.md`, and retained `docs/TEST_REPORT.md` as the test report. README links updated accordingly. | CONFLICT recorded / resolved by latest instruction |
| C-04 | `ARCHITECTURE.md` module list includes `callback_query` handler. | `ARCHITECTURE.md`: “support channel posts only if explicitly required and verified”; `PRD.md` requires one-way intake/publishing with no inline callbacks. | No callback buttons are emitted, so no `callback_query` handler exists. | Registered no unused callback handler; platform ignores unhandled update types. Documented as intentional non-required/absent module; no fake callbacks implemented. | PASS (non-required by PRD; conflict noted) |
| C-05 | `PRD.md` provider goals / `ACCEPTANCE_TESTS.md` provider checks. | Verified SDK (`docs/tgcloud-sdk.md`) exposes no secure secret/env API; provider APIs/terms/traffic permissions unverified. | Provider integration cannot be safely activated. | Kept all providers disabled/pending, adapters unverified/fail-closed (`PROVIDER_NOT_APPROVED`, `PROVIDER_CREDENTIALS_UNAVAILABLE`), no plaintext secrets, earnings reporting disabled and displayed as “Not available”. | BLOCKED (documented) |
| C-06 | `API.md` §3 lists `retryContent` as Admin. | `SECURITY.md` / `UI_UX.md` owner-only sensitive retry confirmation wording. | Whether non-owner admins may retry. | Followed more specific endpoint access table (`API.md` §3): active admins may request retry; unknown outcomes require explicit `confirmReconciliation`; state checks enforce safety; activity logged. Not changed to owner-only. | PASS (explicit API contract followed) |
| C-07 | `DATABASE.md` `publications` column list vs migration state. | Local schema now has additional `created_at`; no cloud migration executed. | Schema declaration differs from deployed cloud (unknown/not deployed). | Recorded as pending migration; did not run `tgcloud migrate` without approval. | BLOCKED (migration approval) |

## 4. Documentation updates performed

- `README.md`: corrected test count (`186`), replaced dead/legacy report links with the 10 required reports, retained compatibility/test reports.
- `docs/TEST_REPORT.md`: updated exact test counts per file, build output hash/sizes, Node version, new audit tests, and re-confirmed `npm audit` 0 vulnerabilities.
- `docs/COMPATIBILITY.md`: reviewed; contents remain consistent with verified scaffold facts and fail-closed provider/owner decisions.
