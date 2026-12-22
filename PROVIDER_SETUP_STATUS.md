# LinkFlow Bot — Provider Setup Status

**Date:** 2026-12-19 (post-approval implementation update appended)
**Scope:** Setup progress for GPLinks and ShrinkMe accounts/tokens, and the matching state of the LinkFlow Bot provider layer.
**Mode:** Originally an audit; after owner approval, adapter code, mocked tests, and owner-only `kv` credential provisioning were implemented locally. No deployment, schema migration, BotFather change, production change, live token use, or provider enablement was performed. No API tokens were requested, read, printed, or used.

> **Post-approval update (2026-12-19):** The owner approved implementing both adapters, mocked tests, and interim `kv` credential storage (Option B, with residual risk: `kv` is not a dedicated KMS/vault). Implemented files: `tgcloud/lib/providers/{http,common,credentials,gplinks,shrinkme,registry}.js`, `tgcloud/endpoints/saveProviderCredential.js`, updates to `service.js`, `getSettings.js`, `saveProvider.js`, `Providers.jsx`, and test mocks/tests. Local suite: **11 files, 228 tests passed**. Providers remain disabled/pending with missing credentials; live API tests remain **BLOCKED** pending fresh tokens. See `PROVIDER_FINAL_READINESS.md` §4 for the exact implementation summary; the tables below reflect current state.

Related reports:
- [GPLINKS_API_COMPATIBILITY.md](./GPLINKS_API_COMPATIBILITY.md)
- [SHRINKME_API_COMPATIBILITY.md](./SHRINKME_API_COMPATIBILITY.md)
- [PROVIDER_SECURITY_AUDIT.md](./PROVIDER_SECURITY_AUDIT.md)
- [PROVIDER_INTEGRATION_READINESS.md](./PROVIDER_INTEGRATION_READINESS.md)

---

## 1. Account / token setup progress (owner-reported)

### GPLinks

| Item | Status | Notes |
|---|---|---|
| Account created | Done (owner-reported) | — |
| Developer API page accessed | Done (owner-reported) | Page is login-gated (`https://gplinks.com/member/tools/api` redirects to sign-in when unauthenticated). The owner has seen it while signed in. |
| New API token generated | Done (owner-reported) | Token value is **not** recorded here and must never be recorded in the repository. |
| Token connected in `@GPLinksBot` | Done (`@GPLinksBot` reports "API Key: Connected") | Proves only that the **bot** can authenticate to the GPLinks account. It does **not** prove the REST API contract, the query parameter names, the response body shape, the short-link domain, rate limits, or that LinkFlow's server-to-server call will work. |
| Custom footer saved | Done (owner-reported) | Footer saved in GPLinks account settings:<br>`Shared via STYLE SHEET \| AI Automation`<br>`Some links may be monetized. Please review the destination before continuing.`<br>Disclosure wording is consistent with the project's no-deception rule. This is account configuration only; LinkFlow code must not depend on or echo it. |
| REST API short-link creation test | **Pending** | Not executed. No token was used by this audit. |
| Token stored in LinkFlow | No | No secure credential store exists yet (see §4). |

### ShrinkMe

| Item | Status | Notes |
|---|---|---|
| Account/dashboard accessed | Done (owner-reported) | — |
| Developer API docs reviewed | Done (owner-reported; independently retrieved during this audit from `https://shrinkme.io/developers`) | Public documentation is complete and machine-readable. |
| API endpoint identified | Done | `https://shrinkme.io/api` (GET). |
| Parameters documented | Done | `api` (required), `url` (required), `alias` (optional), `format` (optional). |
| New API token generated | Done (owner-reported) | Token value is **not** recorded here. |
| REST API short-link creation test | **Pending** | Not executed. No token was used by this audit. |
| Token stored in LinkFlow | No | No secure credential store exists yet (see §4). |

---

## 2. Current LinkFlow provider-layer state (verified from source)

| Component | File | Current state |
|---|---|---|
| Adapter registry | `tgcloud/lib/providers/registry.js` | Two implemented adapters: `gplinks` and `shrinkme`, registered `verified: true`, `verificationStatus: 'verified'` for implementation/mocked tests, `supportsReporting: false`, `allowAutomaticSelection: false`. Each adapter requires a credential read from `kv`; without one, calls fail closed with `PROVIDER_CREDENTIALS_UNAVAILABLE` and never call `fetch`. `getReport()` throws `PROVIDER_API_ERROR`. Live credential verification remains blocked. |
| Provider selection | `tgcloud/lib/providers/selection.js` | Fail-closed: requires registered adapter, `approvalStatus === 'approved'`, `adapter.verified === true`, credential row with `credentialStatus === 'verified'` + non-null `secretReference`, and `enabled === true`. No automatic failover. |
| Response validation | `tgcloud/lib/providers/response.js`, `tgcloud/lib/providers/common.js` | Requires normalized `{ success: true, shortUrl, providerLinkId? }`; validates short URL as public HTTPS (`validateShortUrl`), rejects malformed/unsuccessful/unsafe values. Adapters additionally pin expected short-link domains (ShrinkMe: `shrinki.cc`; GPLinks: `gplinks.com`/`.co`/`.pro`/`.in`, live domain to confirm) and reject unchanged URLs. |
| Default provider rows | `tgcloud/lib/repository.js` (`ensureDefaultProviders`) | Seeds `gplinks` (priority 10) and `shrinkme` (priority 20), both `enabled: false`, `approvalStatus: 'pending'`, with `provider_credentials.credential_status = 'missing'`, `secret_reference = null`. |
| Credential storage | `tgcloud/lib/providers/service.js`, `tgcloud/lib/providers/credentials.js` | `CREDENTIAL_STORAGE_INFO` reports `available: true`, `mechanism: 'kv'` (owner-approved interim store, not a vault). Tokens are written only to `kv` key `provider:<adapter>:api_token`, read only inside server adapters, never returned to clients or logged. `provider_credentials` holds only status + opaque pointer `kv:provider:<adapter>:api_token`; no credential value is stored in the database. |
| Credential provisioning endpoint | `tgcloud/endpoints/saveProviderCredential.js` | Owner-only. Accepts `providerId` + `apiToken` (8–512 visible ASCII without whitespace) or `action: 'remove'`. Stores token in `kv`, runs live `validateConfiguration` (`https://example.com/` test link, not stored), sets `verified` + pointer on success; on failure deletes token, sets `rejected`, disables provider, returns fixed redacted error. Logs `provider.credential.save`/`provider.credential.remove` activity and code-only provider logs. |
| Test endpoint | `tgcloud/endpoints/testProvider.js` | Owner-only. Refuses with `PROVIDER_CREDENTIALS_UNAVAILABLE` before any network call when no verified credential is recorded; with a verified credential, calls adapter `validateConfiguration` (live link creation for fixed `https://example.com/`) and logs code-only results. |
| Provider metadata endpoint | `tgcloud/endpoints/saveProvider.js` | Owner-only. Rejects secret-like input fields (including `apiToken`/`accessToken`/`providerToken` variants); can only change non-secret metadata (`providerName`, `adapterName`, `approvalStatus`, `selectionPriority`, `enabled`). |
| Enable/disable endpoint | `tgcloud/endpoints/setProviderStatus.js` | Owner-only. Enabling runs the same fail-closed eligibility check. |
| Link-generation task | `tgcloud/tasks/generateShortLink.js` | Calls `adapter.createShortLink({ originalUrl, requestId })`, validates via `validateProviderLinkResult`, inserts link once (with re-check), retries only `RATE_LIMITED` / `PROVIDER_API_ERROR` within 4 attempts and 30s/2m/10m backoff, respects `details.retryAfter`. |
| Ambiguous provider outcome | `tgcloud/tasks/recoverPending.js` | A `generateShortLink` task stuck in `running` for >15 min is marked failed; content is set to `failed` with a message to check the provider dashboard before retrying. No automatic duplicate creation. |
| Outbound HTTP | `tgcloud/lib/providers/http.js`, `gplinks.js`, `shrinkme.js` | Uses `fetch` from `sdk` only for fixed HTTPS provider endpoints, GET with encoded `api`/`url`, bounded 8192-char JSON parse, strict status/error handling, no URL/token logging. Outbound calls occur only from `createShortLink`/`validateConfiguration` after a credential is stored in `kv`; providers stay disabled/pending so no live call happens by default. |
| Provider reporting / earnings | `tgcloud/tasks/syncEarnings.js`, `tgcloud.jsonc` | Disabled in `tgcloud.jsonc`; neither provider has an approved reporting API. Dashboard shows "Not available". |
| Tests | `tests/providers.test.js`, `tests/provider-adapters.test.js` (and others) | **228 tests pass across 11 files** (run 2026-12-19 via the local runner config; see §6). They assert providers are disabled/pending, adapters fail closed without credentials, URL encoding/host pinning/error mapping, owner-only `kv` provisioning/rotation/removal, and that no secrets appear in DB/logs/responses. |

**Bottom line:** both provider adapters and owner-only `kv` credential provisioning are implemented and mock-tested, but **live credential validation is still BLOCKED** and providers remain disabled/pending with missing credentials.

---

## 3. Status summary

| Area | GPLinks | ShrinkMe |
|---|---|---|
| Account and API token generated | PASS (owner-reported) | PASS (owner-reported) |
| Token connected to provider's own Telegram bot | PASS (owner-reported; not a REST API proof) | N/A |
| Public/accessible official API documentation retrieved | PARTIAL — Developer API page is login-gated; endpoint and error shape verified empirically | PASS — full public docs retrieved |
| REST API live short-link test with real token | **BLOCKED / PENDING** (fresh token required) | **BLOCKED / PENDING** (replacement token required) |
| Adapter code in LinkFlow | **IMPLEMENTED (mock-tested)** — `gplinks.js`; live success/domain unconfirmed | **IMPLEMENTED (mock-tested)** — `shrinkme.js`; live success unconfirmed |
| Secure credential storage | **IMPLEMENTED (owner-approved interim `kv`)** — `saveProviderCredential` + `credentials.js`; not a vault/KMS | **IMPLEMENTED** (same) |
| Local mocked test suite | PASS — 11 files, 228 tests | PASS (same) |
| Terms/traffic review | PASS with conditions (see `PROVIDER_SECURITY_AUDIT.md` §5); operational policy still to adopt | PASS with conditions (same) |
| **Overall integration readiness** | **IMPLEMENTATION READY / LIVE ACTIVATION BLOCKED** | **IMPLEMENTATION READY / LIVE ACTIVATION BLOCKED** |

---

## 4. Why the provider tokens are not yet usable by LinkFlow

1. **No platform-native secret store exists in the documented Telegram Serverless SDK.** `docs/tgcloud-sdk.md` documents `db`, `api`, `fetch`, `cache`, `kv`, `tasks`, `console` only — no environment variables, no secret injection, no vault. The owner approved the interim persistent-`kv` mechanism (Option B) with documented residual risk; platform-native injection remains preferred if available. Tokens must be stored only through the owner-only `saveProviderCredential` endpoint after deployment is approved.
2. **Adapters are implemented but not live-validated.** Both adapters exist, are registered, and are mock-tested; they fail closed (`PROVIDER_CREDENTIALS_UNAVAILABLE`) without a stored credential. Providers remain `enabled: false`, `approvalStatus: 'pending'`, credentials `missing`.
3. **Live provider tests have not been run.** The tokens previously supplied in chat are exposed/compromised and must be regenerated/replaced. A token existing, and (for GPLinks) a provider bot accepting it, does not verify the REST success shape, the GPLinks short-link domain, rate limits, or duplicate behavior.
4. **Terms compliance needs an operating policy** for what content admins may submit to the destination group (both providers prohibit specific destination categories; see `PROVIDER_SECURITY_AUDIT.md` §5).

---

## 5. Ordered next steps (live/production steps remain separately gated)

1. Owner regenerates/replaces the exposed tokens.
2. Owner confirms the exact parameter table shown on the signed-in GPLinks Developer API page (no token values in the report) and the actual GPLinks short-link domain.
3. Owner runs the safe API test procedures in `GPLINKS_LIVE_API_TEST.md` §4 and `SHRINKME_LIVE_API_TEST.md` §4 (or, after separate deployment approval, stores fresh tokens via the owner-only Providers screen / `saveProviderCredential`, which validates live against fixed `https://example.com/`). Results recorded without tokens.
4. Owner approves the content/traffic policy that keeps destination-group posting within provider terms.
5. After live validation passes: owner approves the provider, enables it via `setProviderStatus`, and validates links end-to-end.
6. Deployment, migration, webhook sync and any live enablement remain separately gated operations. No provider is enabled today.

---

## 6. Audit verification commands

```text
# Test baseline (run 2026-12-19, Android/Termux environment; runner config in $HOME/linkflow-deps)
node "$HOME/linkflow-deps/node_modules/vitest/vitest.mjs" run \
  --config "$HOME/linkflow-deps/vitest.runner.config.mjs"
Result (post-approval implementation, 2026-12-19): 11 test files passed, 228 tests passed.
```

Unauthenticated, credential-free endpoint probes performed for this audit (dummy strings only, no real tokens):

```text
GET https://gplinks.com/api
-> HTTP 200  {"status":"error","message":"Invalid API call","shortenedUrl":""}
GET https://gplinks.com/api?api=invalid_test_token&url=https%3A%2F%2Fexample.com%2Fpage%3Fa%3D1%26b%3D2
-> HTTP 200  {"status":"error","message":"Invalid API token","shortenedUrl":""}
GET https://gplinks.com/api?api=x&url=https%3A%2F%2Fexample.com&format=text
-> HTTP 200  (empty body)
GET https://shrinkme.io/api
-> HTTP 200  {"status":"error","message":"Invalid API call","shortenedUrl":""}
GET https://shrinkme.io/api?api=x&url=https%3A%2F%2Fexample.com&format=text
-> HTTP 200  (empty body)
```
