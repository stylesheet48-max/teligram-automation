# LinkFlow Bot — Acceptance Test Plan

**Version:** 1.0

## 1. Telegram Intake

- [ ] Ignore messages outside configured source group.
- [ ] Reject sender who is not an active admin.
- [ ] Accept valid labeled title/description/URL.
- [ ] Accept supported photo with caption.
- [ ] Accept supported video with caption.
- [ ] Accept message without media.
- [ ] Reject missing title.
- [ ] Reject missing description.
- [ ] Reject missing or malformed URL.
- [ ] Reject unsupported URL scheme.
- [ ] Prevent duplicate source chat/message submissions.
- [ ] Persist Telegram `file_id` without unnecessary download.

## 2. URL Validation

- [ ] Accept valid HTTPS URL.
- [ ] Reject `javascript:`, `data:`, `file:`, and other unsafe schemes.
- [ ] Reject localhost/private network destinations if server-side fetch is used.
- [ ] Handle invalid Unicode/hostnames safely.
- [ ] Validate redirect targets where applicable.
- [ ] Never fetch arbitrary URL unless required.

## 3. Provider

- [ ] Provider defaults to disabled.
- [ ] Pending/unapproved provider cannot generate links.
- [ ] Missing secure credentials blocks provider use.
- [ ] Invalid API response is rejected.
- [ ] Provider timeout is logged with secrets redacted.
- [ ] Provider rate limit is respected.
- [ ] Only provider-reported earnings are displayed.
- [ ] Provider terms and traffic permission are documented before activation.

## 4. Publishing

- [ ] Publish text-only content.
- [ ] Publish photo with caption.
- [ ] Publish video with caption.
- [ ] Save destination chat ID and message ID after confirmed success.
- [ ] Prevent second publication for already-published content.
- [ ] Respect destination group permission errors.
- [ ] Handle Telegram `retry_after`.
- [ ] Mark ambiguous timeout as `unknown_needs_reconciliation`.
- [ ] Do not blindly retry ambiguous sends.

## 5. Tasks and Recovery

- [ ] Persist task state.
- [ ] Handle queue enqueue failure.
- [ ] Retry only confirmed retryable failures.
- [ ] Respect proposed bounded retry schedule subject to platform constraints.
- [ ] Recover stale queued tasks.
- [ ] Do not replay uncertain publishing tasks automatically.
- [ ] Prevent concurrent duplicate processing where platform APIs permit.

## 6. Authentication and Authorization

- [ ] Reject missing Mini App context.
- [ ] Reject non-admin.
- [ ] Reject disabled admin.
- [ ] Reject admin attempting owner-only action.
- [ ] Allow owner-only group/provider/admin management.
- [ ] Ignore user IDs supplied only in client payload.
- [ ] Ensure all endpoints enforce authorization.
- [ ] Verify public endpoints never auto-create an owner when `admins` is empty.
- [ ] Verify `initializeOwner` returns `SETUP_DISABLED` when no initial owner ID is configured.
- [ ] Verify `initializeOwner` rejects a verified user who is not the configured initial owner (`ADMIN_ONLY`).
- [ ] Verify `initializeOwner` creates the owner only for the configured verified user while `admins` is empty and cannot be replayed (`SETUP_COMPLETED`).

## 7. Dashboard

- [ ] All 13 required sections are present and reachable: Overview, Telegram Groups, Content Manager, Content Details, Link Manager, Publishing Manager, Provider Management, Earnings & Analytics, Activity Logs, Error Logs, Security, Settings, Admin Management.
- [ ] Overview totals match database.
- [ ] Content list pagination works.
- [ ] Filters work.
- [ ] Details page displays status timeline.
- [ ] Copy link works.
- [ ] Retry action requires appropriate state and confirmation.
- [ ] Provider pending/disabled state is clear.
- [ ] Unavailable analytics show “Not available”.
- [ ] Mobile layout works at 360px.
- [ ] Desktop sidebar works.
- [ ] Light and dark themes work.
- [ ] Loading, empty, error, and success states work.

## 8. Security

- [ ] No secrets in repository.
- [ ] No secrets in frontend bundle.
- [ ] No secrets in logs.
- [ ] Parameterized DB queries used.
- [ ] URL validation and SSRF protections reviewed.
- [ ] Provider response schema validated.
- [ ] Admin activity logged.
- [ ] Critical actions confirmed.
- [ ] Dependency and build audit completed.

## 9. Release Gate

A release is accepted only when:
- All applicable tests pass.
- Platform integration is verified on the actual target scaffold.
- Provider integration is approved or remains disabled.
- Security review has no unresolved critical/high findings.
- Migration is reviewed and approved.
- Deployment is separately approved and verified.
