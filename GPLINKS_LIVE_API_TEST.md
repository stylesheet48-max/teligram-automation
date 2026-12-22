# LinkFlow Bot — GPLinks Safe Live API Test

**Date:** 2026-12-19
**Provider:** GPLinks
**Endpoint under test:** `GET https://api.gplinks.com/api` (HTTPS), params `api`, `url`
**Test URL:** `https://example.com/?a=1&b=2#frag`
**Result:** **BLOCKED** — not executed. No request was sent.

| Output field | Value |
|---|---|
| Provider name | GPLinks |
| HTTP status | — (not executed) |
| API success/error status | — (not executed) |
| Short-link hostname | — (not executed) |
| Link created | **BLOCKED / NOT RUN** |
| Error category | `credentials_exposed_and_no_secure_input_channel` |

---

## 1. Why the test was not executed

1. **Token exposure:** API credentials were submitted in the chat message. Project security rules require that previously exposed tokens are never tested or reused. The credentials were not read, echoed, logged, saved, or passed to any command. They must be considered compromised and regenerated in the GPLinks dashboard before any valid test.
2. **No secure hidden input channel:** the test procedure requires a hidden/no-echo interactive prompt (`read -rs`-style) per provider. The agent's shell tool is non-interactive (no TTY), so it cannot provide hidden input to the user. The procedure explicitly says to stop and explain if secure hidden input is unavailable. No visible-token prompt was requested.

No production configuration, provider rows, database rows, or source files were modified. No raw API response exists.

---

## 2. What was already verified without credentials (prior audit, 2026-12-19)

Credential-free probes with dummy/invalid values only:

| Request | HTTP | Body shape |
|---|---|---|
| `GET https://gplinks.com/api` (no params) | 200 | `{"status":"error","message":"Invalid API call","shortenedUrl":""}` |
| `GET https://api.gplinks.com/api` (no params) | 200 | `{"status":"error","message":"Invalid API call","shortenedUrl":""}` |
| `GET https://gplinks.com/api?api=<dummy>&url=<encoded example.com>` | 200 | `{"status":"error","message":"Invalid API token","shortenedUrl":""}` |
| `GET ...&format=text` | 200 | empty body |

These confirm the endpoint exists, accepts the `api` and `url` query parameters, returns JSON errors with HTTP 200, and the `status`/`message`/`shortenedUrl` envelope. They do **not** verify token validity, success response shape, short-link domain, duplicate behaviour, or rate limits.

---

## 3. Test pass criteria (to be applied when re-run securely)

| Check | Requirement |
|---|---|
| Transport | HTTPS only, fixed host `api.gplinks.com` |
| Encoding | Both `api` and `url` URL-encoded (`&`, `=`, `#`, `+` preserved in destination) |
| Timeout | Reasonable bound (e.g. 15 s) at the local client |
| Response size | Bounded (e.g. ≤ 8 KB) |
| Parsing | JSON parsed in try/catch; non-JSON (e.g. HTML/Cloudflare page) = FAIL |
| HTTP status | 200 expected; 429 = rate-limited; non-2xx = FAIL |
| API status | `status === "success"` |
| `shortenedUrl` | Valid HTTPS URL with non-empty hostname; must not equal the original URL; hostname recorded (full URL not displayed or opened) |
| Link safety | Generated link is never opened, clicked, or fetched |

---

## 4. Owner-run safe test procedure (local terminal, hidden input)

Run only after regenerating a fresh token in the GPLinks dashboard. Do not run in chat; do not paste the token anywhere.

```bash
read -rs -p "GPLinks token: " TOKEN; echo
curl -sS --max-time 15 --max-filesize 8192 -w '\n__HTTP__%{http_code}' \
  --get "https://api.gplinks.com/api" \
  --data-urlencode "api=${TOKEN}" \
  --data-urlencode "url=https://example.com/?a=1&b=2#frag" \
| python3 -c '
import sys, json, urllib.parse
raw = sys.stdin.read()
body, _, code = raw.rpartition("\n__HTTP__")
orig = "https://example.com/?a=1&b=2#frag"
def out(status, host="", err=""):
    print({"provider": "GPLinks", "http_status": code.strip(), "api_status": status,
           "short_link_hostname": host, "link_created": "PASS" if status == "success" else "FAIL",
           "error_category": err})
try:
    d = json.loads(body)
except Exception:
    out("error", err="non_json_or_empty_response"); sys.exit()
if d.get("status") == "success":
    raw_url = d.get("shortenedUrl") or ""
    u = urllib.parse.urlparse(raw_url)
    host = (u.hostname or "").lower()
    ok = u.scheme == "https" and bool(host) and raw_url != orig
    out("success" if ok else "error", host, "" if ok else "response_validation_failed")
else:
    msg = str(d.get("message") or "").lower()
    cat = "invalid_token" if "token" in msg else ("invalid_call" if "invalid api call" in msg else "api_error")
    out("error", err=cat)
'
unset TOKEN
```

This prints only provider, HTTP status, API status, short-link hostname, PASS/FAIL and a generic error category. It does not save the raw response or print the request URL/token. Note: `curl --data-urlencode "api=${TOKEN}"` can briefly expose the token in the local process list; run on a trusted device and regenerate the token if in doubt.

**Result recording after a secure run:** update the table at the top with provider, HTTP status, API status (`success`/`error` category), short-link hostname, PASS/FAIL. Never record the token, full short URL, or raw response.

---

## 5. Compatibility findings (from existing source, unchanged)

- **Updated after implementation (2026-12-19):** The `gplinks` adapter is implemented in `tgcloud/lib/providers/gplinks.js` (registered in `registry.js`) and fails closed with `PROVIDER_CREDENTIALS_UNAVAILABLE` when no credential is stored in `kv`. It implements fixed endpoint `https://api.gplinks.com/api`, URL-encoded `api`/`url`, bounded JSON parsing, HTTP-200 error-envelope mapping, normalized success, and short-link host pinning to `gplinks.com`/`.co`/`.pro`/`.in` (unexpected hosts rejected; live hostname still to confirm). Mocked adapter tests pass; the live credentialed test remains **BLOCKED**.
- `validateProviderLinkResult()` in `tgcloud/lib/providers/response.js` enforces HTTPS/public short URL and rejects malformed responses; adapter-level host pinning is now implemented.
- Credential storage: the owner approved interim persistent-`kv` storage implemented through the owner-only `saveProviderCredential` endpoint (`tgcloud/lib/providers/credentials.js`); tokens are never placed in source, `.env`, database, reports, or logs. `kv` is not a dedicated vault (no documented at-rest encryption/access audit). Platform-native secret injection remains preferred if available.

---

## 6. Status

**GPLinks live API test: BLOCKED** — credentials were exposed in chat and secure hidden input is unavailable in this environment. Re-run the procedure in §4 locally with a freshly regenerated token, then record only the non-sensitive result fields.
