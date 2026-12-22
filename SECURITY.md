# LinkFlow Bot — Security Threat Model

**Version:** 1.0

## 1. Assets

- Telegram bot identity and token.
- Telegram Serverless project access.
- Owner and admin identities.
- Source/destination group IDs and permissions.
- Provider API credentials.
- Content and original URLs.
- Generated short links.
- Publication records.
- Provider-reported earnings.
- Operational logs.

## 2. Trust Boundaries

1. Telegram update to serverless handler.
2. Mini App client to serverless endpoint.
3. Backend to third-party shortener API.
4. Backend to Telegram Bot API.
5. Background task queue to database.
6. Developer workstation/OpenCode to GitHub and deployment platform.

Treat all client input, submitted URLs, provider responses, and external API errors as untrusted.

## 3. Threats and Mitigations

### Unauthorized Mini App access
- Use platform-verified init data/context.
- Check active admin allowlist on every endpoint.
- Check owner role for sensitive operations.
- Do not trust a user ID sent in the request payload.

### Unauthorized first-owner claim (bootstrap)
- Never auto-create an owner from a public endpoint; ordinary endpoints return `ADMIN_ONLY` when no administrator exists.
- First-owner setup is fail-closed by default: the intended owner's numeric Telegram user ID must be configured server-side in `tgcloud/lib/owner-config.js` before deployment.
- Only the `initializeOwner` endpoint can create the owner, and only when (a) `ctx.initData.user.id` matches the configured ID, (b) `admins` is completely empty, and (c) the unique `settings` claim key `bootstrap:owner` is won atomically.
- Replays or attempts after any admin exists return `SETUP_COMPLETED`; wrong verified users return `ADMIN_ONLY`; unconfigured/invalid IDs return `SETUP_DISABLED`.
- The stored claim contains only the winning Telegram ID (not a secret); the event is logged as `owner.bootstrap`.

### Unauthorized group submissions
- Check exact source chat ID.
- Check sender Telegram ID is active admin.
- Reject messages from other groups.
- Use least-privilege bot permissions.

### Credential leakage
- Never commit tokens or API keys.
- Never include secrets in frontend build.
- Never write secrets into ordinary DB columns or settings.
- Provider API tokens are stored only in the server-side persistent `kv` store under per-provider keys (`provider:<adapter>:api_token`), written only by the owner-only `saveProviderCredential` endpoint, read only inside server-side adapters, never returned to any client, and deleted when validation fails or the owner removes the credential. `provider_credentials.secret_reference` stores only the opaque pointer (`kv:provider:<adapter>:api_token`), never the token.
- `kv` is an owner-approved interim credential mechanism, not a dedicated vault/KMS: the SDK documents no at-rest encryption or access audit, and no platform-native secret/env injection API exists. Prefer platform-native secret injection if it becomes available.
- Live credential validation must succeed before `provider_credentials.credential_status` becomes `verified`. Providers stay disabled until approved, backed by a verified credential, and explicitly enabled by the owner.
- Provider requests use fixed HTTPS provider endpoints only; request URLs contain the token as a query parameter, so they are never logged, stored, returned, or included in error messages. Adapter errors use fixed redacted messages via typed `AppError` codes; `redact()` remains defense in depth.
- Redact logs.
- Verify a platform-supported secure secret mechanism before enabling providers.

### SSRF and unsafe URLs
- Allow only expected schemes.
- Reject localhost, private, link-local, multicast, and reserved IP destinations where server-side fetching occurs.
- Revalidate redirects and DNS resolution where applicable.
- Prefer not to fetch arbitrary user URLs unless required.
- Never follow provider-returned URLs blindly.

### SQL injection
- Use parameterized query APIs.
- Do not build SQL from untrusted strings.
- Allowlist sorting and filter fields.

### Duplicate processing
- Unique source chat/message key.
- Idempotency key.
- Persisted state transitions.
- Atomic or conditional updates where supported.

### Duplicate Telegram publication
- Persist `publishing` before sending.
- Save Telegram message ID after confirmed success.
- If send outcome is ambiguous, mark `unknown_needs_reconciliation`.
- Do not blindly retry an ambiguous send.

### Provider abuse / invalid traffic
- Follow provider terms and traffic rules.
- No artificial clicks, click exchange, incentivized clicks, automated visits, or spam.
- Do not imply earnings are guaranteed.
- Use only provider-reported metrics.

### Admin misuse
- Role-based access.
- Owner-only credential and admin management.
- Audit log for critical changes.
- Confirmation for disable/delete/retry operations.

## 4. Logging Policy

Allowed:
- Module name.
- Error code.
- Content ID.
- Provider ID.
- Timestamp.
- Redacted diagnostic message.

Forbidden:
- Bot token.
- Provider API key.
- Authorization headers.
- Full secret-bearing URLs (including provider request URLs with `api=<token>`).
- Provider API tokens or `kv` credential values.
- Sensitive personal data not needed for operations.

## 5. Security Release Gates

Do not release until:
- Unauthorized endpoint tests pass.
- Owner/admin role tests pass.
- Secrets scan passes.
- URL validation tests pass.
- Provider terms and credential handling are verified.
- Duplicate/ambiguous publication tests pass.
- Logs are redacted.
- Dependency and build audit is complete.
