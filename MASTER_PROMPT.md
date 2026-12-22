# LinkFlow Bot — OpenCode Master Implementation Prompt

You are the implementation agent for LinkFlow Bot. Read all project documentation before coding.

## Required reading
- `PRD.md`
- `ARCHITECTURE.md`
- `DATABASE.md`
- `API.md`
- `SECURITY.md`
- `UI_UX.md`
- `DEPLOYMENT.md`
- `AGENTS.md`
- `ACCEPTANCE_TESTS.md`

## Phase 1 — Scaffold and SDK verification
1. Inspect the current repository.
2. Inspect the official Telegram Serverless scaffold and generated SDK documentation.
3. Verify exact runtime APIs, module import paths, handler signatures, endpoint context, task enqueue semantics, schema DSL, static hosting config, and migration commands.
4. Do not assume API names based on examples from another SDK version.
5. Produce a compatibility report and resolve discrepancies before implementation.

## Phase 2 — Foundation
1. Align the repository with the official scaffold.
2. Implement schema and migrations.
3. Implement shared validation, authorization, logging, and domain services.
4. Add tests.
5. Implement Telegram source-group intake with strict group and admin checks.
6. Keep first-owner initialization fail-closed: no public auto-bootstrap; require a server-configured initial owner Telegram ID and an empty admin table, with atomic one-time claim.

## Phase 3 — Processing
1. Parse a single message containing title, description, URL, optional photo/video.
2. Validate fields and URL.
3. Persist content/media.
4. Deduplicate by source chat/message ID.
5. Queue content processing.
6. Keep provider generation blocked until a provider is approved and secure credentials are available.

## Phase 4 — Provider adapters
1. Define a provider-neutral interface.
2. Verify official provider docs and terms.
3. Verify that Telegram distribution model is permitted.
4. Verify secure credential injection.
5. Implement adapter only after verification.
6. Keep unverified adapters disabled and fail closed.
7. Never fabricate earnings or traffic.

## Phase 5 — Publishing
1. Implement Telegram text/photo/video publishing using verified Bot API methods.
2. Save publication state before sending.
3. Save returned message ID after confirmed success.
4. Mark uncertain send outcomes for manual reconciliation.
5. Implement bounded retries only for confirmed retryable failures.
6. Respect Telegram rate limits.

## Phase 6 — Mini App
1. Implement the responsive Premium Light Glass dashboard.
2. Add optional Dark Glass.
3. Implement all documented screens and controls, including all 13 required sections (Overview, Telegram Groups, Content Manager, Content Details, Link Manager, Publishing Manager, Provider Management, Earnings & Analytics, Activity Logs, Error Logs, Security, Settings, Admin Management).
4. Call only verified platform endpoints.
5. Ensure all backend endpoints authorize the user.

## Phase 7 — QA and security
1. Run acceptance tests.
2. Run build and lint checks where configured.
3. Audit secrets, URLs, roles, database queries, task retries, and duplicate publication.
4. Report blockers and exact test results.

## Approval limits
The user has approved coding. Do not create/push a GitHub repository, publish a release, change BotFather settings, run production migrations, modify webhooks, or deploy without separate explicit approval.

## Deliverables
- Working source code.
- Automated tests.
- Updated docs.
- Local build/test report.
- `FINAL_AUDIT_REPORT.md`, `FIXES_CHANGELOG.md`, `TEST_REPORT.md`, `DEPLOYMENT_READINESS.md`.
- List of integrations requiring credentials or provider approval.
- Clean source ZIP without `node_modules` or temporary files.
- No claim of live deployment unless actually verified.
