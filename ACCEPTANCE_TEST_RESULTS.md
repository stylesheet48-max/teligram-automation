# Acceptance Test Results

> **Post-implementation update (2026-12-19):** Historical snapshot. The current local suite is **11 files, 228 tests passed**, covering **20 endpoints**, implemented/mock-tested GPLinks and ShrinkMe adapters, and the owner-only interim `kv` credential flow. Live credentialed provider tests remain **BLOCKED** (fresh tokens needed); no provider is enabled. See [docs/TEST_REPORT.md](./docs/TEST_REPORT.md) and [PROVIDER_FINAL_READINESS.md](./PROVIDER_FINAL_READINESS.md).

**Audit date:** 2026-12-18  
**Specification:** `ACCEPTANCE_TESTS.md` (v1.0).  
**Status legend:** `PASS` = verified locally by automated test/source/build/command; `PARTIAL` = implementation verified but part unexecuted; `FAIL` = missing/broken; `NOT TESTED` = requires browser/device/cloud not available; `BLOCKED` = external credentials/approval/provider verification required.

## Executed commands

| Command | Result |
|---|---|
| `cd /root/linkflow-deps && node node_modules/vitest/vitest.mjs run --config vitest.runner.config.mjs` | **9 files passed, 186 tests passed, 0 failed, 0 skipped** (~6.15s) |
| `cd /root/linkflow-deps && node node_modules/vite/bin/vite.js build --config vite.runner.config.mjs` | **Succeeded**, 36 modules transformed, output `dashboard/dist/` |
| `cd /tmp/opencode/audit && npm audit --audit-level=high --json` | **0 vulnerabilities** (exit 0; 94 resolved dependencies) |

Environment: Node v24.24.0, local in-memory SDK mock (`tests/mocks/`) implementing documented `docs/tgcloud-sdk.md` APIs.

## 1. Telegram Intake

| Test | Status | Evidence |
|---|---|---|
| Ignore messages outside configured source group | PASS | `handlers.message.test.js` outside-group test |
| Reject sender who is not an active admin | PASS | non-admin sender rejected; disabled admin rejected |
| Accept valid labeled title/description/URL | PASS | labeled text + label alias tests |
| Accept supported photo with caption | PASS | photo caption test; persisted media/type |
| Accept supported video with caption | PASS | video caption test; contentType video |
| Accept message without media | PASS | text-only submission test |
| Reject missing title | PASS | missing/blank title tests |
| Reject missing description | PASS | missing description test |
| Reject missing or malformed URL | PASS | missing/malformed URL tests |
| Reject unsupported URL scheme | PASS | unsafe scheme handler + URL tests |
| Prevent duplicate source chat/message submissions | PASS | duplicate chat/message ID test; unique constraints |
| Persist Telegram `file_id` without unnecessary download | PASS | `getFile` not called test; largest photo file_id stored |

## 2. URL Validation

| Test | Status | Evidence |
|---|---|---|
| Accept valid HTTPS URL | PASS | `urls.test.js` normalization test |
| Reject `javascript:`, `data:`, `file:` and other unsafe schemes | PASS | scheme rejection test |
| Reject localhost/private network destinations if server-side fetch is used | PASS | IPv4/IPv6/private/loopback/link-local/reserved/localhost tests; validation applied defensively even though no user URL is fetched |
| Handle invalid Unicode/hostnames safely | PASS | IDNA normalization + malformed hostname/invalid unicode tests |
| Validate redirect targets where applicable | PASS (N/A currently) | Runtime does not fetch user URLs or provider URLs; provider-returned short URLs validated before storage. Redirect/DNS validation must be added when any outbound fetch is introduced (provider activation BLOCKED). |
| Never fetch arbitrary URL unless required | PASS | Source audit: no `fetch` of submitted URLs; handler stores metadata/file_id only; provider adapters unverified/no network |

## 3. Provider

| Test | Status | Evidence |
|---|---|---|
| Provider defaults to disabled | PASS | seeded GPLinks/ShrinkMe `enabled: false`, `approvalStatus: 'pending'`; schema defaults |
| Pending/unapproved provider cannot generate links | PASS | eligibility/selection/adapters refuse `PROVIDER_DISABLED`/`PROVIDER_NOT_APPROVED`; tests |
| Missing secure credentials blocks provider use | PASS | `PROVIDER_CREDENTIALS_UNAVAILABLE`; credential rows missing/null; tests |
| Invalid API response is rejected | PASS | `validateProviderLinkResult` tests malformed/unsuccessful/mismatched/unsafe responses |
| Provider timeout is logged with secrets redacted | PARTIAL / BLOCKED (live) | Redaction of provider/token errors and provider log minimization tested; retryable provider failure path logs redacted error and bounded retry. No real provider timeout exercised because adapters remain unverified/disabled. |
| Provider rate limit is respected | PARTIAL / BLOCKED (live) | `generateShortLink` treats `RATE_LIMITED` as retryable, reads `details.retryAfter`, uses `max(backoff, requested)` clamped to 24h and bounded attempts; not live-tested/mock-adapter-tested because adapters cannot be verified in this environment. |
| Only provider-reported earnings are displayed | PASS | `getEarnings`/`earnings.js` only sum stored `provider_earnings`; unavailable/none show “Not available”; tests |
| Provider terms and traffic permission are documented before activation | BLOCKED | No provider activated; provider API/terms/traffic permission verification requires external review. Release state satisfies fail-closed requirement (providers disabled). |

## 4. Publishing

| Test | Status | Evidence |
|---|---|---|
| Publish text-only content | PASS | `publishing.test.js` sendMessage content/format test |
| Publish photo with caption | PASS | sendPhoto/caption/file_id test |
| Publish video with caption | PASS | sendVideo/caption/file_id test |
| Save destination chat ID and message ID after confirmed success | PASS | publication/content `published`, destination IDs stored; returned chat id preference test |
| Prevent second publication for already-published content | PASS | already-published skip/guard tests |
| Respect destination group permission errors | PASS | 403 terminal failure test, no retry |
| Handle Telegram `retry_after` | PASS | 429 classification + `max(backoff, retry_after)` scheduling + long `retry_after` test |
| Mark ambiguous timeout as `unknown_needs_reconciliation` | PASS | network timeout/5xx/non-Message tests; publication status, content failed, admin notify |
| Do not blindly retry ambiguous sends | PASS | recovery test + explicit manual reconciliation confirmation test |

## 5. Tasks and Recovery

| Test | Status | Evidence |
|---|---|---|
| Persist task state | PASS | `task-store` tests: record created before enqueue, claim/finish transitions, `task_records` durability |
| Handle queue enqueue failure | PASS | handler/content enqueue failure tests; `queueTask` marks `TASK_QUEUE_ERROR` record for recovery; retryContent queue failure test |
| Retry only confirmed retryable failures | PASS | publishing 429 retry vs 4xx terminal; provider retryable set bounded; ambiguous never auto-retried |
| Respect proposed bounded retry schedule subject to platform constraints | PASS | 30s/2m/10m test, max 4 attempts terminal test, delay clamp 24h test |
| Recover stale queued tasks | PASS | `recoverPending` stale queued/scheduled sweep, enqueue budget cap, attempt boundary test (2/4 recoverable; 3/4 exhausted) |
| Do not replay uncertain publishing tasks automatically | PASS | stale publishing sweep → reconciliation; no enqueue; recovery exclusion tests |
| Prevent concurrent duplicate processing where platform APIs permit | PASS | atomic conditional task claim, stale-claim refusal, reschedule verification, unique publication/content constraints tests |

## 6. Authentication and Authorization

| Test | Status | Evidence |
|---|---|---|
| Reject missing Mini App context | PASS | all 19 endpoints tested with no ctx/empty initData/invalid ID → `AUTH_REQUIRED` |
| Reject non-admin | PASS | verified user not in admins → `ADMIN_ONLY` |
| Reject disabled admin | PASS | disabled admin test → `ADMIN_ONLY` |
| Reject admin attempting owner-only action | PASS | owner-only matrix test all six endpoints → `OWNER_ONLY` |
| Allow owner-only group/provider/admin management | PASS | success paths tested for owner on group save/test, provider save/test/status, settings, admins |
| Ignore user IDs supplied only in client payload | PASS | spoofed body identity test uses verified ctx caller |
| Ensure all endpoints enforce authorization | PASS | `ALL_ENDPOINTS` length 19 auth loop + role tests |
| Verify public endpoints never auto-create owner when admins empty | PASS | smoke/endpoints default tests confirm `ADMIN_ONLY` + 0 admin rows |
| Verify `initializeOwner` returns `SETUP_DISABLED` when no initial owner ID configured | PASS | default-disabled test |
| Verify `initializeOwner` rejects non-configured verified user (`ADMIN_ONLY`) | PASS | wrong-user test |
| Verify `initializeOwner` creates owner only for configured verified user while admins empty and cannot be replayed (`SETUP_COMPLETED`) | PASS | successful init + bootstrap claim + activity log + replay + admin-exists test |

## 7. Dashboard

| Test | Status | Evidence |
|---|---|---|
| All 13 required sections present and reachable | PASS | `dashboard.test.js` route/title checks; `App.jsx` routes all screens |
| Overview totals match database | PASS | `getDashboard`/analytics aggregate tests compare stored rows |
| Content list pagination works | PASS (backend/UI source) | `getContent` pagination tests; `ContentList.jsx` pagination component wired |
| Filters work | PASS (backend/UI source) | status/contentType/search filter tests; UI filter controls wired |
| Details page displays status timeline | PASS (source/backend) | `getContentDetails` returns content/publication/tasks/errors/retryInfo; `ContentDetails.jsx` renders timeline |
| Copy link works | PARTIAL / NOT TESTED (live) | Copy helper + UI CopyButton implemented; automated test covers empty-input false path; real clipboard in Telegram WebView not exercised |
| Retry action requires appropriate state and confirmation | PASS (backend + source) | endpoint state/retry tests; UI confirmation/reconciliation checkbox/dialog source |
| Provider pending/disabled state is clear | PASS | provider block reason/eligibility tests + Provider screen source |
| Unavailable analytics show “Not available” | PASS | format helper tests + earnings unavailable tests + screen usage |
| Mobile layout works at 360px | PARTIAL / live NOT TESTED | Responsive mobile-first Tailwind/CSS implemented and built; no rendered browser/Telegram viewport test available |
| Desktop sidebar works | PARTIAL / live NOT TESTED | `hidden lg:flex` sidebar source/build verified; no live browser render |
| Light and dark themes work | PARTIAL / live NOT TESTED | Light default + dark CSS tokens + toggle/persistence source/build verified; no visual browser test |
| Loading, empty, error, and success states work | PARTIAL / live component E2E NOT TESTED | Components/skeletons/toasts/error states implemented and helper/API tests pass; no jsdom/browser component interaction suite |

## 8. Security

| Test | Status | Evidence |
|---|---|---|
| No secrets in repository | PASS | `security.test.js` scans source/tests/build; no credential literals |
| No secrets in frontend bundle | PASS | built bundle scan test in `security.test.js`; CSP static headers |
| No secrets in logs | PASS | redaction tests + logger/provider log schema/usage |
| Parameterized DB queries used | PASS | SDK query builder + allowlisted filters; SQL metacharacter tests |
| URL validation and SSRF protections reviewed | PASS | `urls.test.js` + source audit; no arbitrary fetch |
| Provider response schema validated | PASS | `providers/response.js` + rejection tests |
| Admin activity logged | PASS | activity logs tested for admin/group/provider/settings/retry/bootstrap actions |
| Critical actions confirmed | PASS (source/backend) | ConfirmDialog for admin disable/pause/retry; backend last-owner/self-disable/state guards |
| Dependency and build audit completed | PASS | Vite build succeeded; `npm audit` 0 vulnerabilities; source/bundle scans pass |

## 9. Release Gate

| Gate | Status | Notes |
|---|---|---|
| All applicable tests pass | PASS (local) | 9 files / 186 tests pass; build succeeds; audit 0 vulns |
| Platform integration verified on actual target scaffold | BLOCKED | Scaffold/SDK docs and capability contracts verified; live `tgcloud` cloud run/Mini App invocation NOT TESTED |
| Provider integration approved or remains disabled | PASS (disabled) | Providers disabled/pending, unverified adapters fail closed, syncEarnings disabled, UI “Not available” |
| Security review has no unresolved critical/high findings | PASS (local) / external provider gate BLOCKED | No unresolved local critical/high findings; provider terms/credential mechanism and live cloud review BLOCKED |
| Migration reviewed and approved | BLOCKED | Schema diff/backup/approval/execution not performed; includes additive `publications.created_at` |
| Deployment separately approved and verified | BLOCKED | No BotFather/login/push/webhook/deploy; requires explicit approval |

## Summary

- **PASS:** 74 checklist items (including local backend/UI source/security/build/test checks).
- **PARTIAL:** 9 items (live provider timeout/rate-limit handling, live clipboard, rendered responsive/theme/device views, component E2E states).
- **FAIL:** 0.
- **BLOCKED / NOT TESTED:** provider terms/traffic/secure credentials, live provider timeout/rate-limit, real platform/Mini App integration, cloud migration, deployment, real device visual checks.

No local FAIL items remain; external blockers and unexecuted real-runtime checks are explicitly separated from passing local tests. Exact release readiness is in `FINAL_READINESS_REPORT.md`.
