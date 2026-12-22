# LinkFlow Bot — ShrinkMe API Compatibility Review

**Date:** 2026-12-19
**Provider:** ShrinkMe (`shrinkme.io`)
**Audit mode:** Read-only. No token requested or used; only credential-free probes with dummy strings were sent.
**Overall ShrinkMe status:** **PASS** (API compatibility) / **BLOCKED** (live activation — see [PROVIDER_INTEGRATION_READINESS.md](./PROVIDER_INTEGRATION_READINESS.md))

> **Post-approval implementation update (2026-12-19):** The ShrinkMe adapter is now implemented in `tgcloud/lib/providers/shrinkme.js` (shared helper `http.js`; registered in `registry.js`), with fixed endpoint `GET https://shrinkme.io/api`, `encodeURIComponent` query encoding for `api`/`url` (no `alias`, JSON mode), 8192-char response cap + `try/catch` JSON parse, string/array `message` handling, HTTP-200 error classification (token / daily limit → `RATE_LIMITED` with `retryAfter: 86400` / domain / URL / rate limit / generic), normalized success `{ success:true, shortUrl, providerLinkId:null }`, and short-link host pinned to `shrinki.cc`. Owner-approved `kv` credential storage is implemented via owner-only `saveProviderCredential` (`tgcloud/lib/providers/credentials.js`). Live credential test remains **BLOCKED** (replacement token + secure input required). The audit tables below are historical pre-implementation findings; see `PROVIDER_FINAL_READINESS.md` §4 for current state.

---

## 1. Sources reviewed

| Source | Access | What it established |
|---|---|---|
| Official Developer API docs, `https://shrinkme.io/developers` | Public, retrieved 2026-12-19 | Endpoint, method, parameters, success/error shapes, error messages, encoding rules, daily limit, “same long link → same short link” behaviour, token guidance. |
| Official Terms and Conditions, `https://shrinkme.io/pages/terms` (effective 12 November 2026) | Public, retrieved | Prohibited destinations (§5), traffic rules and fraud (§6), developer tools (§9). |
| Official FAQ, `https://shrinkme.io/pages/faq` and homepage | Public | Paid-view criteria, exposure of links (“Telegram” explicitly listed as a place to share links). |
| Live endpoint probes (no token / dummy invalid token), 2026-12-19 | Public | HTTP 200 on errors, exact error JSON, `format=text` empty body on error. |
| Current LinkFlow source (`tgcloud/lib/providers/*`, `tgcloud/tasks/generateShortLink.js`, `tgcloud/lib/urls.js`, `tgcloud/endpoints/testProvider.js`, `tgcloud/lib/repository.js`) | Local | Current implementation is a fail-closed stub with no HTTP client. |

---

## 2. Official API contract

From the official docs (`https://shrinkme.io/developers`):

```text
Endpoint:  GET https://shrinkme.io/api
Send values in the query string.
```

| Param | Meaning | Required |
|---|---|---|
| `api` | Account API token | Required |
| `url` | Long URL. If it contains `&`, `+` or `#`, URL-encode it. | Required |
| `alias` | Custom ending: letters, numbers, `-`, `_`, max 30 chars | Optional |
| `format` | `text` returns only the short URL; on any error the answer is empty | Optional |

**Success (JSON default):**
```json
{ "status": "success", "shortenedUrl": "https://shrinki.cc/AbC1" }
```

**Error (HTTP is still 200 — check `status`, not the HTTP code):**
```json
{ "status": "error", "message": "Invalid API token", "shortenedUrl": "" }
```
`message` may be a string or a list (e.g. `["Alias already exists."]`).

**Documented error messages:** `Invalid API call`, `Invalid API token`, `Alias already exists.`, `Alias can only contain letters, numbers, dash and underscore`, `Maximum alias length is 30 characters.`, `This alias is a reserved word.`, `Your account has exceeded its daily created short links limit.`, `URL is invalid.`, `This domain is not allowed on our system.`

**Documented behaviour notes:**
- Errors still return **HTTP 200**.
- Same long link again → **same short link**, not a new one.
- A ShrinkMe short link passed as `url` is returned as-is.
- Missing `http://`/`https://` makes the API add `http://` — LinkFlow always sends a validated `https://` URL, so this will not occur.
- Short link address is **always on `shrinki.cc`** (not `shrinkme.io`).
- Limit: **50,000 new links per day per account**.
- JSON slashes may be escaped (`https:\/\/...`); standard JSON parsing handles this.
- Token guidance: “Keep it on your server. Anyone with it can make links in your account.”
- No list/edit/delete API; reporting is not offered via the API (“The API only shortens.”).

**Credential-free probes performed 2026-12-19:**

| Request | HTTP | Body |
|---|---|---|
| `GET https://shrinkme.io/api` | 200 | `{"status":"error","message":"Invalid API call","shortenedUrl":""}` |
| `GET https://shrinkme.io/api?api=<dummy>&url=<encoded example.com>` | 200 | `{"status":"error","message":"Invalid API token","shortenedUrl":""}` |
| `GET https://shrinkme.io/api?api=<dummy>&url=<encoded example.com>&format=text` | 200 | *(empty body)* |

The live success response with a real token remains to be confirmed by the safe test in §7.

---

## 3. Comparison: actual API vs. current LinkFlow implementation

| Requirement | ShrinkMe API reality | Current LinkFlow code | Gap |
|---|---|---|---|
| HTTP call | `GET https://shrinkme.io/api` | No adapter; `createShortLink()` throws `PROVIDER_NOT_APPROVED`; no `sdk/fetch` import anywhere | Implement adapter HTTP call |
| Auth | Query parameter `api` | No credential value stored | Secure storage + injection design required |
| URL encoding | `encodeURIComponent(url)`; docs explicitly warn about `&`, `+`, `#` | No request built | Build query with encoding for token, URL, alias |
| Response parsing | HTTPS 200 always; JSON `status` / `shortenedUrl` / `message` (string or array); slashes escaped | `validateProviderLinkResult` expects normalized `{success:true, shortUrl, providerLinkId?}` | Adapter maps `status==='success'` → `success:true`, `shortenedUrl` → `shortUrl`; must ignore `res.ok` as the success test |
| Short-link host | Always `shrinki.cc` | `validateShortUrl` accepts any public HTTPS host | Adapter must enforce `hostname === 'shrinki.cc'` (or `.shrinki.cc` if a subdomain is ever documented) |
| Link ID | Not present in API response | `providerLinkId` optional null | Return `null` |
| Reporting | None (API only shortens) | `supportsReporting:false`; `syncEarnings` disabled | Keep disabled |
| Duplicate behaviour | **Documented:** same long link → same short link | App-level dedupe: pre-check, post-check before insert, single-claim task record, no auto-retry on stale running task | Good alignment; still add regression test with mocked repeat response |
| Idempotency key param | None | `requestId` local only | Provider same-URL dedupe covers retries |
| Daily quota | 50,000 new links/day; exact error message published | No quota handling | Map the limit message to a non-retryable/quota error path (design) |
| Timeout | Not documented | None; SDK `fetch` has no documented `AbortSignal`/timers | See §4.3 |
| Rate limit | “We may set rate limits and quotas… withdraw access for misuse” (Terms §9.1); daily 50k documented | Task retry handles `RATE_LIMITED` + `details.retryAfter` | Adapter must map 429/`Retry-After`; no proactive limiter exists |
| Terms / traffic | Terms §5, §6, §9 (see `PROVIDER_SECURITY_AUDIT.md` §5) | No content-category gate in code | Operational content policy + wording rules for posts |

---

## 4. Detailed dimension verification

### 4.1 URL encoding
- Original URL is validated by `validateOriginalUrl()` before shortening: HTTPS only by default, no embedded credentials, unsafe hosts blocked, max 2048 chars. Good.
- **Missing:** adapter implementation. Requirements:
  - `encodeURIComponent` every query value (`api`, `url`, optional `alias`).
  - Do not use `format=text`; use the default JSON mode so failures are diagnosable.
  - Do not send `alias` unless a deterministic, collision-safe alias scheme is designed (reusing an alias across different URLs fails with “Alias already exists.”). Leaving `alias` out is simplest and preserves provider-side same-URL dedupe.
  - Original URLs longer than practical GET limits (2048 chars) are already bounded by `LIMITS.MAX_URL_LENGTH = 2048`; document that very long URLs produce long request lines.

### 4.2 Response parsing
- `validateProviderLinkResult()` already enforces normalized shape, public HTTPS short URL, scalar/optional id, and ignores unknown extra fields. Good.
- **Missing:** ShrinkMe mapping:
  1. Read response as text with a size cap (e.g. 8 KB), `JSON.parse` in try/catch.
  2. If `res.status === 429` → `RATE_LIMITED` (with `retryAfter` from `Retry-After` header if present).
  3. If non-2xx (other than 429) → `PROVIDER_API_ERROR` (safe message).
  4. If JSON `status === 'success'` and `typeof shortenedUrl === 'string'` → validate host is `shrinki.cc`, then return `{ success: true, shortUrl, providerLinkId: null }`.
  5. If JSON `status === 'error'` → classify message (string or array joined safely): token error → `PROVIDER_CREDENTIALS_UNAVAILABLE` (non-retryable, config error); daily-limit message → quota error (non-retryable or long-delay, design decision); domain-not-allowed / URL invalid → `PROVIDER_API_ERROR` non-retryable; unknown → `PROVIDER_API_ERROR`.
  6. Never return raw provider message verbatim if it could echo the token/URL; use fixed messages plus a bounded sanitized reason.

### 4.3 Timeout handling
- `docs/tgcloud-sdk.md` documents no `signal`/`AbortSignal` option and the runtime provides no timers; a client-side request timeout **cannot be implemented with documented APIs**. This is a platform-level blocker/constraint, identical for both providers.
- Existing compensating behaviour: bounded retries (max 4 attempts; 30s / 2m / 10m), and `recoverPending` treats a `generateShortLink` task stuck in `running` >15 min as failed-with-unknown-outcome, requiring an admin to check the provider dashboard before manual retry.
- For ShrinkMe specifically, a retried identical URL is documented to return the same short link, which lowers duplicate risk for ambiguous outcomes. Still confirm the platform task timeout and whether `sdk/fetch` supports an undocumented `signal`.

### 4.4 Rate limits
- Documented: 50,000 new links/day per account. Per-minute limits are not published.
- Current task handling: `RATE_LIMITED` retryable with `details.retryAfter`; `PROVIDER_API_ERROR` retryable within 4 attempts.
- **Missing:** adapter mapping and a policy for the daily limit. Recommended: detect the documented daily-limit message and raise a distinct non-retryable code (or `RATE_LIMITED` with the seconds until next UTC day, clamped to the 24 h task limit), rather than consuming the 4 retries within minutes. Adding a proactive per-provider limiter via `kv.incr` is a possible future enhancement, not required for low-volume admin posting.

### 4.5 Error handling and logging
- Typed `AppError` + `redact()` + provider logs with codes only already exist.
- **Missing:** adapter-level mapping and the rule that the token-bearing request URL never enters `err.message`, logs, `lastError`, or admin notifications.

### 4.6 Duplicate prevention
- Application-level: unique source message key, unique idempotency key, atomic task-record claim, pre/post `getActiveShortLink` checks, no auto-retry for stale running generation.
- Provider-level (documented): same long URL returns the same short link — strong protection against duplicate creation on retry after ambiguous network failure.
- Residual risk: `short_links` has no unique index guaranteeing one active link per content; two truly concurrent task records for the same content are only prevented by application logic. The existing recovery/intake flow keeps one active task per content; add a concurrency test if adapter work starts.

### 4.7 Adapter contract mapping

```js
// ShrinkMe adapter once implemented (design only — NOT written)
{
  id: 'shrinkme',
  verificationStatus: 'verified',   // only after docs + live test + security review
  verified: true,
  supportsReporting: false,
  allowAutomaticSelection: false,   // keep false until explicitly approved
  async validateConfiguration() {}, // live call; no token-info endpoint exists
  async createShortLink({ originalUrl, requestId }) {
    // returns { success: true, shortUrl, providerLinkId: null }
    // or throws AppError('RATE_LIMITED', ..., { retryAfter }) / typed config errors
  },
  async getReport() { /* PROVIDER_API_ERROR — unsupported */ }
}
```

---

## 5. Compatibility matrix

| Dimension | Result | Reason |
|---|---|---|
| Official public API documentation retrieved | **PASS** | Full docs at `https://shrinkme.io/developers`. |
| Endpoint/method/parameters verified | **PASS** | GET `https://shrinkme.io/api`; `api`, `url`, `alias`, `format`. |
| Response/error shapes verified | **PASS** | Documented + confirmed with dummy token (HTTP 200, JSON error envelope). |
| Success response with real token | **PARTIAL** | Documented; live confirmation pending (§7). |
| Current LinkFlow adapter implementation | **BLOCKED** | Stub only. |
| URL encoding design | **PARTIAL** | Requirements are clear and documented; not implemented until coding is approved. |
| Timeout handling | **BLOCKED** | No documented SDK timeout primitive; platform-timeout confirmation pending. |
| Rate-limit handling | **PARTIAL** | Daily limit documented; adapter mapping missing; task retry framework exists. |
| Error handling / redaction | **PARTIAL** | Framework exists; adapter mapping missing. |
| Duplicate prevention | **PASS (design)** | Provider-level same-URL dedupe documented + application-level protections; test pending after implementation. |
| Secure credentials | **BLOCKED** | No platform secret store documented; see `PROVIDER_SECURITY_AUDIT.md` §4. |
| Live API test | **BLOCKED** | Pending owner-run test (§7). |
| Terms/traffic review | **PASS (conditional)** | Reviewed 2026-12-19; obligations in `PROVIDER_SECURITY_AUDIT.md` §5. |
| **Overall ShrinkMe integration readiness** | **BLOCKED** | Adapter + credentials + live verification outstanding. |

---

## 6. Note on `testProvider` / `validateConfiguration`

ShrinkMe offers no token-check endpoint and no list/edit API; the only documented operation is shortening. A connection test must therefore create a link for a fixed harmless test URL (e.g. `https://example.com/`; if ShrinkMe blocks that domain with “This domain is not allowed on our system.”, use an owner-controlled allowed page). Because the same URL always returns the same short link, repeating the connection test is idempotent and does not accumulate new links.

---

## 7. Safe API test procedure — ShrinkMe (owner-run, do not run in chat/logs)

**Preconditions:** explicit owner approval; token available only on the owner's own device; never paste the token into chat, a repository file, a report, shell history, or a screenshot.

1. In a local terminal, read the token without echoing:
   ```bash
   read -rs -p "ShrinkMe token: " SHRINKME_API_TOKEN; echo
   export SHRINKME_API_TOKEN
   ```
2. Create one short link for a harmless URL containing reserved characters:
   ```bash
   curl -sS -o /tmp/shrinkme_test.json -w "HTTP %{http_code}\n" \
     --get "https://shrinkme.io/api" \
     --data-urlencode "api=${SHRINKME_API_TOKEN}" \
     --data-urlencode "url=https://example.com/?a=1&b=2#frag"
   python3 -c 'import json; d=json.load(open("/tmp/shrinkme_test.json")); print({"status": d.get("status"), "keys": sorted(d.keys()), "host": __import__("urllib.parse", fromlist=["urlparse"]).urlparse(d.get("shortenedUrl","")).netloc})'
   ```
   - Expected: HTTP 200, `status = success`, `shortenedUrl` host = `shrinki.cc`, `&`/`=`/`#` preserved in the destination (open the short link once manually or inspect the provider dashboard).
   - Do not print the raw response if you do not want the short link recorded.
3. Duplicate check: repeat step 2 with the exact same `url`; confirm the **same** `shortenedUrl` is returned.
4. Encoding check: create a link for a URL containing `+` in the query; confirm the destination is preserved (the docs specifically warn about `&`, `+`, `#`).
5. Error check: call with `api=invalid_test_token` and confirm HTTP 200 + `status:"error"` (already observed in this audit).
6. Record only: status, short-link host, duplicate result, whether reserved characters survived, HTTP codes. **No token, no full request URL.**
7. Clean up: delete test links in Member area › Links if desired; `unset SHRINKME_API_TOKEN`; remove `/tmp/shrinkme_test.json`. If the token was ever displayed, pasted, or written to a file, treat it as exposed and contact ShrinkMe Support (the docs state a leaked token can be replaced by Support) before any integration use.

**Pass criteria:** `status:"success"`, `shortenedUrl` on `shrinki.cc`, reserved characters preserved, same URL returns same short link, token never leaked.
