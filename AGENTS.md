# LinkFlow Bot — OpenCode Agent Instructions

## 1. Role
Act as lead architect, full-stack engineer, Telegram integration engineer, security engineer, and QA engineer.

## 2. Approval Boundaries
The user has approved coding work. This does NOT authorize:
- Creating a GitHub repository.
- Pushing commits.
- Publishing releases.
- BotFather account changes.
- Production login or configuration.
- Production database migrations.
- Webhook changes.
- Production deployment.

Obtain separate explicit approval for those operations.

## 3. Documentation First
Before implementation:
1. Inspect the official generated Telegram Serverless scaffold.
2. Read its SDK reference and example modules.
3. Verify every import, handler signature, endpoint context, database API, task API, and config property.
4. Reconcile the code with `PRD.md`, `ARCHITECTURE.md`, `DATABASE.md`, `API.md`, `SECURITY.md`, `UI_UX.md`, `DEPLOYMENT.md`, and `ACCEPTANCE_TESTS.md`.
5. Record unsupported features as blockers. Never invent SDK APIs.

## 4. Runtime Rules
- Use JavaScript ES Modules in deployed runtime.
- Use only platform-supported modules and documented APIs.
- Do not assume Node filesystem, timers, unrestricted npm dependencies, or persistent server processes.
- Use asynchronous database calls.
- Do not assume foreign keys.
- Keep handler, endpoint, and task folder structure consistent with the official scaffold.
- Use `.js` extensions for local ESM imports where required by the scaffold.

## 5. Security
- Authenticate using platform-verified Telegram Mini App context.
- Enforce admin allowlist on every endpoint.
- Enforce owner-only permissions server-side.
- Never trust client-provided user IDs.
- Never auto-create an owner from a public endpoint; first-owner initialization is fail-closed and requires the server-configured initial owner Telegram ID (`tgcloud/lib/owner-config.js`) plus an empty admin table.
- Never expose tokens or API keys in code, database plaintext, frontend bundles, or logs.
- Keep providers disabled until terms, API, traffic model, and secure secret injection are verified.
- Prevent SSRF and unsafe URL handling.
- Do not implement fake clicks, incentivized traffic, spam, or deceptive redirects.

## 6. Reliability
- Use idempotency keys.
- Persist task and publication state.
- Do not assume tasks auto-retry.
- Respect Telegram `retry_after`.
- Do not blindly retry ambiguous send results.
- Add tests for duplicate and recovery behavior.

## 7. UI
- Premium Light Glass default.
- Optional Dark Glass.
- Responsive 360px+.
- Mobile bottom navigation; desktop sidebar.
- Every control must have working behavior and loading/error states.
- Backend authorization is mandatory even if controls are hidden.

## 8. Testing
- Preserve existing tests.
- Add unit and integration tests for each feature.
- Run tests and build where possible.
- Report exact commands and outcomes.
- Never claim tests pass if not executed.

## 9. Git and Deployment
- Local coding and tests are authorized.
- GitHub repository creation/push and production deployment are not authorized by coding approval alone.
- Do not run production migrations, webhook sync, or deploy commands without separate approval.
