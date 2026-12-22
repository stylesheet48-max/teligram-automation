# LinkFlow Bot — Telegram Setup Checklist

**Date:** 2026-12-19  
**Status:** Pending explicit Telegram Serverless approval and CLI access token entry.  
**Cloud actions performed:** None — no login, token request/use/storage, BotFather change, migration, webhook sync, push, or deployment.

> **Required placeholder:** `[WAITING_FOR_TELEGRAM_SERVERLESS_APPROVAL_AND_CLI_ACCESS_TOKEN]`  
> **Do not request, use, or store the CLI access token now.** After explicit approval, enter the CLI access token only at the official interactive CLI login prompt on a trusted machine. Never place it in chat, source code, documentation, shell arguments/history, `.env` files, logs, or the Mini App bundle.

## 0. Confirmed Architecture (Non-Negotiable)

- [ ] **One bot only:** `@Stylesheet_user_bot` (Telegram bot ID `9144388461`). Do not use `@Stylesheet_admin_bot`.
- [ ] **One source chat:** a Telegram **group or supergroup only** (`getChat` `type` must be `group` or `supergroup`). A channel cannot be the source. No valid source group ID has been confirmed yet; `-1005907794528` is a channel and is rejected as source.
- [ ] **One destination chat:** a Telegram **channel only** (`getChat` `type` must be `channel`). Candidate: `-1006030748485` (`Style Sheet | AI Automation`, `@stylesheet356`); confirm this is the intended destination.
- [ ] **Same bot administrator in both chats:** `@Stylesheet_user_bot` must be administrator in the source group/supergroup and destination channel with least-privilege permissions.
- [ ] **Owner ID:** `tgcloud/lib/owner-config.js` `initialOwnerTelegramId` stays `''` until the user confirms the exact numeric Telegram Owner ID. Empty/malformed keeps first-owner setup disabled (fail closed).
- [ ] **Serverless waitlist decision preserved:** no architecture replacement, no second bot, no hardcoded group IDs. Groups remain stored in the cloud `groups` table via owner-only `saveGroup`.

## 1. Current Local Status

| Item | State |
|---|---|
| Telegram Serverless approval / CLI access | Pending — `[WAITING_FOR_TELEGRAM_SERVERLESS_APPROVAL_AND_CLI_ACCESS_TOKEN]` |
| `@Stylesheet_user_bot` | Verified bot (`id 9144388461`); webhook unset when last checked |
| Source group/supergroup ID | **Missing** — must be created/identified and confirmed by user |
| Destination channel | Candidate `-1006030748485`; bot currently admin there (reduce permissions to posting-only) |
| Initial owner ID | Empty `''`; `initializeOwner` returns `SETUP_DISABLED` |
| Source/destination validation | Implemented and tested: mandatory `getChat` type check before save |
| Local tests | **11 files, 228 tests passed, 0 failed, 0 skipped** (provider adapters and owner-only interim `kv` flow mock-tested; live provider validation still blocked pending fresh tokens) |
| Frontend build | **Succeeded** — 36 modules transformed (`dashboard/dist/`) |
| Secret scan | No real bot/CLI tokens in repo/project source; plaintext tokens outside repo must be secured and rotated |

## 2. Before Any Cloud Action (Local / User Confirmation)

- [ ] User confirms the **exact numeric Telegram Owner ID**. Only then update `tgcloud/lib/owner-config.js`:
  - `ownerInitConfig.initialOwnerTelegramId = '<confirmed numeric ID>'`
  - Leave empty if not confirmed; never invent or reuse an unconfirmed ID.
- [ ] Create or identify the **source group/supergroup** and add `@Stylesheet_user_bot` as administrator with only permissions needed to read messages (respect BotFather privacy mode/group admin rights).
- [ ] Confirm the **destination channel** (`-1006030748485` or another intended channel) and ensure `@Stylesheet_user_bot` is administrator with permission to post messages. Keep extra permissions off (no invite/edit/delete unless separately justified).
- [ ] Confirm `@Stylesheet_admin_bot` is not used anywhere in LinkFlow configuration.
- [ ] Secure/rotate any plaintext bot tokens stored outside the repository; never copy them into source, docs, shell history, logs, or reports. Any BotFather token rotation requires separate explicit approval.
- [ ] Confirm `.gitignore` excludes `.env`, `.env.*` (except `.env.example`), `*.pem`, `*.key`, `.tgcloud/`, and `node_modules/`.
- [ ] Re-run local verification after any user-confirmed source edits:
  - Tests: `cd /root/linkflow-deps && node node_modules/vitest/vitest.mjs run --config vitest.runner.config.mjs`
  - Build: `cd /root/linkflow-deps && node node_modules/vite/bin/vite.js build --config vite.runner.config.mjs`

## 3. Explicit Approval Gates

- [ ] Explicit approval for Telegram Serverless login/config.
- [ ] Explicit approval for database migration.
- [ ] Explicit approval for deploy/push.
- [ ] Explicit approval for webhook changes/sync (if needed).
- [ ] Explicit approval for any BotFather changes.
- [ ] Providers stay **disabled** until provider terms, API, traffic model, and secure secret injection are verified.

## 4. Interactive Login After Approval (Do Not Perform Now)

**WAITING STATUS:** `[WAITING_FOR_TELEGRAM_SERVERLESS_APPROVAL_AND_CLI_ACCESS_TOKEN]`

- [ ] Only after approval, on a trusted machine run the official Telegram Serverless CLI login interactively (for example `tgcloud login` per official platform instructions) and enter the CLI access token **only at the interactive prompt**.
- [ ] Do not pass the token on the command line, in environment variables stored in files, in chat, or in any repository file.
- [ ] Confirm `.tgcloud/credentials` (if created) is local-only and ignored; never include it in source archives, reports, or logs.
- [ ] Run the CLI's status/diff review and verify only intended files/modules/static assets will change.
- [ ] Confirm `tgcloud.jsonc` schedules (`recoverPending` enabled; `syncEarnings` disabled) and static source `dashboard/dist`.

## 5. Database Migration (Separate Approval Required)

- [ ] Follow `DEPLOYMENT.md` backup/export guidance using only documented platform mechanisms.
- [ ] Review dry-run/planned schema changes (15 tables, indexes, additive `publications.created_at`); no foreign keys assumed.
- [ ] Apply migration only after separate explicit approval.
- [ ] Verify cloud tables, unique constraints, and indexes.

## 6. Deploy / Push and Webhook (Separate Approval Required)

- [ ] Deploy only after separate explicit approval using the approved platform flow.
- [ ] Confirm Mini App static files load under the deployed host.
- [ ] Confirm only the intended `message` handler is deployed. Do not add `channel_post` support unless the source-chat architecture decision is explicitly changed and approved.
- [ ] Sync/repair webhook only after separate explicit approval (if required by deployment flow); verify webhook state and allowed updates.

## 7. First-Owner Initialization

- [ ] Open the Mini App as the confirmed owner account; confirm Settings shows first-owner initialization as configured without exposing the owner ID.
- [ ] Press **Initialize owner** (`initializeOwner`); confirm success and `owner.bootstrap` activity log.
- [ ] Replay `initializeOwner`; confirm `SETUP_COMPLETED`.
- [ ] Try from a different verified account; confirm `ADMIN_ONLY`.
- [ ] Confirm ordinary endpoints never auto-create an owner while `admins` is empty.
- [ ] Add additional admins via owner-only **Admin Management**; verify last-owner/self-disable protections.

## 8. Configure Source Group and Destination Channel in Mini App

- [ ] As owner, configure **source**: valid group/supergroup chat ID, type `source`, status `active`, save. Backend calls Telegram `getChat` and rejects any chat whose reported type is not `group` or `supergroup` (e.g., channel).
- [ ] Configure **destination**: destination channel chat ID, type `destination`, status `active`, save. Backend rejects any chat whose reported type is not `channel`.
- [ ] Verify chat-ID prefix is not trusted alone; a `-100...` channel is rejected for source, and a `-100...` group/supergroup is rejected for destination.
- [ ] Verify only one active source group and one active destination channel are kept; activating a new one deactivates the previous same-role row.
- [ ] Verify non-owner admins receive `OWNER_ONLY` on `saveGroup`.

## 9. End-to-End Smoke Tests After Deployment

- [ ] Send a valid labeled text submission from an active admin in the configured source group; confirm persistence, processing queue/message, and publication to the destination channel.
- [ ] Confirm photo and video submissions publish as photo/video messages with caption/short link (or fail closed at provider stage while providers remain disabled).
- [ ] Confirm messages from any other chat, channel-type messages, and bots are ignored.
- [ ] Confirm messages from non-admin or disabled-admin senders are rejected and persist no content.
- [ ] Confirm duplicate source chat/message submissions are deduplicated; a new message ID is accepted.
- [ ] Confirm provider-disabled behavior stays fail-closed (`PROVIDER_DISABLED` etc.) with no fake short links or fabricated earnings.
- [ ] Confirm Telegram `429 retry_after` retry handling is bounded; ambiguous send outcomes become `unknown_needs_reconciliation` and are never auto-retried without explicit reconciliation confirmation.
- [ ] Confirm suspicious token-like values/headers are redacted in responses/logs/notices.
- [ ] Check Mini App on mobile (360px+) and desktop in Premium Light Glass and optional Dark Glass; verify loading/error/disabled states and mobile bottom nav/desktop sidebar.

## 10. Go / No-Go Record

- [ ] All blockers above resolved and evidenced.
- [ ] No secrets in repository, source archives, reports, logs, database, or frontend bundle.
- [ ] Record activation date and go-live approval only after every gate passes.
- [ ] On failure, stop, record evidence without printing secrets, and do not blindly retry ambiguous publications or rerun migrations without approval.
