# LinkFlow Bot — Provider Security Audit

**Date:** 2026-12-19
**Scope:** Provider credential handling, third-party API boundary, terms/traffic compliance, and security of the existing provider layer.
**Mode:** Originally a read-only audit. After this audit, the owner approved Option B (`kv` interim credential storage) plus adapter implementation and mocked tests; those changes were implemented locally on 2026-12-19 (see §0). No deployment, migration, live token use, or provider enablement occurred. No secrets are included in this report.

---

## 0. Post-approval implementation update (2026-12-19)

The historical audit below is retained; this section records what changed. Local suite: **11 files, 228 tests passed**.

| Finding | Status after implementation | Notes |
|---|---|---|
| SEC-P-01 (no credential mechanism) | **RESOLVED by owner-approved interim Option B** | `saveProviderCredential` (owner-only) writes tokens only to persistent `kv` key `provider:<adapter>:api_token`; `provider_credentials.secret_reference` stores only `kv:provider:<adapter>:api_token`; token never returned/logged/DB-stored. Residual risk accepted: `kv` is not a vault/KMS (no documented at-rest encryption/access audit); platform-native Option A remains preferred if ever available. |
| SEC-P-02 (adapter stubs) | **RESOLVED (mock-tested); live validation pending** | `tgcloud/lib/providers/{http,common,credentials,gplinks,shrinkme,registry}.js` implement fixed endpoints, `encodeURIComponent` query building, bounded response read/parse, strict HTTP-200 error-envelope handling, host pinning, quota/429 mapping, and normalized success results. Registered `verified:true` for implementation; providers stay disabled/pending with missing credentials. |
| SEC-P-03 (token in query parameter could leak) | **MITIGATED (mock-tested)** | Request URL is built locally; fetch/read/parse errors throw fixed messages; provider raw messages are classified but never echoed; all thrown/logged/returned strings are token-free. Tests inject URLs/tokens/raw markers into thrown errors and provider bodies and assert absence from responses and all DB log tables. |
| SEC-P-04 (no client timeout) | **OPEN — platform constraint** | SDK `fetch` still documents no `AbortSignal`/timeout and runtime has no timers. Compensating bounded retries + conservative recovery sweep remain; platform task timeout confirmation still required. |
| SEC-P-05 (rate limit/quota) | **MITIGATED (mock-tested)** | HTTP 429/`Retry-After` → `RATE_LIMITED` with bounded `retryAfter`; ShrinkMe documented daily-limit message and GPLinks limit/quota messages → `RATE_LIMITED` with `retryAfter: 86400`; task honors `retryAfter`. No proactive limiter yet. |
| SEC-P-06 (no short-link host pinning) | **RESOLVED (mock-tested)** | ShrinkMe pins `shrinki.cc`; GPLinks pins `gplinks.com`/`.co`/`.pro`/`.in` (actual live domain to confirm; unexpected host fails closed). Both reject unchanged URLs. |
| SEC-P-07 (content-category policy) | **OPEN — operational** | No code-level content classification; admin destination policy/post wording policy still to be adopted. |
| SEC-P-08 (connection test creates link) | **RESOLVED by design decision (implemented)** | `validateConfiguration` creates/reuses a real short link for fixed harmless `https://example.com/`; result is not stored in `short_links`. ShrinkMe documents same-URL → same-link; GPLinks duplicate behavior unverified. |
| SEC-P-09 (`short_links` no unique active-per-content constraint) | **OPEN — accepted low risk** | Application-level pre/post checks unchanged; schema migration remains separately gated. |
| SEC-P-10 (test doubles threw on fetch/kv) | **RESOLVED** | `tests/mocks/sdk.js`/`state.js` implement injectable `fetch` (`onFetch`, `jsonResponse`) and in-memory persistent `kv`; new `tests/provider-adapters.test.js` (30 tests) covers adapters, credentials, redaction, owner-only provisioning/rotation/removal and mocked end-to-end link generation. |
| SEC-P-11 (token rotation runbook) | **PARTIALLY RESOLVED** | `saveProviderCredential` supports rotation (overwrite + revalidate) and removal (delete + disable); failed validation deletes the token and marks `rejected`. Provider-side revocation/regeneration instructions remain owner-run (fresh tokens required; chat-exposed tokens must not be used). |

Additional controls verified in the new implementation:
- Owner-only `saveProviderCredential` rejects non-owner callers (`OWNER_ONLY`) and unsupported adapters (`PROVIDER_NOT_APPROVED`) before any `kv` write or `fetch`.
- Token validation: 8–512 visible ASCII characters, no internal whitespace; invalid input rejected with `INVALID_INPUT` before storage.
- On validation failure or credential removal the provider is disabled (`enabled:false`), so a previously enabled provider fails closed immediately; credential status transitions are `verified` / `rejected` / `missing`.
- `saveProvider` rejects additional secret-like keys including `apiToken`/`accessToken`/`providerToken`.
- Dashboard token form is rendered only for owners, uses `type="password"`, clears the field immediately on submit, never displays or re-renders the token, and the built bundle contains no token/`secretReference` strings (security tests pass).

Remaining security blockers: **live credential validation** with fresh tokens for both providers (GPLinks success shape/short-link domain still unconfirmed live), platform timeout semantics, operational content policy, and explicit owner approval for deployment/enabling. Providers remain disabled/pending with credentials `missing`.

---

## 1. Method

- Read the full provider subsystem: `tgcloud/lib/providers/{registry,response,rules,selection,service}.js`, `tgcloud/endpoints/{getProviders,saveProvider,testProvider,setProviderStatus,getSettings,saveSettings}.js`, `tgcloud/tasks/{generateShortLink,processContent,recoverPending,syncEarnings}.js`, `tgcloud/lib/{urls,redaction,repository,dispatch,errors,constants}.js`, `tgcloud/schema.js`.
- Read the dashboard provider UI (`dashboard/src/screens/Providers.jsx`, `Settings.jsx`) for exposure of provider data to the Mini App.
- Re-checked the documented SDK surface (`docs/tgcloud-sdk.md`) and scaffold capabilities (`.tgcloud/capabilities.json`) for any secret/env/fetch/timeout API.
- Reviewed the official GPLinks Terms of Service (1 April 2025) and ShrinkMe Developer API docs + Terms and Conditions (effective 12 November 2026) + FAQ.
- Ran credential-free probes against both API endpoints with dummy/invalid values only.
- Ran the existing test suite via the local runner config (pre-implementation baseline): **10 files, 198 tests passed**; post-approval suite is **11 files, 228 tests passed** (see §0 and `PROVIDER_SETUP_STATUS.md` §6).

---

## 2. Existing security controls verified (PASS)

| Control | Evidence | Verdict |
|---|---|---|
| Providers fail closed by default | `ensureDefaultProviders()` seeds `gplinks`/`shrinkme` with `enabled:false`, `approvalStatus:'pending'`; credential rows `missing`/`null` (`tgcloud/lib/repository.js`). | PASS |
| Adapters fail closed without credentials | After the post-approval implementation, `gplinks`/`shrinkme` adapters are real but call `readProviderCredential` from `kv` first; missing credentials throw `PROVIDER_CREDENTIALS_UNAVAILABLE` with zero outbound requests. Providers remain disabled/pending. | PASS (mock-tested) / live validation BLOCKED |
| Eligibility requires all gates | `evaluateProviderEligibility()` requires approved + adapter verified + credential `verified` with non-empty `secretReference` + enabled (`selection.js`). | PASS |
| Owner-only configuration | `saveProvider`, `testProvider`, `setProviderStatus` use `{ ownerOnly: true }`; admin calls return `OWNER_ONLY` (covered in `tests/providers.test.js`). | PASS |
| Secret-like input rejected | `saveProvider` rejects keys `apiKey/api_key/secret/token/password/credentials/secretReference/...` with `INVALID_INPUT` before any DB write. | PASS |
| No credential values in schema | `provider_credentials` stores only `providerId`, optional opaque `secretReference`, `credentialStatus`, `updatedAt`. No token column exists. | PASS |
| No credentials in API responses | `providerDto()` and `buildProviderView()` expose status booleans/labels only; tests assert the serialized response does not contain `secretReference`, `apiKey`, or token fields. | PASS |
| Provider logs contain codes only | `provider_logs` columns: `providerId`, `contentId`, `requestStatus`, `errorCode`, `createdAt`. Tests assert exact key set. | PASS |
| Log redaction | `redact()` masks Telegram bot tokens, tgcloud app tokens, Bearer/Basic headers, secret key/value pairs, and all URL query values. `redactError()` used in task-record errors. Tests feed fake secrets and assert `[redacted]`. | PASS |
| Response validation | `validateProviderLinkResult()` rejects non-objects, `success !== true`, missing/unsafe short URLs, unsafe schemes/hosts, non-scalar ids, mismatched `requestId`. Short URLs limited to 2048 chars and public HTTPS (`urls.js`). | PASS |
| SSRF posture | Backend never fetches user-submitted URLs; original URL validation blocks private/loopback/link-local/CGNAT/reserved IPv4 & IPv6, embedded credentials, `.local/.internal/.localhost/.home.arpa`, malformed labels. Provider host will be a fixed constant (no user-controlled URL). | PASS |
| Ambiguous provider outcome | Stale `running` `generateShortLink` (>15 min) → failed, content `failed`, admin told to check provider dashboard; never auto-creates another link (`recoverPending.js`). | PASS |
| Duplicate submission protection | Unique `(source_chat_id, source_message_id)` + unique `idempotency_key`; atomic task-record claim; pre/post short-link existence checks. | PASS |
| Bot-side vs server-side separation | `@GPLinksBot` connection is an account-level Telegram setting; nothing in LinkFlow code relies on it. | PASS |
| No secret in frontend bundle | Dashboard receives only DTOs (never `secretReference` or tokens). `Providers.jsx` has an owner-only write-only password field that posts to `saveProviderCredential`, clears immediately, and never displays the token; admins see no form. Built-bundle scan passes. | PASS |
| Owner-only `kv` credential provisioning | `saveProviderCredential` is `{ ownerOnly: true }`, accepts only allowlisted implemented adapters, stores token only in `kv` (`provider:<adapter>:api_token`), DB stores only opaque pointer `kv:provider:<adapter>:api_token` + status, validates live before `verified`, deletes token/marks rejected/disables provider on failure, supports removal, logs activity/code-only provider logs without token. Tests scan DB tables/responses/logs for token markers. | PASS (30 new adapter/credential tests) / residual risk: `kv` not a vault |
| Provider HTTP boundary | Fixed HTTPS endpoints, `encodeURIComponent` query values, bounded 8192-char response parse, strict status/error mapping, fixed redacted `AppError` messages; fetch throw/body read errors never echo URL/token/raw body. Host pinning in adapters. | PASS (mock-tested) |
| Reporting not fabricated | `supportsReporting:false`; `syncEarnings` disabled in `tgcloud.jsonc`; analytics report “Not available”. | PASS |

---

## 3. Findings and gaps

| ID | Severity | Finding | Evidence | Required remediation |
|---|---|---|---|---|
| SEC-P-01 | **Blocker** | No approved secure credential-storage mechanism exists. | `CREDENTIAL_STORAGE_INFO.available=false`; `docs/tgcloud-sdk.md` documents no env/secrets API; `.tgcloud/capabilities.json` has no secret/env capability. | Owner chooses and approves a mechanism (§4). Providers stay disabled until then. |
| SEC-P-02 | **Blocker** | GPLinks and ShrinkMe adapters are stubs — no URL encoding, request building, response mapping, error mapping, or host pinning implemented. | `tgcloud/lib/providers/registry.js`. | Implement adapters only after approval; follow §5 requirements. |
| SEC-P-03 | High (design risk) | Both APIs take the token as a **URL query parameter**. If a request URL or thrown fetch error containing the query is logged, stored, or returned, the token leaks. | GPLinks observed `?api=`; ShrinkMe docs `?api=`. `redact()` masks query values, but adapter must not rely on that alone. | Adapter builds URL locally, never logs/returns it; catches fetch errors and throws fixed typed messages; never includes `err.message` from fetch unredacted. |
| SEC-P-04 | High | No client-side timeout is implementable with documented SDK APIs (no `AbortSignal`, no timers). A hung provider call can occupy a task until platform timeout. | `docs/tgcloud-sdk.md` HTTP section; runtime is a V8 isolate without `setTimeout`. | Confirm platform task timeout and whether `sdk/fetch` accepts `signal`; record accepted residual risk; keep recovery sweep conservative. |
| SEC-P-05 | Medium | No per-provider rate limiting or quota handling. ShrinkMe documents a 50,000/day account cap; GPLinks publishes none. | `generateShortLink.js` only retries on thrown errors; no adapter mapping. | Map HTTP 429/`Retry-After`; classify ShrinkMe daily-limit message as non-burning quota failure; optional proactive limiter via `kv.incr` later. |
| SEC-P-06 | Medium | Response validator does not pin the provider's expected short-link domain. | `validateShortUrl` accepts any public HTTPS host; ShrinkMe docs say short links are always `shrinki.cc`; GPLinks domain TBD. | In each adapter, require the short URL hostname to equal/match the provider's documented domain before returning success. |
| SEC-P-07 | Medium | The API can shorten a URL that violates provider terms; the project has URL safety checks but no destination-content category policy. | `urls.js` only checks scheme/host syntax/safety; provider ToS prohibit piracy, adult, malware, scams, gambling, etc. | Add an operational content policy for submitting admins; document in setup/terms docs; consider admin acknowledgement in destination post wording. |
| SEC-P-08 | Medium | `testProvider` will need to create a real link (neither API has a token-info endpoint), which could confuse “connection test” with “publishable link creation”. | `testProvider.js` calls `adapter.validateConfiguration`; provider docs list only shorten operation. | Decide test semantics (§6 of compatibility docs); use a fixed harmless test URL; keep test result out of `short_links`. |
| SEC-P-09 | Low | `short_links` has no database uniqueness constraint for “one active link per content”; duplicate prevention is application-level. | `tgcloud/schema.js` indexes but does not enforce uniqueness on `shortLinks.contentId`. | Accept application-level checks or add a partial unique index in a future schema change (requires migration approval). |
| SEC-P-10 | Low | Test doubles for `sdk` currently throw on `fetch` and `kv` usage. | `tests/mocks/sdk.js` exports `fetch` throwing “not used” and `kv` throwing proxy. | When implementation is approved, extend mocks to support fetch/kv with injectable handlers and add adapter/credential tests. |
| SEC-P-11 | Info | Token rotation/revocation: ShrinkMe docs say a leaked token is replaced via Support; GPLinks offers dashboard token regeneration (owner-reported token generation). No self-serve rotation contract verified for GPLinks. | Provider sites. | Document rotation runbook; never reuse tokens; never use tokens previously exposed anywhere. |

---

## 4. Secure multi-provider credential design (proposal — not implemented)

### 4.1 Constraint

The deployed code can use only: own modules under `tgcloud/`, the database, `api`, `fetch`, `cache`, `kv`, `tasks`, `console`. There is **no documented environment-variable or secret-injection API**, and the project's own `SECURITY.md` forbids secrets in ordinary DB columns, settings, frontend, Git, or logs.

### 4.2 Options evaluated

| Option | How it works | Assessment |
|---|---|---|
| **A. Platform-native secret store / env injection (preferred)** | Wait for Telegram Serverless to document a secrets facility (env vars or secret bindings) once the project leaves the waitlist, then read provider tokens server-side at runtime. | **Preferred.** No secret at rest in project-controlled storage. Currently **unavailable/unverified** — blocks activation. |
| **B. Persistent `kv` store, per-provider keys, write-only endpoint (interim)** | Owner-only endpoint accepts a token over the platform-authenticated HTTPS Mini App call, writes it to `kv` under e.g. `provider:gplinks:api_token` (keys allow `A-Za-z0-9_-.:/`, ≤128 chars; values JSON ≤64 KB), never returns or logs it; `provider_credentials.secret_reference` stores only the pointer string (`kv:provider:gplinks:api_token`), never the token; credential status becomes `verified` only after a successful live validation. No endpoint ever reads the value back to a client. | **Viable only with explicit owner risk acceptance.** Platform-supported API, keeps secrets out of DB/Git/frontend/logs. **Weaker than a vault:** `docs/tgcloud-sdk.md` documents no at-rest encryption, access audit, or per-module access control for `kv`; any deployed code and platform operators could read it. Token remains in query strings per provider API design. |
| **C. Rejected approaches** | Token in DB settings/columns; token in frontend or Mini App; token in a committed/ignored source file under `tgcloud/`; token in task payloads; token in `owner-config.js`. | **Reject.** Violates `SECURITY.md`; source files are uploaded on push and visible in code snapshots; DB/settings are plaintext and can appear in logs/exports; git-ignored source is too easy to leak and has no rotation story. |

### 4.3 Recommended design if Option B is approved

- **One credential per provider** (never share/reuse tokens between providers). Keys: `provider:gplinks:api_token`, `provider:shrinkme:api_token` (or a generic `provider:<adapterName>:api_token` validated against the adapter allowlist `gplinks|shrinkme`).
- **Write path:** new owner-only endpoint (e.g. `saveProviderCredential`) or extend `testProvider` to accept a token only in the request body:
  - Request body accepted only from an active owner (`ctx.initData` verified by platform; never trust supplied IDs).
  - Reject if adapter is unknown; never include the token in validation error messages.
  - Store in `kv` first (overwrite = rotation); call the adapter's live `validateConfiguration` with the stored credential; on success set `provider_credentials.credential_status='verified'` and `secret_reference='kv:<key>'`; on failure set `rejected` and optionally delete the `kv` value.
  - Never write the token to `activity_logs`, `error_logs`, `provider_logs`, or admin notifications.
- **Read path:** adapter reads `kv.get(key)` at call time inside the server task; never exposed through any endpoint or DTO. If `kv.get` returns null, throw `PROVIDER_CREDENTIALS_UNAVAILABLE` (fail closed).
- **Rotation/removal:** owner re-submits a new token (overwrite) and re-tests; removal deletes the `kv` key and sets status `missing`. Old token is revoked at the provider dashboard.
- **Blast-radius limits:** only `getProviderMetadata`/`getSettings` report availability booleans; `secret_reference` is never serialized; tests must assert no response includes the token or the kv key.
- **Prerequisite:** explicit user approval of Option B (or wait for Option A) is required before any code is written.

---

## 5. Provider terms and legitimate-traffic review

### 5.1 GPLinks (Terms of Service, last updated 1 April 2025)

| Clause | Requirement | LinkFlow implication |
|---|---|---|
| §6.1 | Disclose traffic sources on request (domains, apps, channels, groups, posts/screenshots). | Owner must be prepared to disclose the destination group and posting style if asked. |
| §6.2 | Traffic must be genuine, human-generated, organic. | Real group members clicking links themselves to reach content is the intended model. |
| §7 | Prohibited destinations: CSAM, violence/hate, illegal (drugs, weapons, hacking, piracy/warez, counterfeits), malware, scams/phishing, unlicensed gambling, deceptive content. | Admin submissions must be reviewed against this list; LinkFlow code does not classify content. |
| §8 | Prohibited traffic: self-clicks, incentivized/forced clicks, bots/automation/headless/click farms, VPN/proxy/datacenter spoofing, spam, redirect loops/chains, traffic exchange/PTC, hiding referrers, iframe/pop-under manipulation. | No automatic clicking or bot visits; no “click to unlock/reward” wording in posts; no redirect chaining; single short link per post. |
| §13 | API keys confidential; no rate-limit bypass or prohibited use; account may be throttled/revoked. | Token never leaves server; no scraping; honour rate limits. |
| Homepage/FAQ | Sharing on community platforms including Telegram/YouTube/Website is described as the normal use case. | Telegram group distribution is consistent with the service's intended use. |

### 5.2 ShrinkMe (Terms and Conditions, effective 12 November 2026)

| Clause | Requirement | LinkFlow implication |
|---|---|---|
| §5 | Prohibited destinations: illegal content, malware, phishing/scams, copyright infringement/piracy, CSAM, porn (unless written permission), terrorism/violence/hate, illegal drugs/weapons/counterfeits/unlicensed gambling/pyramid schemes, others' private info, spam, redirect chains, content harming visitors/advertisers. | Same content-review obligation for admin-submitted destinations. Also note ShrinkMe forbids linking to another shortener/redirect chain — destination must be the original URL, which matches the LinkFlow flow. |
| §6 | No bots/scripts/crawlers/click farms/traffic exchange/PTC; **do not open own links or ask friends, groups or members to click for you**; no forcing/tricking/rewarding clicks (“click to unlock”, auto-redirects, pop-unders, hidden frames, accidental click placement); no hiding link pages or blocking ads; no VPN/proxy location faking; no spam/mass messaging; follow the rules of platforms where links are shared (Telegram). | The bot must never simulate clicks. Posts must present the link as the destination for the content, not as a favour/forced step; avoid “support us by clicking” or “click to unlock” wording. Destination group should be an opt-in audience. Respect Telegram's rules on spam. |
| §7 | Paid view = real visitor, JS+cookies, no adblock, reaches destination; one paid view per visitor per 24 h. | No expectations of guaranteed earnings should be shown in the dashboard; earnings stay “Not available” until a reporting API exists. |
| §9.1 | Developer API is provided as-is; keep API key secret; provider may set rate limits/quotas and withdraw access for misuse; every link made with a tool is subject to the Terms. | Store token server-side only; never in frontend/Git/logs; handle quota errors gracefully. |
| FAQ | Sharing location examples explicitly include Telegram. | Telegram group sharing is an advertised use case. |

### 5.3 Shared compliance controls required from LinkFlow (non-code and code)

1. **No artificial clicks, bots, auto-visits, incentivized or forced clicks** — already stated in `SECURITY.md`; implementation must never add any visit/click automation.
2. **Post wording policy:** present content with its monetized link naturally; avoid “click to support”, “unlock”, “reward”, or instructions to click. The saved GPLinks footer (“Some links may be monetized. Please review the destination before continuing.”) is a transparent disclosure and supports compliance.
3. **Content-category policy for admins:** admins must not submit destinations in the prohibited categories listed by either provider (§7 GPLinks / §5 ShrinkMe). This audit found no technical enforcement in code (URL checks only); document as an operational policy and consider a future admin confirmation field or manual review state if required.
4. **Provider selection:** because ShrinkMe's terms treat traffic rules seriously and GPLinks requires source transparency on request, the owner should keep the `manual`/`single` selection mode explicit and be able to disable a provider quickly (`setProviderStatus` already supports owner-only disable).
5. **No guaranteed earnings claims:** dashboard already shows “Not available” for earnings; keep it that way until officially supported reporting exists.
6. **No credential reuse:** each provider has its own token; tokens previously exposed anywhere must be regenerated and never used; tokens are created/rotated only in provider dashboards, never in this repository.

---

## 6. Security verdicts

| Area | GPLinks | ShrinkMe |
|---|---|---|
| Existing provider-layer controls (before activation) | PASS | PASS |
| Terms/traffic review completed | PASS (conditional on §5.3 controls) | PASS (conditional on §5.3 controls) |
| Credential storage | **IMPLEMENTED** (owner-approved interim `kv`; residual risk documented — not a vault/KMS; platform-native Option A remains preferred) | **IMPLEMENTED** (same) |
| Adapter HTTP boundary hardening | **IMPLEMENTED & MOCK-TESTED** | **IMPLEMENTED & MOCK-TESTED** |
| Live credential test | **BLOCKED** (fresh unexposed token required; secure input channel needed) | **BLOCKED** (same) |
| **Overall provider security readiness** | **BLOCKED for live activation** — implementation controls pass mocked tests; live validation, timeout confirmation, operational policy, and owner approval remain | **BLOCKED for live activation** (same) |

No secrets were exposed during this audit; all probes used dummy/invalid values and no token material was requested. The post-approval implementation did not use any real provider token; all outbound HTTP in tests was mocked.
