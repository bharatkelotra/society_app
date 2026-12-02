# 03 – Financial Rules

This is the most critical spec. Everything money-related must conform to it.

## 1. Ledger model
- `financial_transactions` is **append-only**. One row per cash movement.
- Every movement (collection, EMI, disbursement, expense, other income/payment, adjustment) MUST produce a ledger row in the same DB transaction as the business record.
- `direction`: `IN` increases cash; `OUT` decreases cash. `amount` is always > 0.

| transaction_type | direction | Created when |
|------------------|-----------|--------------|
| OPENING_BALANCE | IN | Society's starting cash; the Admin can correct it later: the old entry is reversed and a new one posted (D-064) |
| COLLECTION | IN | Collection payment confirmed |
| EMI_RECEIPT | IN | EMI payment confirmed |
| OTHER_INCOME | IN | Admin records other income |
| LOAN_DISBURSEMENT | OUT | Loan disbursed (not on approval) |
| EXPENSE | OUT | Expense approved |
| OTHER_PAYMENT | OUT | Admin records other outflow |
| ADJUSTMENT | IN/OUT | Authorized correction |
| REVERSAL | opposite of original | Reversing a posted entry |

## 2. Formulas (all computed server-side from the ledger)

```
Actual Cash Balance      = SUM(IN) − SUM(OUT)   over POSTED, non-reversed entries
                         = Opening + Collections + EMI Received + Other Income
                           − Disbursements − Expenses − Other Payments

Outstanding Loan Principal = Σ disbursed principal − Σ principal repaid   (ledger/loan based)

Available Cash for New Loans = Actual Cash − Reserved Amount − Pending Financial Obligations

Master EMI Liability     = Σ remaining_amount of unpaid installments of loans
                           where responsible_master_member_id = master
                           (reported as overdue vs. upcoming separately)
```

Reversal handling: a reversed original and its reversal entry net to zero; queries sum all entries by direction (the reversal is itself an entry), so no special-casing is needed.

**Pending Financial Obligations** `[ASSUMPTION]` = sum of approved expenses not yet paid + approved-but-undisbursed loan principal (so reserved loan amounts aren't distributed twice). Reserved Amount = society setting.

Safeguards:
- Outstanding loans are receivables, never cash.
- Approved but undisbursed loans are not "disbursed".
- Unpaid contributions are never cash.
- Only disbursement reduces cash for a loan.
- Disbursement MUST be rejected if `amount > available cash` (checked inside the transaction after locking).

## 3. Collections (updated by D-044…D-049)
- **Due rows:** one per ACTIVE member per month, created lazily (idempotent) up to the current month only. Expected amount = the contribution rate effective for that month (`contribution_rates`, effective-dated); due date = the last date to pay = society due day (default **10th**, D-056). A rate change applies only to months after the current one.
- **Full month only (D-045):** one payment pays exactly one month, for exactly the expected amount. No partial, combined or advance payments. The amount is set by the server; a month is either `PENDING` (paid 0) or `PAID` (paid = expected), enforced by DB CHECK constraints.
- **No in-app payment (D-046):** money is paid outside the app. A **member submits a claim** (mode, optional reference, date, optional screenshot; D-050). The **Admin approves or rejects** (rejection reason required) or **records a payment on behalf** of a member (confirmed immediately). Only CONFIRMED payments are cash.
- **Ledger:** confirming a payment posts exactly one `COLLECTION` IN entry for the full amount, dated the payment date, in the same DB transaction as the payment status change, the due-row update and the audit row. Pending, rejected and cancelled claims have no ledger entry.
- **Late penalty (D-056):** penalty = `penalty_per_day` (default ₹10.00, per member) × days from the day after the due date up to and including the payment date (paid on the 10th or earlier = 0; paid on the 11th = 1 day). Pending dues show the penalty accrued to today. Total payable = contribution + penalty. Confirming posts a `COLLECTION` entry and, if penalty > 0, a separate `PENALTY` IN entry; reversing reverses both. **Admin adjustment:** when approving or recording, the Admin may set a different penalty (e.g. 0 for a member who paid on time but forgot to report); a reason (≥3 chars) is mandatory when it differs from the calculated value and the change is audited (`payment.penalty_adjust`). `POST /payments/quote` returns the amounts for a payment date.
- **Duplicates:** a partial unique index allows at most one open (pending) or confirmed payment per due month; row locks serialize concurrent claims, approvals and reversals; `Idempotency-Key` is required on submit/approve/reject/reverse.
- **Review rules (D-053):** only the Admin role approves/rejects/records/reverses, including claims the Admin submitted themselves; Masters and members have no approval permission; only the submitter can cancel a pending claim. A **Master submits one batch claim** for several of their members' dues in a single request (one payment per due month, linked by a batch id, all-or-nothing); every payment in it waits for the Admin.
- **Corrections:** a confirmed payment is reversed (reason required) → ledger `REVERSAL`, payment `REVERSED`, month back to `PENDING`; nothing is deleted.
- **Arrears** are simply earlier months still `PENDING`; they are never counted as cash.

## 4. Loans
**Model (D-058…D-063):** interest is **1% per month of the remaining (outstanding) principal** (monthly rate, `loan_interest_rate_monthly`, copied onto each loan); the **EMI is the minimum principal to repay each month** (not a fixed total instalment) — the member pays that month's interest plus at least the EMI and may pay more principal, which lowers later interest. A member may have several loans at once. A late penalty applies if not paid by the 10th of the month — **calculation to be supplied by the user (Phase 5 gate)**.

Lifecycle: `REQUESTED → APPROVED → DISBURSED → CLOSED` (or `REJECTED` / `CANCELLED` before disbursal). Explicit state machine; any other move is 409 `invalid_transition`.
- **Roles (D-061):** only the Admin creates, edits, approves, rejects, cancels, disburses and restructures. Scope for reading: Admin all; Master their members' loans, their own and loans they are responsible for; member own.
- **Create:** beneficiary ACTIVE; responsible master defaults to the beneficiary's current master and must be an ACTIVE master ≠ beneficiary (a master without a master must be given one); `emi ≤ principal`; rate defaults to the society setting (0–100, 2 dp); optional first due date (must be after the loan date). Expected instalments at the minimum EMI = `ceil(principal / emi)`. Loan number `L-YYYY-NNNN`.
- **Edit** only while REQUESTED.
- **Approve:** does not move money (D-062).
- **Disburse:** only from APPROVED, inside one transaction: society-wide cash lock → lock the loan row → require `cash balance ≥ principal` (422 `insufficient_cash`, no reserved amount) → post `LOAN_DISBURSEMENT` OUT dated the disbursement date (default today, not in the future) → set `disbursement_date`, `disbursed_by`, ledger link; first due date = the 10th (`loan_due_day`) of the month after disbursement unless the Admin set one (must be after the disbursement date). A repeat or concurrent disburse gets 409, so money leaves once.
- **Restructure (D-060):** APPROVED or DISBURSED only; EMI, interest rate, first due date, responsible master (principal only while APPROVED); mandatory reason; kept in the append-only `loan_restructures` history and audited; paid history never touched; Phase 5 regenerates the unpaid dues from the new terms.
- **Close:** automatically when the principal is fully repaid (Phase 5).
- **Reversal of a disbursement** (spec §6) is built in Phase 5 together with the "no EMI paid yet" check.

### Monthly dues (built in Phase 5)
Inputs: outstanding principal at the start of the month, the loan's monthly rate, the EMI.
- `interest_due = ROUND(outstanding × rate / 100, 2)` (half-up, decimals).
- `minimum_principal_due = min(EMI, outstanding)`; the member may pay more principal.
- Due on the 10th (`loan_due_day`); the late penalty rule will be added when the user provides it.
- Invariant: `Σ principal paid ≤ principal`; the loan closes when outstanding principal reaches 0.

## 5. Payments & allocation (EMI)
- Allocation order for an EMI payment of amount A on a loan: oldest unpaid installment first; within an installment, **interest first, then principal** `[ASSUMPTION]`.
- Partial: installment becomes `PARTIAL`. Advance: pay future installments in order if `allow_advance_payments`. Late: allowed; flagged by `payment_date > due_date` (no penalty in v1).
- A payment cannot exceed total remaining on the loan.
- Each payment row stores `loan_id`, `installment_id`, `responsible_master_id` (copied from the loan at the time).
- Ledger: EMI_RECEIPT IN for the amount, with principal/interest split recorded.
- Counted only when `status = CONFIRMED` (recorded by an authorized user). v1: recording = confirming.
- Whole operation is one DB transaction with row locks on the loan and its installments; idempotency key required.

## 6. Corrections
- Never update or delete posted money records.
- **Reversal:** `POST /payments/:id/reverse` (Admin, reason required) → payment `REVERSED`, ledger REVERSAL entry, installment/collection balances rolled back, loan status recomputed, receipt marked void, audit entry. Reversal of a disbursement allowed only if no EMI has been paid.
- **Adjustment:** ADJUSTMENT ledger entry with reason for non-payment corrections.

## 7. Monthly snapshot (1st of month)
Generated by scheduled job (00:05 IST) and manually by Admin. Captures, for the period ending the previous day:
`opening_cash` (= previous closing), `collection_received`, `emi_received`, `other_income`, `loan_disbursed`, `expenses`, `reserved_amount`, `pending_obligations`, `available_cash`, `max_loan_available`.
- Stored immutably; unique per society + date; re-run is a no-op (or creates a new version).
- Disbursement beyond `max_loan_available` of the latest snapshot's approved funds is rejected; Admin approval is mandatory per loan.
- Check: `opening_cash + receipts − outflows = closing`, and closing = ledger balance at that date.

## 8. Reconciliation
A `ReconciliationService` verifies:
1. Ledger balance == Σ per-type totals.
2. Σ confirmed collection payments == Σ COLLECTION ledger IN (net of reversals).
3. Σ confirmed EMI payments == Σ EMI_RECEIPT.
4. Σ loan disbursements == Σ DISBURSED principal.
5. Installment `paid_amount` totals == payments allocated.
6. Outstanding principal == disbursed − principal repaid.
Exposed to Admin (`GET /society/reconciliation`) and run nightly with alarms on mismatch.

## 9. Rounding and types
- Decimal arithmetic only; round half-up to 2 dp; do rounding at the installment level, never on totals.
- API money as strings.

## 10. Test cases (must exist)
Schedule sums to principal for many (principal, emi, n) combos; partial/advance/late allocation; multi-month collection; duplicate idempotent replay returns same response; concurrent payments on same installment don't over-pay; disbursement with insufficient cash fails; reversal restores balances exactly; snapshot equals ledger at date.
