# LinkFlow Bot — Telegram Configuration Audit

**Date:** 2026-12-19  
**Status:** Source audit and local fixes complete; cloud activation pending Telegram Serverless approval and interactive CLI access.  
**Cloud actions performed:** None — no Telegram login, CLI token request/use/storage, bot token use, BotFather change, database migration, webhook change, push/deploy, or production API call.

> **CLI access token placeholder:** `[WAITING_FOR_TELEGRAM_SERVERLESS_APPROVAL_AND_CLI_ACCESS_TOKEN]`  
> Do not request, paste, or store the CLI access token now. After explicit approval, enter it only through the official interactive CLI login prompt on a trusted machine. Never write it into source, docs, shell arguments/history, environment files, logs, or the Mini App bundle.

## 1. Confirmed Target Configuration

| Item | Confirmed requirement | Current state |
|---|---|---|
| Telegram bot | One bot only: `@Stylesheet_user_bot` (Telegram bot ID `9144388461`) | Selected; `@Stylesheet_admin_bot` is excluded and must not be used |
| Source chat | One normal Telegram group or supergroup (`getChat` type `group` or `supergroup` only) | **No valid source group ID yet.** `-1005907794528` is a Telegram channel (`Stylesheet`), so it is rejected as a source. `@Stylesheet_user_bot` is not a member and receives `chat not found` there. |
| Destination chat | One Telegram channel (`getChat` type `channel` only) | Candidate channel `-1006030748485` (`Style Sheet \| AI Automation`, `@stylesheet356`) has `@Stylesheet_user_bot` as an administrator. Confirm it is the intended destination and reduce permissions to posting-only. |
| Bot administrator membership | The same bot `@Stylesheet_user_bot` must be an administrator in both the source group/supergroup and destination channel | Currently confirmed only in the candidate destination channel. Not present in any confirmed source group. |
| Initial owner ID | Leave `initialOwnerTelegramId` empty until the user confirms the exact numeric Telegram Owner ID | `ownerInitConfig.initialOwnerTelegramId = ''`; `isInitialOwnerConfigured()` is `false`; `initializeOwner` returns `SETUP_DISABLED` (fail-closed). |
| Webhook state (last verified) | Not modified during this audit | Unset for `@Stylesheet_user_bot`. No webhook sync was performed. |
| Secrets | No real bot/CLI tokens in source, dashboard bundle, tests, reports, or source archives | Repo/source scan clean. Plaintext tokens were previously observed outside the repository in an unversioned notes file; they must be moved to a secure store and rotated/removed under separate approval. |
| Telegram Serverless / CLI | Interactive login only after explicit approval | Pending approval and CLI access; placeholder `[WAITING_FOR_TELEGRAM_SERVERLESS_APPROVAL_AND_CLI_ACCESS_TOKEN]`. |

## 2. Code Changes Verified

### 2.1 Mandatory `getChat` type validation before saving

- **`tgcloud/lib/group-service.js`**
  - `checkGroupConnection(telegramGroupId, { groupType })` calls Telegram `api.getChat({ chat_id })` and uses the returned `chat.type` as the source of truth.
  - Source role accepts only `group` or `supergroup`.
  - Destination role accepts only `channel`.
  - Unsupported types, missing types, and `getChat` failures fail closed with `ok: false` and a redacted error.
  - Numeric chat-ID shape/prefix is never used to infer chat type.
- **`tgcloud/endpoints/saveGroup.js`**
  - Remains owner-only.
  - Validates input, existing row/conflicts, then calls `checkGroupConnection(telegramGroupId, { groupType })` on **every** save before any database write.
  - Rejects source/channel, destination/group, destination/supergroup, unsupported types, and unverifiable chats with `INVALID_INPUT` and persists nothing.
  - Records `lastCheckedAt`; keeps at most one active chat per role (`source`/`destination`); logs `group.save` and, when requested, `group.test`.
  - `testConnection: true` now additionally records the test activity; verification itself is always performed.
- **Dashboard copy**
  - `dashboard/src/screens/Groups.jsx`, `Publishing.jsx`, `ContentDetails.jsx`, `App.jsx`, `Settings.jsx` and backend message strings now describe a source **group** and destination **channel**, matching the enforced rules. Unnamed destination fallback now renders "Destination channel" and `validate.js` uses generic "Telegram chat ID" wording.

### 2.2 Message intake restrictions and reliability

- **`tgcloud/handlers/message.js`**
  - Processes only messages whose `message.chat.type` is `group` or `supergroup`.
  - Requires an active configured source group (`getActiveGroup('source')`) and an exact `String(chat.id)` match; all other chats are ignored silently.
  - Ignores bots, missing/non-positive identifiers, and bot commands.
  - Requires sender to be an active LinkFlow administrator; unauthorized senders receive a rejection reply and no content is persisted.
  - Preserves parsing/validation, media metadata persistence (`file_id` only; no download), and duplicate prevention via unique `(source_chat_id, source_message_id)` plus `idempotencyKey = "<chatId>:<messageId>"`.
  - Preserves enqueue-failure persistence and recovery messaging.

### 2.3 Publisher delivery and safety controls

- **`tgcloud/lib/publisher.js`**
  - Publishes only to the active configured destination (`getActiveGroup('destination')`); fails closed with no active destination.
  - Sends text via `sendMessage`, photo via `sendPhoto`, and video via `sendVideo` with captions containing the generated short link.
  - Preserves bounded retries for Telegram `429` honoring `retry_after`.
  - Preserves terminal handling for permission/4xx errors.
  - Preserves ambiguous-send protection: unknown/5xx outcomes become `unknown_needs_reconciliation` and are never auto-retried; manual retry requires explicit reconciliation confirmation.
  - Destination copy now refers to the destination channel.

### 2.4 Fail-closed first-owner configuration

- **`tgcloud/lib/owner-config.js`**
  - `initialOwnerTelegramId` reset to `''` pending user confirmation of the exact numeric Owner ID.
  - Empty or malformed values keep first-owner initialization disabled.
  - No public endpoint auto-creates an owner; only `initializeOwner` can create the first owner when configured and the `admins` table is empty.

### 2.5 Secret handling

- No CLI access token was requested, used, or stored.
- Required placeholder appears in this audit, `TELEGRAM_SETUP_CHECKLIST.md`, `FINAL_AUDIT_REPORT.md`, and `FIXES_CHANGELOG.md`: `[WAITING_FOR_TELEGRAM_SERVERLESS_APPROVAL_AND_CLI_ACCESS_TOKEN]`.
- `getChat` failure messages are redacted before being returned by `saveGroup` (verified with a synthetic token-like test value).
- No actual secrets or token values are recorded in these files.

## 3. Regression Test Coverage

New file `tests/telegram-config.test.js` (12 tests):

| Requirement | Test coverage |
|---|---|
| Source `group`/`supergroup` accepted | `accepts a source Group and source Supergroup verified by getChat.type` |
| Source `channel` rejected before saving | `rejects a source Channel reported by getChat before saving`; `never infers chat type from the numeric ID prefix` |
| Destination `channel` accepted | `accepts a destination Channel verified by getChat.type` |
| Destination `group`/`supergroup` rejected before saving | `rejects a destination Group or Supergroup reported by getChat before saving`; unsupported `private` chat rejected |
| Wrong chat ignored | `ignores messages from a wrong chat ID even when it looks like a supergroup`; channel-type message with matching ID ignored |
| Unauthorized sender rejected | `rejects a sender who is not an active LinkFlow administrator` |
| Token redaction | `redacts token-like values from getChat failures before returning them` |
| Fail-closed owner config | `keeps initialOwnerTelegramId empty and first-owner initialization disabled by default` |

Existing suites were preserved and updated where `saveGroup` now always calls `getChat`:
- `tests/endpoints.test.js`: 27 tests (group tests now mock `getChat` and assert verified chat type returned).
- `tests/handlers.message.test.js`: intake restrictions, duplicate prevention, media parsing, queue fallback.
- `tests/publishing.test.js`: 28 tests including text/photo/video publishing, 429 `retry_after`, terminal 403, and ambiguous reconciliation protections.
- `tests/security.test.js`: 10 tests including hardcoded-token scanning and redaction.

## 4. Verification Evidence (2026-12-19)

| Check | Exact command | Result |
|---|---|---|
| Test suite | `cd /root/linkflow-deps && node node_modules/vitest/vitest.mjs run --config vitest.runner.config.mjs` | **10 test files passed (10), 198 tests passed (198), 0 failed, 0 skipped** (~4.34s) |
| Frontend build | `cd /root/linkflow-deps && node node_modules/vite/bin/vite.js build --config vite.runner.config.mjs` | **Succeeded** — 36 modules transformed, built in 1.10s; outputs `dashboard/dist/index.html`, `assets/index-D5H94guv.css`, `assets/index-D2i7Qilc.js` |

No live Telegram/cloud integration tests were run or claimed; tests use the local SDK mock.

## 5. Blockers and Required Manual Actions After Approval

1. **Confirm exact numeric Telegram Owner ID** and only then set `tgcloud/lib/owner-config.js` `ownerInitConfig.initialOwnerTelegramId` to that verified ID. Keep it empty until confirmation.
2. **Create or identify a valid source group/supergroup** and add `@Stylesheet_user_bot` as administrator with only required permissions. Do not use `-1005907794528` as source (it is a channel) and do not use `@Stylesheet_admin_bot`.
3. **Confirm destination channel** `-1006030748485` (or another intended channel) and ensure `@Stylesheet_user_bot` is an administrator with posting permission only.
4. **Telegram Serverless approval + CLI access:** pending. Placeholder: `[WAITING_FOR_TELEGRAM_SERVERLESS_APPROVAL_AND_CLI_ACCESS_TOKEN]`. After approval, enter the CLI token only via interactive login on a trusted machine.
5. **Separate approvals still required** for database migration, deploy/push, webhook sync/changes, and BotFather actions (including rotating any exposed tokens).
6. **Remove/rotate plaintext tokens** found previously outside the repository; never copy them into source, docs, logs, or bundles.
7. **Post-deploy verification:** run `initializeOwner` as the configured owner, configure source/destination through the Mini App (each save verified via `getChat`), and execute end-to-end smoke checks described in `TELEGRAM_SETUP_CHECKLIST.md`. Providers remain disabled and fail closed.

See `TELEGRAM_SETUP_CHECKLIST.md` for the actionable checklist.
