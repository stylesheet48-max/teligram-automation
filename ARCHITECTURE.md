# LinkFlow Bot — Architecture

**Version:** 1.0  
**Status:** Implementation blueprint

## 1. Architecture Overview

LinkFlow Bot is a Telegram Serverless application composed of:
- Telegram update handlers.
- Serverless endpoints for Mini App operations.
- Background tasks for content processing and publishing.
- Platform-supported persistent database.
- React/Vite Mini App static frontend.
- Provider adapter boundary for short-link services.

The implementation must follow the exact official scaffold and SDK version generated for the project. Do not assume an ordinary Node.js server, filesystem, timers, unrestricted npm packages, or persistent background process.

## 2. Logical Flow

```text
Telegram Admin Group
        |
        v
Telegram Update Handler
        |
        v
Source Group + Sender Authorization
        |
        v
Parse -> Validate -> Deduplicate
        |
        v
Persist Content + Media file_id
        |
        v
Background Processing Task
        |
        v
Approved Provider Adapter
        |
        v
Persist Short Link
        |
        v
Publication Task
        |
        v
Telegram User Group
        |
        v
Persist Telegram Message ID + Status

Telegram Mini App
        |
        v
Platform-verified endpoint context
        |
        v
Admin/Owner authorization
        |
        v
Dashboard APIs + database
```

## 3. Platform Boundary

### Runtime
- JavaScript ES Modules.
- Use only imports and APIs supported by the official Telegram Serverless SDK.
- Verify all SDK names, function signatures, and context shapes against the installed scaffold's generated documentation.
- No Node filesystem or arbitrary package dependencies in deployed runtime unless explicitly supported by the platform.

### Frontend
- React + Vite + Tailwind CSS.
- Build static assets to the directory configured by the official scaffold.
- Use the platform's documented Mini App invocation method.
- Do not invent an API client method or endpoint naming convention.

### Database
- Use the platform-supported database DSL and asynchronous query API.
- No foreign-key enforcement: enforce relationships in application logic.
- Keep schema definitions in the platform-required schema file.
- Review schema diff before migration.

### Tasks
- Use platform background task enqueue/scheduling APIs.
- Persist task state separately from queue delivery.
- Task execution order is not guaranteed.
- Do not assume automatic retries.
- Keep each task idempotent.

## 4. Module Responsibilities

### handlers
- `message`: process source-group messages.
- `channel_post`: support channel posts only if explicitly required and verified.
- `callback_query`: handle inline keyboard callbacks.

### endpoints
- Dashboard summary.
- Group configuration.
- Content list/details.
- Link list.
- Publication history.
- Provider status.
- Analytics/earnings.
- Settings.
- Manual retry.
- Administrator management (owner-only).
- Explicit first-owner initialization (`initializeOwner`, configured verified Telegram ID + empty admin table only).

Every endpoint must authenticate and authorize the caller. No ordinary endpoint auto-creates an owner, and client-supplied identity fields are ignored. `tgcloud/lib/owner-config.js` holds the fail-closed `ownerInitConfig.initialOwnerTelegramId` setting used by `initializeOwner` and reported (as configured/disabled boolean only) by `getSettings`.

### tasks
- `processContent`: orchestrate validation and link generation.
- `generateShortLink`: call selected approved adapter.
- `publishContent`: publish text/photo/video.
- `retryPublication`: schedule bounded retry after confirmed retryable failure.
- `recoverPending`: recover stale queued work without replaying ambiguous sends.
- `syncEarnings`: sync provider-reported data only when a supported reporting API exists.

### lib
- Parser and validator.
- Authentication/authorization and fail-closed owner configuration (`auth.js`, `owner-config.js`).
- Provider adapter interface.
- Telegram formatting and publisher.
- Database helpers.
- Logging and redaction.

## 5. Provider Adapter Contract

Define a stable interface such as:

```js
{
  id: "provider-id",
  async validateConfiguration(config) {},
  async createShortLink({ originalUrl, requestId }) {},
  async getReport({ from, to }) {} // optional, only if officially supported
}
```

Normalize provider outcomes:

```js
{
  success: true,
  shortUrl: "https://...",
  providerLinkId: "..."
}
```

Failures should return typed, redacted errors. Never return API credentials or raw secret-bearing request headers.

## 6. Idempotency and Publication Safety

- Unique source key: `source_chat_id + source_message_id`.
- A content record may have only one active publication workflow for the configured destination.
- Before a send, persist `publishing`.
- After confirmed Telegram success, persist the returned message ID and `published`.
- If the request times out or the response is lost, mark `unknown_needs_reconciliation`; do not blindly resend.
- Manual retry must show the operator the uncertainty and require reconciliation/confirmation.

## 7. Proposed Project Layout

Use the actual official scaffold as the source of truth. Proposed organization:

```text
linkflow-bot/
├── tgcloud/
│   ├── handlers/
│   ├── endpoints/
│   ├── tasks/
│   ├── lib/
│   │   └── providers/
│   └── schema.js
├── dashboard/
│   ├── src/
│   ├── public/
│   └── vite.config.js
├── docs/
├── tests/
├── tgcloud.jsonc
├── package.json
├── AGENTS.md
├── README.md
└── LICENSE
```

Do not create nested folders under `handlers`, `endpoints`, or `tasks` if the current platform scaffold requires those directories to be flat. Nested modules belong under `lib`.

## 8. Deployment Boundary

- Source control commit/push is separate from platform deployment.
- Code push and database migration are separate operations.
- Production credentials, BotFather changes, migrations, webhook changes, and deployment require explicit user authorization.
- Never claim live operation unless tested against the real configured bot and groups.
