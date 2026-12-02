# Phase 3 – Monthly Collection Management

**Goal:** Record the monthly contribution (default ₹500) per member as a due row, let members submit payment claims with a screenshot, let the Admin approve/reject or record payments on behalf of members, and post only confirmed payments to the ledger.

**Gate:** D-001 confirmed (D-044), D-002 superseded by **full month only** (D-045), D-009 superseded by the **claim → admin approval** workflow (D-046, amended by D-050: screenshot optional). See [decision-log.md](../decision-log.md).

## Scope (as built)

### Data (migration `collections_payments`)
`contribution_rates` (effective-dated amount), `monthly_collections` (one due row per member per month; all-or-nothing paid), `payments` (claim/record with status PENDING_APPROVAL → CONFIRMED / REJECTED / CANCELLED / REVERSED, proof key, ledger link). DB rules: amounts > 0, first-of-month dates, paid = 0 or expected, one open-or-confirmed payment per due month (partial unique index), confirmed payment must have a ledger entry.

### Backend
- **Settings:** `GET /settings/collections`, `PUT /settings/contribution-rate` (only from a future month), `PUT /settings/due-day` (1–28). Audited.
- **Dues:** `GET /collections?month=` (lazy generation, role-scoped, with month summary), `GET /members/:id/collections?months=`, `POST /collections/generate`. No dues for future months (no advance payments).
- **Claims:** `POST /uploads/payment-proof` (JPEG/PNG/WebP ≤ 5 MB, signature-checked) then `POST /payments` with `Idempotency-Key`. The amount is never accepted from the client. The screenshot is **optional for every mode** (D-050). Every member claim waits for Admin approval; only an Admin recording on behalf is confirmed immediately.
- **Batch claim (D-053):** `POST /payments/batch` lets a Master submit one claim for several of their members' dues (all-or-nothing, one payment per due month linked by a batch id); an Admin batch is confirmed at once.
- **Approve a whole batch (D-054):** `POST /payments/batch/:batchId/approve` (Admin only) confirms every still-waiting payment of a batch in one transaction; `GET /payments?batchId=` lists a batch.
- **Review:** `POST /payments/:id/approve | reject{reason} | reverse{reason}` (**Admin only**, including their own claims), `POST /payments/:id/cancel` (submitter), `GET /payments`, `GET /payments/:id`, `GET /payments/:id/proof` (authenticated; owner, Admin, the member's master).
- **Money:** approval posts one ledger `COLLECTION` IN entry (full amount) in the same transaction as the status changes and audit row; reversal posts a ledger `REVERSAL` and reopens the month.
- Row locks (`FOR UPDATE`) on the due row and payment serialize concurrent claims/approvals.

### Mobile
- Master: ticks the unpaid dues of their members ("Select all unpaid" available), taps "Submit N selected", fills one form (mode, date, reference, screenshot) and sends one claim. Collections tab: Admin month overview (month switcher, collected/expected summary, paid/not-paid filter), badge for payments awaiting approval; Members/Masters see their own dues (and the Master sees assigned members read-only); General members see "My monthly dues".
- Submit payment (member) / Record payment (admin) screen, payment details with screenshot, approve / reject with reason / reverse / cancel, Payments-to-review list, Contribution settings screen.
- Screenshot selection uses `expo-image-picker` through `services/platform/imagePicker.ts`; the file is uploaded as a raw image body (D-051) and shown from the app cache after an authenticated download (D-052).

## Acceptance criteria and status
| Criterion | Status |
|---|---|
| Active member gets a ₹500 due per month, created once (idempotent) | ✔ tested |
| Full month only; amount fixed by the server; no future/advance dues | ✔ tested |
| Member claim needs admin approval; approval → PAID + one ledger IN of the full amount | ✔ tested + emulator |
| Admin can record cash on behalf of a member (confirmed at once) | ✔ tested + emulator |
| Reject (reason required) lets the member resubmit; cancel own claim | ✔ tested |
| Reversal restores balance and reopens the month; cannot reverse twice | ✔ tested |
| Duplicate/concurrent claims, approve-vs-reject races never double-post | ✔ tested |
| Screenshot visible only to owner, Admin, master; strangers get 404 | ✔ tested |
| Contribution amount change applies only to future months | ✔ tested |
| Unpaid or pending claims never count as cash | ✔ tested |
| Member claim (any mode, with or without screenshot) waits for approval | ✔ tested |
| Master submits ONE claim for several members; all-or-nothing; master cannot approve | ✔ tested + emulator |
| Admin can approve a claim they submitted themselves | ✔ tested |
| Admin approves a whole batch in one request (one ledger entry per payment, no double posting, partial batches handled) | ✔ tested + emulator |
| Screenshot picked in the app, uploaded, shown to the member and the admin | ✔ emulator (picker → claim → admin sees it) |
| Admin approve and reject (with reason) in the app | ✔ emulator |
| Scheduled generation on the 1st | ⏳ lazy generation only (deliberate, D-049); scheduled job comes with the Phase 6 jobs |

## Known limits / follow-ups
- Deactivated members keep their unpaid past dues as PENDING (no waive in v1).
- Orphaned uploads (screenshot uploaded but never claimed) are not cleaned up yet; add a cleanup job with the other scheduled jobs.
- Date inputs are typed `YYYY-MM-DD` (no date picker yet).
- Historical onboarding of existing members' past payments: use "Record payment" per month for now; a bulk import is a possible later addition.
