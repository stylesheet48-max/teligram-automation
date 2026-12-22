# LinkFlow Bot — GPLinks API Compatibility Review

**Date:** 2026-12-19
**Provider:** GPLinks (`gplinks.com`; formerly `gplinks.in`)
**Audit mode:** Read-only. No token requested or used; only credential-free probes with dummy strings were sent.
**Overall GPLinks status:** **PARTIAL** (API compatibility) / **BLOCKED** (live activation — see [PROVIDER_INTEGRATION_READINESS.md](./PROVIDER_INTEGRATION_READINESS.md))

> **Post-approval implementation update (2026-12-19):** The GPLinks adapter is now implemented in `tgcloud/lib/providers/gplinks.js` (shared helper `http.js`; registered in `registry.js`), with fixed endpoint `GET https://api.gplinks.com/api`, `encodeURIComponent` query encoding for `api`/`url` (no `alias`, JSON mode), 8192-char response cap + `try/catch` JSON parse, HTTP-200 error-envelope classification, normalized success `{ success:true, shortUrl, providerLinkId:null }`, and short-link host pinned to `gplinks.com`/`.co`/`.pro`/`.in` (fails closed for other hosts; actual live domain still to confirm). Owner-approved `kv` credential storage is implemented via owner-only `saveProviderCredential` (`tgcloud/lib/providers/credentials.js`). Live credential test remains **BLOCKED** (fresh token + secure input required). The audit tables below are historical pre-implementation findings; see `PROVIDER_FINAL_READINESS.md` §4 for current state.

---

## 1. Sources reviewed

| Source | Access | What it established |
|---|---|---|
| Official Terms of Service, `https://gplinks.com/pages/terms` (last updated 1 April 2025) | Public, retrieved | API rules (§13), prohibited traffic (§8), prohibited destinations (§7), traffic-source transparency (§6). |
| Developer API page `https://gplinks.com/member/tools/api` | **Login-gated** (verified: unauthenticated request returns the sign-in page) | Owner has access while signed in. Its exact parameter table could not be re-retrieved during this audit, so parameter names below are marked *observed* vs *documented*. |
| Live endpoint probes (no token / dummy invalid token), 2026-12-19 | Public | Endpoint host, HTTP method, error JSON shape, `format=text` behaviour, HTTP status codes, response headers. |
| Current LinkFlow source (`tgcloud/lib/providers/*`, `tgcloud/tasks/generateShortLink.js`, `tgcloud/lib/urls.js`, `tgcloud/endpoints/testProvider.js`, `tgcloud/lib/repository.js`) | Local | Current implementation is a fail-closed stub with no HTTP client. |

No third-party tutorial or unofficial bot repository was treated as documentation of the API.

---

## 2. Observed API contract (credential-free probes)

```text
Endpoint (observed):  GET https://gplinks.com/api
                      (https://api.gplinks.com/api also answered identically)
Auth:                 query parameter `api` = account API token
Destination:          query parameter `url` = original URL
Optional:             `alias` (accepted without immediate error; exact validation rules undocumented to this audit)
Optional:             `format=text` returns only the short URL; on error the body is empty
```

Observed responses (all returned **HTTP 200**, including errors):

| Request | HTTP | Body |
|---|---|---|
| `GET /api` (no params) | 200 | `{"status":"error","message":"Invalid API call","shortenedUrl":""}` |
| `GET /api?api=<dummy>&url=<encoded example.com>` | 200 | `{"status":"error","message":"Invalid API token","shortenedUrl":""}` |
| `GET /api?api=<dummy>&url=<encoded example.com>&alias=abc` | 200 | `{"status":"error","message":"Invalid API token","shortenedUrl":""}` |
| `GET /api?api=<dummy>&url=<encoded example.com>&format=text` | 200 | *(empty body)* |

Observed headers (relevant): `content-type: application/json`, `cache-control: no-store, no-cache, must-revalidate`, `x-robots-tag: noindex, nofollow`, PHP/LiteSpeed/Cloudflare origin.

**Success shape:** not observed with a live token. The API uses the same `status` / `shortenedUrl` / `message` envelope as the standard shortener API (confirmed by identical error responses), and the `@GPLinksBot` is reported connected, but the success body and the actual short-link domain **must be confirmed by the live test in §7** before coding. Do not assume the success shape from ShrinkMe's docs.

**Parameter table to confirm from the signed-in Developer API page:** parameter names (`api`, `url`, `alias`, `format`, possibly others such as link type), maximum URL length, alias rules, allowed short-link domain(s), any daily limit.

---

## 3. Comparison: actual API vs. current LinkFlow implementation

| Requirement | GPLinks API reality | Current LinkFlow code | Gap |
|---|---|---|---|
| HTTP call | `GET https://gplinks.com/api` with query params | No adapter; `createShortLink()` throws `PROVIDER_NOT_APPROVED`; no `sdk/fetch` import anywhere | Implement adapter HTTP call |
| Credential location | Query parameter `api` (cannot be sent as a header per observed API) | No credential value stored; `secret_reference` null | Secure storage + injection design required |
| URL encoding | Original URL must be `encodeURIComponent`-encoded; `&`/`?`/`#`/`+` would otherwise corrupt the query | No request built | Build query with `URLSearchParams`/`encodeURIComponent`; encode token too |
| Response parsing | JSON `status` / `shortenedUrl` / `message`; errors are **HTTP 200** with `status:"error"`; slashes may be JSON-escaped (any JSON parser handles) | `validateProviderLinkResult` expects normalized `{success:true, shortUrl, providerLinkId?}` | Adapter must map `status==='success'` → `success:true`, `shortenedUrl` → `shortUrl`; must **not** rely on `res.ok` |
| Error message shape | `message` is a string on observed errors; may be an array for alias problems on this API family | `validateProviderLinkResult` rejects `success !== true` | Adapter normalizes string/array to a safe, short, redacted message |
| Short-link host | Expected fixed GPLinks domain — **not yet confirmed** | `validateShortUrl` accepts any public HTTPS host | Pin expected host suffix (and port) in the GPLinks adapter; reject others |
| Link identifier | None in the response envelope observed so far | `providerLinkId` optional (null allowed) | Return `null` unless live test shows an id field |
| Reporting API | None documented | `supportsReporting:false`; `syncEarnings` disabled | Keep disabled |
| Duplicate behaviour | Not documented publicly | Content-level dedupe, pre-check + re-check, deterministic `requestId` not sent to provider | Verify with live test whether repeating the same `url` returns the same short link |
| Idempotency key param | None observed | `requestId` used only for local response matching; provider never sees it | Rely on same-URL dedupe behaviour (verify) + existing task/recovery safety |
| Timeout | Not documented | None; SDK `fetch` has no documented `AbortSignal`/timers | See §4 timeout finding |
| Rate limit | Not published; ToS §13.3 allows throttling/revoking API access for abuse | Task retry handles `RATE_LIMITED` + `details.retryAfter` up to 4 attempts/30s-2m-10m | Adapter must map 429/`Retry-After`; no proactive limiter exists |
| Terms / traffic policy | ToS §6.2, §7, §8, §13 (see `PROVIDER_SECURITY_AUDIT.md` §5) | Security policy forbids fake/incentivized clicks; no content-category gate in code | Add operational content policy + confirm traffic model with provider if needed |

---

## 4. Detailed dimension verification

### 4.1 URL encoding
- The original URL passes through `validateOriginalUrl()` (`tgcloud/lib/urls.js`) before shortening: HTTPS only by default, no embedded credentials, blocks localhost/private/link-local/reserved hosts, max 2048 chars. Good.
- **Missing:** the adapter does not exist, so nothing encodes `url` or `api` into the query string. Requirement: build the request URL with `encodeURIComponent`/`URLSearchParams` so `&`, `+`, `#`, `?`, spaces and non-ASCII destination URLs survive intact.
- Since the token is also a query value, encode it as well, and never place the assembled URL in logs, error messages, `lastError`, or notifications.

### 4.2 Response parsing
- `validateProviderLinkResult()` (`tgcloud/lib/providers/response.js`) already rejects non-objects, `success !== true`, missing/unsafe `shortUrl`, non-scalar `providerLinkId`, and mismatched `requestId`. It requires an HTTPS public short URL.
- **Missing:** GPLinks mapping. Adapter must:
  1. Read body as text, cap size (e.g. reject > 8 KB) before `JSON.parse` in try/catch.
  2. Treat `HTTP 429` separately (rate limit); treat any non-2xx as provider API error.
  3. For HTTP 200: if `body.status === 'success'` and `shortenedUrl` is a string → return `{ success: true, shortUrl, providerLinkId: null }`.
  4. If `body.status === 'error'` → throw a typed `AppError` with a fixed, safe message derived from the error text (bounded, redacted). Never echo raw bodies or URLs.
  5. Reject HTML/Cloudflare challenge pages (JSON parse failure → `PROVIDER_API_ERROR`).
  6. Verify the short URL host belongs to the GPLinks short-domain(s) confirmed in §7.

### 4.3 Timeout handling
- `docs/tgcloud-sdk.md` (HTTP section) documents `fetch(url, { method, headers, body })` and response readers; it documents **no** `AbortSignal`/`signal` option, and the runtime has no `setTimeout`/`AbortController` (V8 isolate, no Node timers). A client-side timeout **cannot be implemented with documented APIs**.
- What the project already has instead:
  - `generateShortLink` retries only on thrown typed errors within a bounded budget (max 4 attempts; 30s / 2m / 10m backoff).
  - `recoverPending` marks a `generateShortLink` task stuck in `running` for >15 min as failed, sets content `failed`, and notifies admins to check the provider dashboard before retrying — it never auto-creates a second link.
- **Open blocker:** confirm the platform's own execution timeout for a task run and whether `sdk/fetch` accepts an undocumented `signal`. Until confirmed, a hung GPLinks request relies on the platform timeout + recovery sweep. Document this as an accepted platform constraint.

### 4.4 Rate limits
- GPLinks publishes no numeric API rate limit. ToS §13.2 forbids bypassing limits; §13.3 permits throttling/revoking for abuse.
- Current task logic: `RATE_LIMITED` is retryable and honours `err.details.retryAfter` (seconds) via `Math.min(86400, Math.max(backoff, requested))`.
- **Missing:** no adapter mapping for HTTP 429/`Retry-After`, no proactive per-provider limiter, and no distinct handling for an account-level daily quota message (should exhaust retries quickly and surface a clear non-retryable failure rather than burning 4 retries).

### 4.5 Error handling and logging
- Errors are typed (`AppError`), redacted via `redact()` before storage/notification, provider logs store only `providerId`, `contentId`, `requestStatus`, `errorCode`. Good.
- **Missing:** adapter-level error mapping with fixed safe messages; explicitly ensure `err.message` never includes the request URL/query string even if `sdk/fetch` rejects with a URL-bearing error. (`redact()` masks query values as defense in depth.)

### 4.6 Duplicate prevention
- Content dedupe: unique `(source_chat_id, source_message_id)` and unique `idempotency_key` (`tgcloud/schema.js`).
- Task claim: `beginTaskRecord` uses an atomic conditional update on `(attempts, status)` so a task record runs once per attempt.
- Link existence: `getActiveShortLink(contentId)` is checked before calling the provider and again immediately before insert; if a link appeared meanwhile, the new one is not inserted.
- Interrupted call: `recoverPending` never auto-retries a stale `running` generation.
- Residual risks: (a) `short_links` has no DB uniqueness constraint on an “active link per content”, so two races are only protected by application checks; (b) provider-side dedupe for the same original URL is unverified for GPLinks — the live test in §7 must confirm it; (c) a network error after provider-side creation will be retried once as `PROVIDER_API_ERROR` within budget and could create a second provider link if GPLinks does not dedupe identical URLs.

### 4.7 Adapter contract mapping

Expected adapter output consumed by the existing task (`generateShortLink.js`):

```js
// GPLinks adapter once implemented (design only — NOT written)
{
  id: 'gplinks',
  verificationStatus: 'verified',   // only after docs + live test + security review
  verified: true,
  supportsReporting: false,
  allowAutomaticSelection: false,   // keep false until explicitly approved
  async validateConfiguration() {}, // live call to validate token; see §6 note
  async createShortLink({ originalUrl, requestId }) {
    // returns { success: true, shortUrl, providerLinkId: null }
    // or throws AppError('RATE_LIMITED', ..., { retryAfter }) / AppError('PROVIDER_API_ERROR', ...)
  },
  async getReport() { /* PROVIDER_API_ERROR — unsupported */ }
}
```

---

## 5. Compatibility matrix

| Dimension | Result | Reason |
|---|---|---|
| Endpoint and method identified | **PASS** | `GET https://gplinks.com/api` responds; error envelope confirmed. |
| Auth parameter and error shape | **PASS** | `api` query param; invalid token → `{"status":"error","message":"Invalid API token","shortenedUrl":""}`. |
| Full official parameter documentation captured | **PARTIAL** | Developer API page is login-gated; needs owner-side capture of the parameter table. |
| Success response shape / short-link domain | **PARTIAL** | Not observed live; must be captured in the safe test. |
| Current LinkFlow adapter implementation | **BLOCKED** | Stub only; no HTTP call, no mapping, no encoding. |
| URL encoding design | **BLOCKED** | Not implemented (requires adapter). |
| Timeout handling | **BLOCKED** | No documented SDK timeout primitive; platform timeout confirmation pending. |
| Rate-limit handling | **PARTIAL** | Task-level retry mechanism exists; adapter mapping and quota policy missing. |
| Error handling / redaction | **PARTIAL** | Project-level redaction and typed errors exist; adapter mapping missing. |
| Duplicate prevention | **PARTIAL** | Application-level protections exist; provider-side dedupe unverified. |
| Secure credentials | **BLOCKED** | No platform secret store documented; design options in `PROVIDER_SECURITY_AUDIT.md` §4. |
| Live API test | **BLOCKED** | Pending owner-run test (§7). |
| Terms/traffic review | **PASS (conditional)** | Reviewed 2026-12-19; compliance obligations recorded in `PROVIDER_SECURITY_AUDIT.md` §5. |
| **Overall GPLinks integration readiness** | **BLOCKED** | Adapter + credentials + live verification outstanding. |

---

## 6. Note on `testProvider` / `validateConfiguration`

GPLinks exposes no documented token-check or account-info endpoint. The only documented operation is creating a short link. Therefore a connection test (`testProvider` → `adapter.validateConfiguration`) would have to create a real short link for a fixed harmless test URL. Design decision needed before implementation: either
- (a) validate by creating a link to a fixed safe URL (e.g. `https://example.com/`, if GPLinks allows the domain) and record/clean up accordingly, or
- (b) have `validateConfiguration` only confirm that a stored credential exists and let a separate explicit “Test short link creation” action do the live call.

---

## 7. Safe API test procedure — GPLinks (owner-run, do not run in chat/logs)

**Preconditions:** explicit owner approval; token is available only on the owner's own device; never paste the token into chat, a file in this repo, a report, a shell history entry, or a screenshot.

1. Capture the signed-in Developer API page parameter table (parameter names, optional fields, short-link domain, any stated limit) **without copying the token value**. Record it in this document (or a follow-up note).
2. In a local terminal, read the token without echoing it:
   ```bash
   read -rs -p "GPLinks token: " GPLINKS_API_TOKEN; echo
   export GPLINKS_API_TOKEN
   ```
3. Run the safe test with a harmless destination (encoded):
   ```bash
   curl -sS -o /tmp/gplinks_test.json -w "HTTP %{http_code}\n" \
     --get "https://gplinks.com/api" \
     --data-urlencode "api=${GPLINKS_API_TOKEN}" \
     --data-urlencode "url=https://example.com/?a=1&b=2#frag"
   python3 -c 'import json; d=json.load(open("/tmp/gplinks_test.json")); print({"status": d.get("status"), "keys": sorted(d.keys()), "host": __import__("urllib.parse", fromlist=["urlparse"]).urlparse(d.get("shortenedUrl","")).netloc})'
   ```
   - Expected: `status = success`, a `shortenedUrl` whose host belongs to GPLinks, no token in the file.
   - The probe tests that `&`, `=`, `#` in the URL survive encoding.
4. Duplicate-behaviour check: repeat step 3 once with the exact same `url`. Record whether the same `shortenedUrl` is returned. This determines whether retry-after-ambiguous-outcome is safe for GPLinks.
5. Error-behaviour check (no secret exposure): call again with `api=invalid_test_token` and confirm the error envelope (already observed in this audit; re-confirm HTTP status).
6. `format=text`: optional; if used, confirm the body is only the URL. LinkFlow will use JSON format.
7. Record results (status, host, whether duplicate returned same link, HTTP codes) **without token, full request URL, or full short link if unwanted**.
8. Clean up: delete the test link(s) from the GPLinks dashboard if the dashboard allows it.
9. Clear the environment variable (`unset GPLINKS_API_TOKEN`) and remove `/tmp/gplinks_test.json`. If the token was ever displayed, pasted in chat, or written to a file, treat it as exposed and regenerate it in the account dashboard before any integration use.

**Pass criteria:** `status:"success"`, parsed JSON, expected short-link host, safe encoding of reserved characters, documented result for repeat-same-URL, no token leakage.
