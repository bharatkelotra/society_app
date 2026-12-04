# Phase 8 – Digital Receipts and Notifications

> **Status: built (2026-12-03), per D-091..D-095.** Receipts are created with the payment (no outbox, no PDF/S3), shown and shared from the app as an image; notifications are in-app (no push/device tokens yet); the daily overdue reminder runs from a built-in 09:00 IST timer. The text below is the original plan.

**Goal:** Every confirmed collection/EMI payment gets a shareable receipt; users get reminders in-app and via push.

Can run in parallel with Phases 6–7.

## Scope

### Receipts
- `receipts` table; sequential unique receipt numbers per society (e.g. `R-2026-000123`, generated via DB sequence/row lock).
- PDF generation (server-side, e.g. Puppeteer-less lib like `pdfkit`): receipt no., society, member, amount (₹ + words optional), date, payment type, mode, reference, collector, loan/installment info for EMI.
- Created in/just after the payment transaction (outbox pattern so a failed render doesn't roll back money; retried until success).
- Stored in private S3; `GET /receipts/:id` returns short-lived signed URL; reversed payments mark receipt VOID (watermark on regenerate).
- Mobile: receipt viewer + share via `expo-sharing` (WhatsApp etc.); receipts list in Transaction History.

### Notifications
- `notifications`, `device_tokens`; in-app notification history with read/unread.
- Triggers (scheduled jobs + events):
  - Pending contribution reminders (before/after due day).
  - EMI due soon, overdue, partially paid → beneficiary-linked users and **responsible master**.
  - Loan approved/disbursed; payment received/reversed.
- Push via Expo Notifications with FCM credentials (Android only for v1; APNs added when iOS is built, D-025); handle token registration and invalid-token cleanup.
- User notification preferences (basic on/off) `[optional]`.
- Admin view of members with pending contributions and loans due/overdue (from Phase 7 data).

### Infra
S3 bucket + IAM; job scheduling uses same advisory-lock mechanism.

## Tasks
1. S3 + receipt number sequence.
2. PDF template + generation + outbox/retry worker.
3. Receipt API + mobile viewer/share.
4. Notification model, generators, jobs.
5. Push registration and sending; mobile notification screen with badge.

## Acceptance criteria
- Each confirmed payment has exactly one receipt with a unique number and correct data.
- Receipt viewable and shareable from mobile; link expires; other users cannot access it.
- Master receives EMI liability reminders for assigned loans.
- Reminders aren't duplicated on job re-runs.
- Notification history shows read/unread state.
