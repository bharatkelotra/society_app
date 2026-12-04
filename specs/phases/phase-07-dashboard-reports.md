# Phase 7 – Dashboard and Reports

> **Status: built, awaiting confirmation of D-086..D-088 (2026-12-03).** Dashboards (Admin/Master/Member), six reports, member history, mobile screens. Exports (CSV/PDF/async) are not wanted (D-087). The text below is the original plan.

**Goal:** Role-appropriate dashboards and the full report set, viewable in-app and exportable.

## Scope

### Backend
- `GET /dashboard` per role:
  - Admin: actual cash, total collections, EMI received (month & total), disbursements, outstanding principal, expenses, other income, reserved, available for new loans, active loans count, pending collections, overdue EMIs.
  - Master: assigned members, EMI liability (overdue/upcoming), pending contributions of assigned members.
  - General: own contributions, loans, next EMI due, outstanding.
- Member history: `GET /members/:id/transactions` with totals (contributed, loan received, repaid, outstanding) and references.
- Reports (`/reports/*`): member-wise monthly collection, loan register & outstanding, EMI paid/pending/overdue, master-wise liability, society income/expense/cash, monthly and annual financial.
- Export: CSV and PDF; large exports via async job → S3 signed URL.
- Reports computed from ledger/payments with the same services as balances (no divergent logic).

### Mobile
- Dashboard (role variants) with pull-to-refresh and clear Cash vs Receivable cards.
- Reports hub: filters (month/year/member/master), tabular views, totals row, export/share (CSV/PDF).
- Member Details history tabs completed.

## Tasks
1. Read-model queries + indexes; verify with EXPLAIN on realistic data volume.
2. Report endpoints + pagination.
3. Export pipeline.
4. Mobile dashboard and report screens.
5. Cross-check tests: report totals equal ledger/balance totals.

## Acceptance criteria
- All MVP reports (SRS §5.7) generate correct data and match reconciliation totals.
- Dashboard separates actual cash and available-for-loans.
- Masters/members only see permitted data.
- Dashboard < 1 s and reports p95 < 2 s at expected data volume.
- Exports open correctly and use ₹ and IST dates.
