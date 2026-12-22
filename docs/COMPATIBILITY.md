# LinkFlow Bot — Scaffold & SDK Compatibility Report

**Date:** 2026-12-17
**Status:** Phase 1 complete (scaffold inspected, SDK APIs verified against official docs)

## 1. Sources inspected

1. Official scaffold generated with `npm create @tgcloud/bot` (`@tgcloud/create-bot@0.1.1`, CLI `@tgcloud/cli@0.3.0`), including:
   - `tgcloud/schema.js`, `tgcloud/handlers/message.js`, `tgcloud/lib/`, `tgcloud/endpoints/`, `tgcloud/tasks/`
   - `tgcloud.jsonc`, `docs/tgcloud-sdk.md` (696-line SDK reference shipped with the scaffold)
   - `.tgcloud/capabilities.json` (allowed handler names, directory rules)
   - `node_modules/@tgcloud/cli/schema/tgcloud.json` (project config JSON Schema)
2. Official Telegram Serverless documentation: `https://core.telegram.org/bots/serverless.md` and `https://tgcloud.ai/docs` (both current as of December 2026).

The generated `docs/tgcloud-sdk.md` is kept in this repository as the runtime API reference.

## 2. Verified platform facts (source of truth)

### Layout and module system
- Deployed code is `.js` files only under `tgcloud/`: `schema.js`, `lib/` (nested allowed), `handlers/` (flat), `endpoints/` (flat), `tasks/` (flat). Module names are paths inside `tgcloud/` without `.js`.
- Imports: project modules by relative path **with `.js` extension**; SDK by bare name (`sdk`, `sdk/db`, `sdk/api`, `sdk/fetch`, `sdk/cache`, `sdk/kv`, `sdk/tasks`). No npm packages, no filesystem, no network except SDK `fetch` at runtime.
- Runtime is a V8 isolate: no `setTimeout`/`setInterval`, no Node `Buffer`/`fs`.

### Handlers
- `export default async function (payload, ctx)`.
- The first argument is the **unwrapped update payload**, not the Update: `handlers/message.js` receives the `Message`; `handlers/callback_query.js` receives `CallbackQuery`. The raw Update (with `update_id`) is `ctx.update`.
- Updates are delivered only for handler files that exist; `handlers/` names must be Bot API update types (verified `allowed_names` list in `.tgcloud/capabilities.json`).

### Endpoints
- `tgcloud/endpoints/<name>.js` → `POST /api/<name>`; names are identifier-like (`getDashboard`, `get_dashboard`, …).
- `export default async function (input, ctx)`; `input` is the JSON body object; return value is sent back as `result`.
- `ctx.initData` is the **platform-verified** init data (same shape as `Telegram.WebApp.initDataUnsafe`): `ctx.initData.user` is the caller. There is **no `ctx.user`**. Calls without valid init data get `401` before the endpoint runs.
- Refusals: `throw new EndpointError(description, parameters?)` → HTTP 400, `error_type: "ENDPOINT_ERROR"`, `description`, `parameters`. Any other exception → generic 500 (`error_type: "INTERNAL"`), real error only in logs.
- Frontend invocation: `Telegram.WebApp.Serverless.call('<name>', input, (err, result) => …)` from the official `telegram-web-app.js`; `err.message`, `err.type`, `err.parameters`.

### Database
- Schema is declared in `tgcloud/schema.js` as named exports of `table(name, columns, extras?)` from `sdk/db`.
- Column factories: `text`, `integer`, `real`/`float`, `numeric`, `blob`, `boolean`, `json`; `opts.mode`: `boolean`, `json`, `timestamp` (unix seconds ↔ Date), `timestamp_ms`, `bytes`.
- Modifiers: `.primaryKey({ autoIncrement })`, `.notNull()`, `.unique()`, `.default(value | sql\`…\`)`, `.constraint(...)`, `.deprecated(reason)`.
- Table extras callback `(t) => ({ index(name).on(cols), uniqueIndex(name).on(cols), unique(name).on(cols), check(...) })`; `.on()` accepts multiple columns; partial/expression indexes exist.
- **No foreign keys**: `.references()` / `foreignKey()` throw at declaration; `PRAGMA foreign_keys` is off. Integrity is enforced in application code.
- Drops only via `.deprecated()`; type changes are manual. Deploying never changes the database.
- Query builder: `db.select(projection?).from(table).where().orderBy().groupBy().having().limit().offset().distinct().all()/get()/values()`; `db.insert(table).values(row|rows).onConflictDoNothing({target}).onConflictDoUpdate({target,set}).returning(proj?).run()`; `db.update(table).set().where().run()`; `db.delete(table).where().run()`; `db.$count(table, where?)`. **Every call is async.**
- Operators from `sdk/db`: `eq, ne, gt, gte, lt, lte, like, notLike, isNull, isNotNull, and, or, not, between, notBetween, inArray, notInArray, count, sum, avg, min, max, asc, desc`.
- Raw SQL: `db.run/all/get/values(sql\`…\` | 'sql', params)`; raw rows are **not** mode-converted.

### Telegram Bot API
- `api.<method>(params)` proxies the full Bot API, unwraps `{ ok: true, result }`, and throws `BotApiError` (`code`, `description`, `method`, `parameters`) on `{ ok: false }` (e.g. `parameters.retry_after` on 429).
- Params use Bot API snake_case names. `InputFile` for uploads; `api.getFileContent(file_id)` / `api.getFileStream(file_id)` for downloads (Bot API 20 MB download cap, 50 MB upload cap, 10 MB photo cap).

### fetch, cache, kv, console
- `fetch` is web-like, follows redirects, 30 MB response cap, `res.ok/status/url`, `res.json()/text()`, streaming; `fetch.body.json/form/text` helpers.
- `cache` (volatile, evicts, at most 30 days) and `kv` (persistent) share: `get`, `getMany`, `set`, `add`, `replace`, `delete`, `incr`, `decr`, `compareAndSwap`; keys 1–128 chars `[A-Za-z0-9_\-.:/]`; values JSON ≤ 64 KB; `ttl` seconds 1–2,592,000; atomic ops: `add`, `replace`, `incr`, `decr`, `compareAndSwap`. `KvError`/`CacheError` with `.type`.
- `console.*` is global and captured by `tgcloud run`; each line carries `[file:line]`. `console.error` includes a stack.

### Tasks and schedules
- `tasks.enqueue(name, input?, { delay } | { at }?)` — `input` must be a JSON object; `name` must be a **deployed** task; throws `TaskError` (`.type` e.g. `TASK_NOT_FOUND`, `AT_MILLISECONDS`, `LIMIT_EXCEEDED`).
- Limits: **at most 24 h ahead**, **at most 10 enqueues per module run**.
- **At most once, no automatic retries.** Waiting tasks survive deploys and run the deployed code at start time; order is not guaranteed. There is no task id, no cancel, no queue list API.
- Task context: `ctx.task = { name, enqueued_at, run_at }` (unix seconds), plus `schedule: { name, time }` for scheduled runs.
- Schedules: `tgcloud.jsonc` → `"schedules": { "<name>": { "task": "<task module>", "cron": "5 fields", "input"?: {}, "enabled"?: bool } }`. Cron is UTC-only, minimum one minute; the block is the full set (a full `push` removes schedules missing from it; `"schedules": {}` removes all); only full `push` deploys schedules.

### Project config & CLI
- `tgcloud.jsonc` keys (validated by `@tgcloud/cli/schema/tgcloud.json`): `$schema`, `"static": "dist" | false | { source, spa, immutable, headers, redirects }`, `"schedules"`.
- `static.source` is the build folder relative to the project root; `push` uploads it as-is (no build step). `immutable` only for content-hashed assets (`/assets/*`); headers cannot set transport headers or `X-Content-Type-Options`; do not add `X-Frame-Options` / restrictive `frame-ancestors` (Telegram iframes the Mini App).
- CLI v0.3.0 commands verified: `init`, `add`, `login`, `status`, `diff`, `push [files...] [--force]`, `migrate [--dry-run|--safe|--yes|--local]`, `run <module> [args] [--ctx]`, `fetch`, `pull`, `reset`, `webhook [sync]`, `tasks`, `completion`, `upgrade`.
- Auth token: `TGCLOUD_TOKEN` env or `.tgcloud/credentials` (git-ignored); login is interactive. Deploying never migrates; migration is a separate confirmed command.

## 3. Discrepancies found and resolutions

| # | Documentation/assumption | Verified platform reality | Resolution |
|---|---|---|---|
| 1 | API.md response format `{success, data}` / `{success:false, error:{code,message}}` | Platform wraps endpoint return as `result` of `{ok:true,…}` and refuses with `error_type/description/parameters` | Endpoints return `{ success: true, data: … }` inside `result`; refusals are `EndpointError(message, { code })`. The frontend client normalizes both into the API.md shape. |
| 2 | ARCHITECTURE handler signature could be `(update, ctx)` | Handler receives the unwrapped payload; raw Update is `ctx.update` | `handlers/message.js` signature is `(message, ctx)`. |
| 3 | Assumption of foreign keys | Not supported; declarations throw | All relationships are enforced in application code; no `.references()` anywhere. |
| 4 | Providers may need secret storage | **No secure secret injection or environment-variable API is documented in the SDK** (no `env`, no secrets API; `docs/tgcloud-sdk.md` covers only `db`, `api`, `fetch`, `cache`, `kv`, `tasks`, `console`) | Owner-approved interim mechanism implemented: provider API tokens are stored server-side in the persistent `kv` store under `provider:<adapter>:api_token` via the owner-only `saveProviderCredential` endpoint (store/rotate/remove), validated live before `credential_status` becomes `verified`, never returned to clients, and never written to DB columns/settings/logs/frontend. `provider_credentials.secret_reference` stores only the opaque pointer `kv:provider:<adapter>:api_token`. `gplinks` and `shrinkme` adapters are implemented and mock-tested (fixed HTTPS endpoints, encoded query, bounded JSON parse, host pinning, redacted typed errors). Providers remain disabled by default (`enabled:false`, `approvalStatus:'pending'`, credentials `missing`) and fail closed until a verified credential exists and the owner explicitly enables them. **Live credential tests with fresh tokens remain BLOCKED; `kv` is not a dedicated vault (no documented at-rest encryption/access audit).** |
| 5 | Owner identity source | No runtime config/env API exists for a constant owner Telegram ID; public auto-bootstrap from the first caller would let any verified Telegram user claim ownership | Fail-closed explicit configuration in `tgcloud/lib/owner-config.js` (`ownerInitConfig.initialOwnerTelegramId`, default empty = setup disabled). Only the `initializeOwner` endpoint can create the owner, only for that configured verified Telegram account, only while `admins` is empty, guarded by the atomic unique settings claim `bootstrap:owner`; activity is logged as `owner.bootstrap`. Ordinary endpoints never bootstrap and return `ADMIN_ONLY` until an owner exists. New error codes: `SETUP_DISABLED`, `SETUP_COMPLETED`. |
| 6 | Task retries | Tasks run at most once, no automatic retries, no task id/cancel/list | Durable `task_records` table stores task state, attempts, max attempts, `next_run_at`; tasks are idempotent; `retryPublication` is a new task scheduled with `delay`; `recoverPending` (scheduled every 10 min) re-enqueues only stale **queued** records and never replays ambiguous publication sends. Enqueue budget kept ≤ 8 per run (platform limit 10). |
| 7 | `Date.now()` for scheduling | Task `at` is unix **seconds**; `Date.now()` is rejected with `AT_MILLISECONDS` | All scheduling uses `delay` in seconds or `Math.floor(date/1000)`. |
| 8 | DB timestamps may be ISO strings | `mode: 'timestamp'` stores unix seconds and converts to `Date` via the builder; raw SQL returns numbers | Schema uses `mode: 'timestamp'`; application serializes `Date` to ISO strings in API responses; raw SQL paths format explicitly. |
| 9 | Mini App static config location | `tgcloud.jsonc` `"static": { "source": "dashboard/dist", … }` (source relative to project root) | Dashboard is a Vite + React + Tailwind app under `dashboard/`; `npm run build` writes `dashboard/dist`. |
| 10 | CLI invocation in this workspace | Executable shims fail here: `/usr/bin/env` is absent on this Android environment, and `/storage/emulated/0` is `noexec` | Scripts call `node node_modules/@tgcloud/cli/bin/tgcloud.js …`; dashboard/test tooling run through `node node_modules/<tool>/…`. No source changes needed. |

## 4. Unsupported / blocked items (recorded, not invented)

1. **Provider credential storage / injection** — no documented platform-native secret facility (env/vault/injection) exists in the Telegram Serverless SDK; the owner approved an interim persistent-`kv` mechanism with documented residual risk (no documented at-rest encryption or access audit). The `gplinks`/`shrinkme` adapters and owner-only `saveProviderCredential` flow are implemented and mock-tested, but live credentialed API tests with fresh tokens are still **BLOCKED**; providers stay disabled until live validation succeeds and the owner explicitly approves/enables them. See `PROVIDER_FINAL_READINESS.md`, `PROVIDER_INTEGRATION_READINESS.md`, `PROVIDER_SETUP_STATUS.md`, `GPLINKS_API_COMPATIBILITY.md`, `SHRINKME_API_COMPATIBILITY.md`, `PROVIDER_SECURITY_AUDIT.md`.
2. **Production deploy, login, database migration** — require explicit user approval and credentials; not executed. `schema.js` has not been applied to any cloud database.
3. **Live `tgcloud run` / platform integration tests** — require a logged-in cloud project; not executed. Automated tests use a local mock implementing exactly the documented SDK subset (see `docs/TEST_REPORT.md`).
4. **Provider reporting/earnings** — no provider is approved and no reporting integration was implemented; analytics return `available: false` and the UI shows “Not available” rather than estimates.
5. **Channel posts / inline callbacks** — `channel_post` is not required by the PRD workflow and is not implemented. Admin notification replies are one-way text messages; no inline callback buttons are emitted, so no `callback_query` handler is registered (updates of unhandled types are ignored by the platform).
