# Phase 5 – Loan Dues and Payments

> **Status: complete (2026-12-03).** Built for the confirmed loan model (D-059, D-067, D-069..D-075), not the fixed-schedule model described below, which is kept only as the original plan. See the Phase 5 entry in `development-log.md`.

**Goal:** Generate and store installment schedules, accept EMI payments (full/partial/advance/late), update balances, and support reversals.

## Scope

### Data
`loan_installments`, `payments` (EMI type linked to loan/installment/master).

### Backend
- **Schedule generator** (pure, decimal-based; see 03 §4): interest-free flat plus optional reducing-balance; last-installment rounding; invariant Σprincipal_due = principal. Generated at disbursement; regenerated for unpaid installments on restructure.
- `GET /loans/:id/installments`.
- `POST /payments` (EMI): allocate oldest-first, interest then principal; reject over-payment; update installments, loan outstanding, auto-close loan when fully paid; ledger `EMI_RECEIPT` with principal/interest split; audit; idempotency; row locks. Record `responsible_master_id`.
- `dryRun=true` to preview allocation.
- Master combined payment across loans (D6) via batch of payments.
- `POST /payments/:id/reverse` – reversal ledger entry, roll back installment and loan state, audit, reason required, idempotent.
- Overdue job: marks installments OVERDUE daily; computes days overdue.
- Loan summary fields: total paid, overdue installments, remaining principal, next due.

### Mobile
- Loan Details: EMI schedule table with status chips; summary (paid, overdue, remaining principal).
- EMI payment screen: select loan/installment context, amount, mode, date, reference, preview, confirm.
- Master view of assigned EMI liabilities (overdue vs. upcoming).
- Payment detail with reverse action (Admin).

## Tasks
1. Schedule generator + property tests.
2. Allocation engine (shared logic with collections where possible) + tests.
3. Payment transaction + ledger + loan closing.
4. Reversal flow.
5. Overdue job.
6. API + mobile screens.

## Acceptance criteria
- Disbursed loan has a stored schedule; amounts sum to principal exactly.
- Full, partial, advance, late payments update installments correctly and show correct remaining principal.
- Every EMI payment links loan, installment and responsible master.
- Over-payment rejected; duplicate/concurrent requests don't double-apply.
- Reversal restores installment/loan state and ledger nets to zero; original record stays visible.
- Loan CLOSED when last installment paid.

## Tests
Schedule property tests (random principal/emi/n); allocation table; concurrency on same installment; reversal round-trip equals pre-payment state; overdue job.

## Inputs received (2026-12-02)
- **Loan late penalty (D-067):** ₹10 per account per day (loan `account_count` × ₹10) from the 11th until the month's due is paid; no cap; Admin can adjust at approval with a reason; the ₹10 is a setting. Gate for this item is cleared.
- **Existing loans at go-live (D-065)** are still to be entered here, with the opening balance (D-064, built) already covering their cash.
