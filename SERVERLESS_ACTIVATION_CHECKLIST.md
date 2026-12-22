# LinkFlow Bot — Telegram Serverless Activation Checklist

**Date:** 2026-12-19  
**Status:** Superseded by `TELEGRAM_SETUP_CHECKLIST.md` for the confirmed single-bot/source-group/destination-channel configuration.  
**Cloud actions performed:** None — no Telegram login, CLI token request/use/storage, BotFather change, migration, webhook sync, push, or deployment.

> **CLI access token placeholder:** `[WAITING_FOR_TELEGRAM_SERVERLESS_APPROVAL_AND_CLI_ACCESS_TOKEN]`  
> Do not request, paste, or store the CLI access token now. After explicit approval, enter it only at the official interactive CLI login prompt on a trusted machine. Never write it into source, docs, shell arguments/history, environment files, logs, or the Mini App bundle.

## Corrections to the Earlier Version of This Checklist

The earlier version of this file was written before the confirmed Telegram configuration audit and contained statements that are now corrected:

1. **Source chat:** `-1005907794528` is a Telegram **channel** (`Stylesheet`), not a group/supergroup. Under the confirmed rule, source intake accepts only `group` or `supergroup`. This ID cannot be used as source; a valid source group/supergroup ID is still needed. `@Stylesheet_user_bot` also receives `chat not found` there, and `@Stylesheet_admin_bot` (excluded) is the administrator there.
2. **Destination chat:** candidate `-1006030748485` is a Telegram channel (`Style Sheet | AI Automation`, `@stylesheet356`) and is valid only as destination if confirmed by the user. `@Stylesheet_user_bot` is an administrator there.
3. **Initial owner ID:** `tgcloud/lib/owner-config.js` `initialOwnerTelegramId` is intentionally **empty (`''`)** until the user confirms the exact numeric Telegram Owner ID. First-owner initialization is disabled / fail-closed (`SETUP_DISABLED`) by default. The earlier hardcoded unconfirmed ID was removed.
4. **Chat type validation:** `saveGroup` now calls Telegram `getChat` on every save and enforces source `group`/`supergroup` only and destination `channel` only; chat-ID prefixes are never trusted to infer type.
5. **Local tests and build:** latest local run is **11 test files, 228 tests passed, 0 failed, 0 skipped**, and frontend build succeeded with 36 modules transformed (2026-12-19). Provider adapters and owner-only interim `kv` credential flow are implemented and mock-tested; live provider validation remains blocked pending fresh tokens. Earlier 10-file/198-test and 9-file/186-test figures are historical.
6. **Secret storage:** no real bot/CLI token is in the repository or source archives; plaintext tokens observed outside the repository must be secured/removed and rotated via BotFather under separate approval. Never print or copy them.

## Current Action Checklist

Use **[TELEGRAM_SETUP_CHECKLIST.md](./TELEGRAM_SETUP_CHECKLIST.md)** for the full actionable checklist and **[TELEGRAM_CONFIGURATION_AUDIT.md](./TELEGRAM_CONFIGURATION_AUDIT.md)** for audit evidence and blockers.

Key pending gates remain:

- [ ] User confirms exact numeric Telegram Owner ID; then set `initialOwnerTelegramId` (keep empty until confirmed).
- [ ] User creates/identifies a valid source group/supergroup and adds `@Stylesheet_user_bot` as administrator with minimal permissions.
- [ ] User confirms destination channel and least-privilege bot admin rights.
- [ ] Telegram Serverless approval and CLI access token available; enter token only at interactive CLI prompt after explicit approval — `[WAITING_FOR_TELEGRAM_SERVERLESS_APPROVAL_AND_CLI_ACCESS_TOKEN]`.
- [ ] Separate explicit approvals for database migration, deploy/push, webhook sync/changes, BotFather changes, and provider activation.
- [ ] Providers remain disabled until verified.
- [ ] Secure/rotate plaintext tokens outside the repository.
- [ ] Post-deploy: initialize owner, configure source/destination via Mini App, run end-to-end smoke tests, record go/no-go evidence.
