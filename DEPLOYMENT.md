# LinkFlow Bot — Deployment & Operations

**Version:** 1.0

## 1. Deployment Principles

- Use the current official Telegram Serverless scaffold and CLI documentation.
- Do not assume VPS, SSH, Docker, persistent Node server, or arbitrary filesystem access.
- Source code in GitHub and deployed cloud code are separate.
- Code push and database migration are separate.
- Production deployment requires explicit user approval.
- Verify exact free-plan quotas before promising capacity or cost.

## 2. Preflight

1. Confirm BotFather Serverless activation and account eligibility.
2. Generate project using the current official scaffold.
3. Inspect generated `package.json`, `tgcloud.jsonc`, SDK docs, and example modules.
4. Confirm supported SDK imports and method signatures.
5. Confirm database schema DSL and migration behavior.
6. Confirm static frontend directory configuration.
7. Confirm task and schedule quotas.
8. Confirm secure secret injection for provider credentials.
9. Configure the intended first owner's numeric Telegram user ID in `tgcloud/lib/owner-config.js` (`ownerInitConfig.initialOwnerTelegramId`). Leave it empty only if you intentionally want first-owner initialization disabled (fail closed).
10. Confirm bot permissions in source and destination groups.
11. Run tests and review platform diff.

### First-owner initialization

No public endpoint auto-creates an owner. After the first deployment and database migration, the Telegram account whose numeric ID is set in `ownerInitConfig.initialOwnerTelegramId` opens the Mini App and presses **Initialize owner** (which calls the `initializeOwner` endpoint). Setup succeeds only while `admins` is completely empty and only for that verified Telegram account. The claim is atomic and cannot be replayed (`SETUP_COMPLETED`). After initialization, add additional administrators from **Admin Management** (owner-only). Leave the configured ID in place or clear it; either way setup stays closed once any administrator exists, and clearing it makes the disabled state explicit.

Do not put the initial owner ID in frontend code, request bodies, or logs; the value is a public numeric identifier, not a secret, but it is compared only server-side against the platform-verified Mini App user.

## 3. Development Commands

Use only commands confirmed by the current scaffold. Examples may include:

```bash
npm create @tgcloud/bot linkflow-bot
cd linkflow-bot
npx tgcloud login
npx tgcloud status
npx tgcloud diff
```

Do not run login or production-affecting commands without the appropriate user authorization and credentials.

## 4. Build and Deployment

Typical sequence, subject to current CLI docs:

```bash
npm run build
npx tgcloud status
npx tgcloud diff
```

After explicit deployment approval:

```bash
npx tgcloud push
```

Review schema changes. After explicit migration approval:

```bash
npx tgcloud migrate
```

Do not assume `push` applies database migrations automatically.

## 5. Secrets

- Use only an officially supported secure secret mechanism.
- Do not store provider keys in plain database columns, settings, frontend variables, or Git.
- Do not log tokens or authorization headers.
- If secure injection is not available, keep provider integration disabled and report the blocker.

## 6. Bot Setup

- Add bot to source and destination groups.
- Grant only required permissions.
- Destination requires permission to post the selected content types.
- Confirm source group update delivery behavior for the bot's privacy mode and group role.
- Verify actual message updates with test messages.

## 7. Database Migration

- Inspect schema diff.
- Check compatibility with existing records.
- Export/backup data where supported.
- Obtain explicit approval.
- Run migration.
- Verify table/index presence and application queries.

## 8. Monitoring

Monitor:
- Last received message.
- Last successful publication.
- Pending tasks.
- Failed tasks.
- Unknown publication outcomes.
- Provider API failures.
- Last successful earnings sync.
- Database migration state.
- Platform quota/usage.

## 9. Recovery

- Recover stale queued tasks conservatively.
- Do not automatically replay ambiguous Telegram send outcomes.
- Reconcile destination group history before manual retry.
- Keep provider links stable; do not generate multiple new links on every retry.
- Export and restore data only using documented platform-supported methods.

## 10. Release Gates

Do not declare production-ready until:
- Real Telegram integration tests pass.
- Admin authorization tests pass.
- Provider approval and credential storage are verified.
- Database migration succeeds.
- Retry and recovery are tested.
- Mobile and desktop UI are tested.
- Security review passes.
- User explicitly approves deployment.
