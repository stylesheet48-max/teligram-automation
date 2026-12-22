# API Compliance Report

**Audit date:** 2026-12-18  
**Specification:** `API.md` (v1.0), `docs/tgcloud-sdk.md` endpoint contract, `ARCHITECTURE.md` §4, `SECURITY.md` §3.

## 1. Platform integration model

| Requirement | Status | Evidence |
|---|---|---|
| Endpoint module per `tgcloud/endpoints/<name>.js`, `export default async (input, ctx)` | PASS | 19 files present, flat directory, names identifier-like |
| Platform authentication via `ctx.initData.user` (verified), not request body | PASS | `getVerifiedTelegramUser` in `lib/auth.js`; tests invoke without ctx/empty/bad id and spoof request-body IDs |
| Endpoint return becomes platform `result`; app envelope `{success:true,data}` | PASS | `defineEndpoint` in `lib/endpoint.js`; `initializeOwner` uses platform-style `EndpointError` |
| Refusals use `EndpointError(message, { code })` | PASS | `AppError` mapped in `endpoint.js`; standalone `initializeOwner` throws `EndpointError` directly |
| Frontend invocation only via `Telegram.WebApp.Serverless.call` | PASS | `dashboard/src/lib/api.js`; bridge normalization tests; no raw fetch/initDataUnsafe |
| Live `POST /api/<name>` on deployed app | NOT TESTED / BLOCKED | Requires deployed project/Mini App; local SDK mock equivalent used |

## 2. Endpoint contract compliance (19/19)

All read/write endpoints wrap with `defineEndpoint`; the six owner actions use `{ ownerOnly: true }`; `initializeOwner` uses the dedicated fail-closed flow. Every endpoint rejects missing/invalid verified session with `AUTH_REQUIRED` and non-admin/disabled admins with `ADMIN_ONLY` (self-tested in `tests/endpoints.test.js`).

| # | Endpoint file | Access per API.md | Actual auth | Key inputs validated | Response highlights | Status | Tests |
|---|---|---|---|---|---|---|---|
| 1 | `getDashboard.js` | Admin | active admin | none | counts, earnings availability, recent content/activity, provider status, limits/settings metadata | PASS | `endpoints.test.js` aggregates/counts |
| 2 | `getGroups.js` | Admin | active admin | none | groups list, limits (one active source/dest) | PASS | `endpoints.test.js` group list |
| 3 | `saveGroup.js` | Owner | `ownerOnly` | telegramGroupId pattern, groupType enum, status enum, groupName length, optional id, testConnection; type conflict checks | group DTO + optional getChat `check` result; logs `group.save`/`group.test` | PASS | group create/update/validation/test/owner-only tests |
| 4 | `getContent.js` | Admin | active admin | limit 1–100 default 25, offset >=0, status allowlist, contentType allowlist, search length | paginated items with media/publication/link summary; total | PASS | list/filter/search/pagination tests |
| 5 | `getContentDetails.js` | Admin | active admin | contentId positive int | content, media, links, publication, tasks, redacted errors, retryInfo, timeline/guidance | PASS | details + retryInfo states test |
| 6 | `getLinks.js` | Admin | active admin | limit/offset, status allowlist active/inactive, providerId positive int, search | paginated links with content title/status + provider name | PASS | links filter tests |
| 7 | `getPublications.js` | Admin | active admin | limit/offset, status allowlist | items with `createdAt`, content title/status/createdAt, destination IDs, attempts/errors; stable `created_at DESC, id DESC` | PASS | publications filter + stable ordering pagination test |
| 8 | `retryContent.js` | Admin | active admin | contentId positive int, confirmReconciliation boolean/string | state validation (`ALREADY_PUBLISHED`, rejected, in-progress), reconciliation gate, reset+queue, `TASK_QUEUE_ERROR` if queue fails after persist; logs `content.retry`; returns stage/taskRecordId/statuses | PASS | all-state test, queue failure test, reconciliation test |
| 9 | `getProviders.js` | Admin | active admin | none | providers DTOs with eligibility/block reason/credential status (no secrets), rules/adapters/credential storage status | PASS | provider listing/secret omission tests |
| 10 | `saveProvider.js` | Owner | `ownerOnly` | providerName, adapterName, approvalStatus allowlist, selectionPriority int; rejects credential-like fields | created/updated provider metadata; auto-disables if ineligible; logs `provider.save` | PASS | owner-only/validation/credential rejection/auto-disable tests |
| 11 | `testProvider.js` | Owner | `ownerOnly` | provider id positive int | typed fail-closed test result/error; logs `provider.test`; no network while unverified | PASS (fail-closed) | `testProvider` tests |
| 12 | `setProviderStatus.js` | Owner | `ownerOnly` | provider id, enable boolean | disabling allowed; enabling requires approved+verified adapter+credentials; logs `provider.enable`/`provider.disable` | PASS | enable/disable/refusal tests |
| 13 | `getAnalytics.js` | Admin | active admin | range allowlist daily/weekly/monthly | totals/activity/provider aggregate availability; `Not available` where unsupported; no fabricated metrics | PASS | analytics/dashboard aggregate tests |
| 14 | `getEarnings.js` | Admin | active admin | providerId/date filters if supplied | only stored `provider_earnings` rows; unavailable message when none | PASS | earnings unavailable + stored-row sum tests |
| 15 | `getLogs.js` | Admin | active admin | kind activity/error, limit/offset, action/module/errorCode/contentId filters | paginated redacted activity/error logs with admin info | PASS | logs activity/error/filter/pagination tests |
| 16 | `getSettings.js` | Admin | active admin | none | viewer, non-secret settings, system capabilities, owner-init configured/disabled boolean (never ID) | PASS | settings response/source checks |
| 17 | `saveSettings.js` | Owner | `ownerOnly` | boolean allowlist notifyOnFailure/allowHttpUrls, providerSelectionMode/defaultProviderId validation | changed keys, settings, dispatched pending content count; logs `settings.update` | PASS | settings validation/persistence/owner-only tests |
| 18 | `manageAdmins.js` | Owner | `ownerOnly` | action list/add/disable/enable, telegramId pattern, username sanitize; protects self-disable/last active owner | admin list/mutation + activity logs | PASS | admin lifecycle/protection/owner-only tests |
| 19 | `initializeOwner.js` | Configured initial owner only | standalone verified ctx + configured ID + empty admins + atomic claim | no input used; rejects request body identity | creates owner row + `bootstrap:owner` claim, logs `owner.bootstrap`; `SETUP_DISABLED`/`ADMIN_ONLY`/`SETUP_COMPLETED` | PASS | disabled/wrong-user/success/claim/replay/second-user tests + smoke |

## 3. Error-code compliance

`API.md` §5 allowlist and implementation mapping:

| Code | Used / handled | Evidence |
|---|---|---|
| `AUTH_REQUIRED` | Yes | `auth.js`; all-19 no-session tests |
| `ADMIN_ONLY` | Yes | `auth.js`; non-admin/disabled tests; wrong initial owner |
| `OWNER_ONLY` | Yes | `requireOwner`; owner-only matrix tests |
| `SETUP_DISABLED` | Yes | `initializeOwner`; default-disabled test |
| `SETUP_COMPLETED` | Yes | `initializeOwner`; replay/after-admin tests |
| `INVALID_INPUT` | Yes | `validate.js`/endpoints |
| `INVALID_URL` | Yes | `urls.js`/parser/content-validation |
| `DUPLICATE_CONTENT` | Registered in shared error allowlist | `lib/errors.js`; duplicate intake is silently ignored by design in `handlers/message.js`; tests assert duplicate row prevention |
| `CONTENT_NOT_FOUND` | Yes | details/retry endpoints; tests |
| `ALREADY_PUBLISHED` | Yes | retry endpoint; test |
| `PUBLICATION_RECONCILIATION_REQUIRED` | Yes | publisher/retry; test |
| `PROVIDER_DISABLED` | Yes | provider selection/task; tests |
| `PROVIDER_NOT_APPROVED` | Yes | registry/selection; tests |
| `PROVIDER_CREDENTIALS_UNAVAILABLE` | Yes | credential eligibility; tests |
| `PROVIDER_API_ERROR` | Yes | provider response/tasks; tests |
| `TELEGRAM_API_ERROR` | Yes | telegram-post/publisher; tests |
| `TASK_QUEUE_ERROR` | Yes | task-store/retry; tests |
| `RATE_LIMITED` | Yes | Telegram 429 classification/publisher; tests |
| `INTERNAL_ERROR` | Yes | endpoint wrapper fallback; test |

`lib/errors.js` includes `SETUP_DISABLED`/`SETUP_COMPLETED` in client-error codes and logs unexpected/internal errors appropriately via `LOGGED_ERROR_CODES`.

## 4. Pagination, filtering and ordering

| Requirement | Status | Evidence |
|---|---|---|
| Default page size 25 | PASS | `LIMITS.DEFAULT_PAGE_SIZE` used by list endpoints; tests assert default |
| Maximum page size 100 | PASS | `parseLimit` max; invalid/out-of-range tests |
| Offset pagination | PASS | `parseOffset`; content/logs/publications tests |
| Stable ordering by creation timestamp and ID | PASS | content/logs order by created/id; publications now `created_at DESC, id DESC` with test at tied timestamps and pages |
| Allowlisted filters, no SQL identifier interpolation | PASS | status/contentType/action/module/errorCode/providerId/date validations; parameterized builder; SQL injection tests |
| No unbounded full-dataset dashboard load | PASS | list endpoints paginated; dashboard aggregates via counts/recent limit; logs/content lazy pages in UI |

## 5. Input shape and secret-handling compliance

- `getContent`, `saveGroup`, `retryContent`, `saveProvider` documented shapes are accepted; additional endpoints use validated input fields matching UI calls.
- Credential-like fields submitted to `saveProvider` are rejected (`INVALID_INPUT`) with explicit secure-mechanism message; `provider_credentials.secret_reference` never appears in any DTO (`security.test.js` scans every read endpoint response for `secretReference`, `apiKey`, `token` keys).
- Request identity fields (`telegramId`, `userId`, `admin`) are ignored; caller comes only from `ctx.initData.user`.
- `initializeOwner` ignores input entirely; configured ID is server-side constant; response/system settings expose only configured/disabled boolean.

## 6. Remaining gaps / blockers

1. **Live platform invocation NOT TESTED/BLOCKED:** no cloud login/deploy, so real `POST /api/<name>` routing, platform init-data verification, and `Telegram.WebApp.Serverless.call` round trips were not exercised outside local mocks.
2. **Provider endpoints remain fail-closed:** `testProvider` cannot perform a real provider check and `setProviderStatus` cannot enable any provider until a verified adapter, verified provider terms, and secure credential mechanism exist (BLOCKED external).
3. **Migration approval:** schema addition for `publications.created_at` must be reviewed/applied through approved `tgcloud migrate` before production.
