# Phase 6 – Financial Ledger, Reconciliation and Balance Calculations (Critical)

> **Status: complete (2026-12-03).** Built per D-082..D-085: expenses post at once, admin-managed categories, manual ledger entries, balance, 9-check reconciliation (on demand), manual immutable snapshots, mobile screens (More > Society balance). No scheduled jobs. The text below is the original plan.

**Goal:** Authoritative society balances derived from the ledger, with expenses/other transactions, reconciliation, and monthly snapshots that drive loan-availability decisions.

Ledger primitives and posting from collections/loans/payments already exist (Phases 1–5); this phase completes and proves the financial core.

## Scope

### Backend (`ledger`, `dashboard` read models)
- Opening balance entry procedure (one-time, Admin, audited).
- Expenses: create → approve (posts `EXPENSE` OUT); `OTHER_INCOME`, `OTHER_PAYMENT`, `ADJUSTMENT` endpoints with mandatory reasons.
- `CashPositionService` final form: actual cash, collections total, EMI total, disbursed total, outstanding principal, reserved, pending obligations, available cash for loans, receivables (see 03 §2).
- `GET /society/balance`, `GET /ledger` (filters/pagination).
- **Reconciliation** service + `GET /society/reconciliation` + nightly job with alarm on mismatch (03 §8).
- **Monthly snapshot**: scheduled job (1st, 00:05 IST) + manual `POST /snapshots/generate`; immutable; `GET /snapshots`.
- Disbursement guard integrated with latest snapshot / available cash.
- DB-level validation that sum-of-ledger is internally consistent (periodic check query).

### Mobile
- Society Balance screen (cash vs receivables vs reserved vs available, clearly separated).
- Expenses entry/approval; other income/payment forms.
- Snapshots list and detail (position as of date).
- Transaction History (ledger view) for Admin.

## Tasks
1. Finalize balance queries (indexed, tested against fixtures).
2. Expense and other-ledger flows.
3. Reconciliation checks + job + alerting.
4. Snapshot generator + job + advisory lock.
5. Mobile screens.
6. **Randomized end-to-end simulation test:** generate sequences of collections, loans, disbursements, payments, reversals, expenses; assert every reconciliation check passes.

## Acceptance criteria
- Cash balance equals the formula in the SRS for every test scenario.
- Outstanding loans are shown as receivables and never included in cash.
- Approved-undisbursed loans reduce *available* cash but not *actual* cash.
- Snapshot for 1st of month matches ledger at that date and is immutable; rerun doesn't alter it.
- Reconciliation reports zero discrepancies after the simulation suite.
- Disbursement that would make available cash negative is rejected.

## Risks
- Definition of "pending obligations" and "reserved" must be agreed (D10); isolate in one function.
- Historical data migration from the society's existing records needs opening balance + reconciliation sign-off by Admin.
