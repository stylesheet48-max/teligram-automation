# LinkFlow Bot — API Contract

**Version:** 1.0  
**Audience:** Mini App frontend and backend implementers

## 1. General Rules

- Use the official Telegram Serverless Mini App endpoint mechanism.
- Confirm endpoint naming and invocation syntax from the generated SDK documentation.
- All endpoint calls must receive platform-verified context.
- Every endpoint authorizes an active admin; owner-only endpoints check owner role.
- Use consistent response and error structures.
- Apply pagination and bounded limits.
- Never return credentials or secret references that reveal sensitive infrastructure.

## 2. Response Format

Success:

```json
{
  "success": true,
  "data": {}
}
```

Error (normalized by the client from platform errors):

```json
{
  "success": false,
  "error": {
    "code": "INVALID_INPUT",
    "message": "A valid URL is required."
  }
}
```

## 3. Endpoint Contract

| Endpoint | Access | Purpose |
|---|---|---|
| `getDashboard` | Admin | Summary counts and recent activity |
| `getGroups` | Admin | Source/destination group configuration |
| `saveGroup` | Owner | Create/update source or destination group |
| `getContent` | Admin | Paginated content list |
| `getContentDetails` | Admin | Content, media, links, publication details |
| `getLinks` | Admin | Paginated short-link list |
| `getPublications` | Admin | Publication history and status |
| `retryContent` | Admin | Queue a safe retry after status checks |
| `getProviders` | Admin | Provider name, enabled and approval status |
| `saveProvider` | Owner | Configure provider metadata (not secret values) |
| `saveProviderCredential` | Owner | Store/remove a provider API token in server-side `kv` after live validation |
| `testProvider` | Owner | Test provider after secure credentials exist |
| `setProviderStatus` | Owner | Enable/disable approved provider |
| `getAnalytics` | Admin | Verified activity aggregates |
| `getEarnings` | Admin | Provider-reported earnings only |
| `getLogs` | Admin | Paginated redacted logs |
| `getSettings` | Admin | Non-secret settings |
| `saveSettings` | Owner | Update validated settings |
| `manageAdmins` | Owner | Add/disable/enable admins |
| `initializeOwner` | Configured initial owner only | One-time fail-closed first-owner initialization while `admins` is empty |

The final module filenames and invocation names must match the actual platform scaffold.

### First-owner initialization contract

`initializeOwner` takes no input and is the only endpoint that can create the first owner. It never trusts request-body identity and never runs on ordinary read/write endpoints. It requires:

1. A platform-verified `ctx.initData.user`.
2. A matching server-configured `ownerInitConfig.initialOwnerTelegramId` in `tgcloud/lib/owner-config.js`.
3. An empty `admins` table at the time of the call.

The claim is atomic; replay or any existing admin returns `SETUP_COMPLETED`, a mismatched verified user returns `ADMIN_ONLY`, and an empty/invalid configuration returns `SETUP_DISABLED`. On success, the created owner's Telegram ID is stored in the `settings` key `bootstrap:owner` (non-secret) and an `owner.bootstrap` activity log entry is written.

## 4. Input Shapes

### getContent
```json
{ "limit": 25, "offset": 0, "status": "published" }
```

### saveGroup
```json
{
  "telegramGroupId": "-1001234567890",
  "groupType": "source",
  "groupName": "Admin Group"
}
```

### retryContent
```json
{ "contentId": "123", "confirmReconciliation": false }
```

### saveProvider
```json
{
  "providerName": "custom-provider",
  "adapterName": "custom",
  "enabled": false
}
```

Credentials must never be submitted to `saveProvider`. Use the owner-only `saveProviderCredential` endpoint instead.

### saveProviderCredential
```json
{ "providerId": 1, "apiToken": "<provider API token>" }
```
or, to remove the stored credential:
```json
{ "providerId": 1, "action": "remove" }
```

Rules:
- Owner-only. The request body is accepted only from a platform-verified owner; caller-supplied user IDs are never trusted.
- Only registered, implemented adapters that support credential storage (`gplinks`, `shrinkme`) are accepted; other adapters fail closed with `PROVIDER_NOT_APPROVED`.
- `apiToken` must be 8–512 visible ASCII characters with no internal whitespace. It is written only to the persistent server-side `kv` store under the per-provider key `provider:<adapter>:api_token`.
- The token is never returned by any endpoint, never written to database columns/settings/logs/activity logs/error logs, and never included in frontend bundles.
- Before storing succeeds, the adapter performs a live validation call to its fixed HTTPS endpoint with the fixed harmless test URL `https://example.com/`. Neither provider exposes a token-info endpoint, so validation creates (or reuses, for ShrinkMe) a real short link; the result is **not** stored in `short_links`.
- On validation success: `provider_credentials.credential_status = 'verified'` and `secret_reference = 'kv:provider:<adapter>:api_token'` (an opaque pointer only). The provider remains disabled until it is approved, has a verified credential, and the owner explicitly enables it via `setProviderStatus`.
- On validation failure: the `kv` entry is deleted, `credential_status = 'rejected'`, `secret_reference = null`, and the provider is disabled. Failures return fixed redacted error codes (`PROVIDER_CREDENTIALS_UNAVAILABLE`, `RATE_LIMITED`, `PROVIDER_API_ERROR`) without request URLs, raw provider bodies, or tokens.
- On `action: "remove"`: the `kv` entry is deleted, `credential_status = 'missing'`, `secret_reference = null`, and the provider is disabled.
- `kv` is an owner-approved interim credential store, not a dedicated vault/KMS: the SDK documents no at-rest encryption or access audit, and no platform-native secret/env injection API exists. Prefer platform-native secret injection if it becomes available.

## 5. Error Codes

- `AUTH_REQUIRED`
- `ADMIN_ONLY`
- `OWNER_ONLY`
- `SETUP_DISABLED`
- `SETUP_COMPLETED`
- `INVALID_INPUT`
- `INVALID_URL`
- `DUPLICATE_CONTENT`
- `CONTENT_NOT_FOUND`
- `ALREADY_PUBLISHED`
- `PUBLICATION_RECONCILIATION_REQUIRED`
- `PROVIDER_DISABLED`
- `PROVIDER_NOT_APPROVED`
- `PROVIDER_CREDENTIALS_UNAVAILABLE`
- `PROVIDER_API_ERROR`
- `TELEGRAM_API_ERROR`
- `TASK_QUEUE_ERROR`
- `RATE_LIMITED`
- `INTERNAL_ERROR`

## 6. Pagination and Filtering

- Default page size: 25.
- Maximum page size: 100.
- Stable ordering by creation timestamp and ID.
- Filters must be allowlisted; do not interpolate user-provided SQL identifiers.
- Large datasets must not be loaded into the dashboard in one request.

## 7. Authentication

The backend must rely on platform-verified Telegram Mini App context. Do not trust a Telegram ID supplied in the request body or `initDataUnsafe` on the client. There is no public first-caller bootstrap: only `initializeOwner` can create the first owner, and only for the server-configured Telegram ID while no administrator exists.
