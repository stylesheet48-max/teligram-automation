# LinkFlow Bot — Product Requirements Document

**Version:** 1.0  
**Status:** Development handoff draft  
**Product:** Admin-only Telegram link processing and publishing platform  
**License target:** MIT

## 1. Product Summary

LinkFlow Bot receives approved content submissions in one Telegram Admin Group, validates the submitted content, requests a monetized short link from an approved provider, and publishes the resulting post to a configured Telegram User Group. Administrators manage the workflow through a Telegram Mini App.

The system is intended for legitimate content distribution. It must not generate artificial clicks, incentivize clicks, disguise destinations deceptively, spam users, or violate a provider's traffic policies.

## 2. Goals

- Receive a single Telegram message containing a title, description, original URL, and optional media.
- Validate and persist submissions.
- Generate short links only through providers whose API, terms, traffic model, and credential handling have been verified.
- Publish approved content to the configured destination group.
- Provide an admin-only Mini App for configuration, monitoring, retry, and reporting.
- Prevent duplicate processing and reduce duplicate publication risk.
- Display only provider-reported traffic and earnings.

## 3. Non-Goals

- No public user accounts or public dashboard.
- No artificial, incentivized, automated, or manipulated clicks.
- No guarantee of provider approval, rates, earnings, or payouts.
- No arbitrary VPS hosting, shell access, or persistent daemon requirement.
- No production provider activation until written permission and API compatibility are verified.
- No GitHub push or production deployment without separate approval.

## 4. Users and Roles

### Owner
- Initial administrator, created only via fail-closed first-owner initialization by the server-configured Telegram account while the admin table is empty; never auto-created by public endpoints.
- Configures source and destination groups.
- Adds/disables admins.
- Manages provider configuration and security-sensitive settings.
- Reviews logs and operational status.

### Admin
- Views dashboard and content.
- Reviews links and publication history.
- Requests safe retries where permitted.
- Cannot manage owner accounts or view secret values.

All administrative actions must be authorized server-side. Hiding a button in the UI is not authorization.

## 5. Core Workflow

1. A message arrives in the configured Admin Group.
2. Verify the source group and sender's active admin status.
3. Parse title, description, original URL, and optional Telegram media.
4. Validate required fields, URL scheme, URL host, and supported content type.
5. Deduplicate using source chat ID + source message ID.
6. Persist content and Telegram `file_id` metadata.
7. Queue processing.
8. Select an enabled and approved provider according to configured policy.
9. Request a short link using a verified provider adapter.
10. Persist provider response and short URL.
11. Queue publication to the configured User Group.
12. Publish media with caption, or text with link preview if no media exists.
13. Persist Telegram destination message ID and final status.
14. Display the outcome in the Mini App and notify admins on terminal failures.

## 6. Input Format

One Telegram message must contain:

- **Title:** required.
- **Description:** required.
- **Original URL:** required; only supported safe schemes (normally HTTPS; HTTP only if explicitly allowed).
- **Media:** optional photo or video.

The parser should support explicit labels, for example:

```text
Title: Example video
Description: Short explanation of the content.
URL: https://example.com/watch/123
```

Caption-based media messages must also be supported. If parsing is ambiguous or required fields are missing, reject with a clear admin-facing explanation rather than guessing.

## 7. Content and Publication States

Content states:
- `received`
- `validating`
- `validated`
- `provider_pending`
- `shortening`
- `ready`
- `publishing`
- `published`
- `retry_wait`
- `failed`
- `rejected`

Publication states:
- `pending`
- `publishing`
- `published`
- `retry_wait`
- `failed`
- `unknown_needs_reconciliation`

Provider states:
- `pending`
- `approved`
- `rejected`
- `suspended`

Never treat an uncertain Telegram send outcome as a normal retryable failure. Mark it for reconciliation to avoid duplicate posts.

## 8. Provider Requirements

The architecture must support multiple adapters, but providers are disabled by default.

Initial candidates:
- GPLinks
- ShrinkMe
- Future custom provider adapters

Before enabling any provider, verify:
- Official API documentation and endpoint.
- Authentication and credential requirements.
- Terms of service and permitted traffic sources.
- Explicit permission for the intended Telegram group distribution model where needed.
- Rate limits and link-generation limits.
- Reporting/earnings API availability.
- Secure credential injection supported by the target runtime.

Provider selection modes:
- Manual selection.
- Single configured provider.
- Automatic selection among enabled and approved providers, only where provider policies permit.

Do not implement automatic provider failover if it would create duplicate links, violate provider policy, or cause untracked link churn.

## 9. Admin Mini App Requirements

Required dashboard sections (13):
1. Overview.
2. Telegram Groups.
3. Content Manager.
4. Content Details.
5. Link Manager.
6. Publishing Manager.
7. Provider Management.
8. Earnings & Analytics.
9. Activity Logs.
10. Error Logs.
11. Security.
12. Settings.
13. Admin Management (owner only).

Dashboard requirements:
- Mobile-first responsive layout.
- Premium Light Glass as default.
- Optional Dark Glass theme.
- Mobile bottom navigation.
- Desktop sidebar.
- Loading, empty, error, success, and disabled states.
- Pagination and filters for large lists.
- Confirmation for destructive or sensitive operations.

## 10. Security Requirements

- Use the platform-verified Telegram Mini App identity/context.
- Enforce admin allowlisting on every endpoint.
- Enforce Owner-only actions server-side.
- No public first-caller owner bootstrap: the initial owner Telegram ID is configured server-side and first-owner initialization works only for that verified account while no administrator exists.
- Keep bot and provider credentials out of source, database plaintext, frontend bundles, and logs.
- Validate and normalize URLs.
- Defend against SSRF and unsafe redirects when making server-side requests.
- Use parameterized database queries.
- Redact secrets from errors.
- Log administrative actions.
- Apply least privilege to bot group permissions.
- Do not trust `initDataUnsafe` as proof of identity.

## 11. Reliability Requirements

- Unique idempotency key based on source chat ID and message ID.
- Persist task and publication state.
- Bounded retry policy: proposed delays of 30 seconds, 2 minutes, and 10 minutes, subject to platform limits and Telegram `retry_after`.
- Do not assume background tasks automatically retry.
- Recover stale queued work safely.
- Never blindly retry ambiguous send outcomes.
- Avoid unbounded loops and uncontrolled provider requests.

## 12. Analytics

Show only verified data:
- Total submissions.
- Generated links.
- Published posts.
- Failed/pending posts.
- Provider-reported clicks/valid visits, if the provider exposes them.
- Provider-reported earnings and currency.
- Last successful provider sync.

If a provider does not expose a metric, display “Not available” rather than estimating or fabricating it.

## 13. Acceptance Summary

The product is releasable only when:
- Source-group authorization works.
- Content parsing and validation work.
- Duplicate submissions are prevented.
- Provider adapter is approved and securely configured, or the feature remains explicitly disabled.
- Publishing works with text, photo, and video.
- Ambiguous send outcomes are handled safely.
- Admin authorization is enforced server-side.
- Dashboard screens work on mobile and desktop.
- Automated tests and security review pass.
- Deployment and migration have been explicitly approved and verified.
