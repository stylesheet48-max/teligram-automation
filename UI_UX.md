# LinkFlow Bot — UI/UX Specification

**Version:** 1.0  
**Default theme:** Premium Light Glass

## 1. Visual Direction

- Premium Glassmorphism.
- Light background with white translucent surfaces.
- Accent colors: blue, cyan, teal, purple.
- Subtle blur, borders, shadows, and restrained gradients.
- Optional Dark Glass theme.
- Avoid excessive decoration and low-contrast text.
- Respect reduced-motion preferences.

## 2. Responsive Navigation

### Mobile
Bottom navigation (5 items):
- Home (Overview)
- Content (Content Manager)
- Links (Link Manager)
- Analytics (Earnings & Analytics)
- Settings (Settings; also links to all secondary pages)

Additional pages are reached through Settings → More pages:
- Telegram Groups
- Publishing Manager
- Provider Management
- Activity Logs
- Error Logs
- Security
- Admin Management (Owner only)

### Desktop
- Persistent sidebar (Workspace, Operations, Account groups).
- Main content area.
- Header with page title, theme control, and admin profile.
- Responsive tables and filters.
- Explicit navigation entries for all secondary sections, including Activity Logs (`#/logs?kind=activity`), Error Logs (`#/logs?kind=error`), Security (`#/security`) and Admin Management (`#/admins`).

## 3. Required Sections (13)

The dashboard exposes all 13 required sections:
1. Overview (`#/`)
2. Telegram Groups (`#/groups`)
3. Content Manager (`#/content`)
4. Content Details (`#/content/:id`)
5. Link Manager (`#/links`)
6. Publishing Manager (`#/publishing`)
7. Provider Management (`#/providers`)
8. Earnings & Analytics (`#/analytics`)
9. Activity Logs (`#/logs?kind=activity`)
10. Error Logs (`#/logs?kind=error`)
11. Security (`#/security`)
12. Settings (`#/settings`)
13. Admin Management (`#/admins`, owner-only controls)

### 01 — Overview
Cards:
- Total content.
- Links generated.
- Published.
- Pending.
- Failed.
- Provider-reported earnings (if available).

Sections:
- Recent content.
- Recent activity.
- Processing status summary.
- Provider connection status.

### 02 — Telegram Groups
- Source group ID/name/status.
- Destination group ID/name/status.
- Save configuration (Owner).
- Permission/connection test.
- Last checked time.
- Clear instructions for adding bot and granting permissions.

### 03 — Content Manager
- Thumbnail/media preview.
- Title.
- Content type.
- Original URL.
- Received date.
- Processing status.
- Search and status filter.
- Pagination.
- Details action.

### 04 — Content Details
- Media preview.
- Title and description.
- Original URL.
- Generated short URL.
- Provider.
- Processing timeline.
- Publication status.
- Destination message ID.
- Redacted error details.
- Safe retry/reconciliation action.

### 05 — Link Manager
- Original URL.
- Short URL.
- Provider.
- Status.
- Created date.
- Copy link.
- Open link in a new context.

### 06 — Publishing Manager
- Automation pause/resume.
- Destination group.
- Publication history.
- Attempt count.
- Last error.
- Message ID.
- Retry only when safe.
- Manual reconciliation confirmation when publication status is `unknown_needs_reconciliation`.

### 07 — Provider Management
- Provider name.
- Approval status.
- Enabled status.
- Adapter status.
- Test connection.
- Default selection.
- Last request result.
- Credential status without revealing secret value.

Pending/unapproved providers must be visibly disabled.

### 08 — Earnings & Analytics
- Date range: daily, weekly, monthly.
- Reported clicks and valid visits if available.
- Reported earnings and currency.
- Provider comparison only with comparable data.
- Payout status only if supported by provider reporting.

Unavailable values must say “Not available”.

### 09 — Activity Logs
- Administrator and system actions.
- Timestamp, administrator, action, target.
- Action filter, pagination, CSV export of the current page (already redacted).

### 10 — Error Logs
- Module.
- Error code.
- Content ID.
- Timestamp.
- Redacted message.
- Filters and pagination.
- CSV export of the current page (already redacted).

### 11 — Security
- Session identity and role.
- Security model overview.
- Links to logs, settings and administrator management.
- No public bootstrap; initialization copy reflects server-configured fail-closed setup.

### 12 — Settings
- Theme (Premium Light Glass default, optional Dark Glass).
- Notification preferences (owner-only edit, read-only for admins).
- Non-secret configuration and system capability status.
- First-owner initialization configured/disabled status (never exposes the configured ID).
- Backup/export actions only if supported (shown as not available where no platform API exists).
- Secondary page navigation for mobile.

### 13 — Admin Management (owner only)
- Admin list.
- Roles.
- Add/enable/disable administrators with confirmation.
- Last-active-owner and self-disable protections.
- Backend-enforced owner-only authorization regardless of UI state.

## 4. Interaction Rules

- Every button must perform a real action.
- Show loading and disabled states while a request is in progress.
- Show success/error feedback.
- Confirm destructive actions.
- Do not expose controls the current role cannot use.
- Backend authorization remains mandatory regardless of UI state.
- Use accessible labels, keyboard focus, and adequate contrast.

## 5. Breakpoints

- 360–430 px: compact mobile layout.
- 431–767 px: large mobile/small tablet.
- 768–1023 px: tablet.
- 1024 px and above: desktop sidebar.

## 6. Motion

- Short page transitions.
- Subtle card hover.
- Button press feedback.
- Skeleton loading.
- Reduced-motion mode.
- Avoid motion that blocks navigation or causes performance issues.
