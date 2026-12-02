# Phase 4 – Loan Creation, Approval and Disbursement

**Goal:** Admin can create loans with member-specific principal/EMI, approve them, and disburse them with correct ledger impact.

**Gate:** Decisions D3, D4, D5, D7, D10 confirmed or defaults accepted. **Done 2026-12-02: confirmed as D-058…D-062 (see decision log); the loan model changed: 1%/month interest on the remaining principal, EMI = minimum monthly principal, multiple loans, Admin-only, no reserved cash.**

**Status: built and verified (2026-12-02).** Differences from the original text below: no max-active-loans or separate-approver settings; `interest_rate_monthly` replaces the nullable `interest_rate`; reserved/pending-obligation logic removed (cash check = ledger balance ≥ principal, under a society-wide advisory lock); edit-while-REQUESTED has no mobile screen (reject and re-create, or approve then restructure); reversal of a disbursement is moved to Phase 5. Mobile: Loans tab (list + filters + New loan), New loan, Loan details (approve/reject/cancel/disburse with cash shown), Restructure, loan-interest setting.

## Scope

### Data
`loans` (status lifecycle, separate approved/disbursed fields), settings: max active loans, interest method, reserved amount, require separate approver.

### Backend (`loans` module)
- `POST /loans` (request/create) with validation: beneficiary active, master exists and ≠ beneficiary, principal/EMI/count rules, active-loan limit.
- `PUT /loans/:id` while REQUESTED; `reject`, `cancel`.
- `POST /loans/:id/approve` – Admin; records approver/time; optional approver ≠ requester.
- `POST /loans/:id/disburse` – only APPROVED; **inside one transaction**: lock loan, compute available cash (from ledger), reject if insufficient (`insufficient_cash`), post `LOAN_DISBURSEMENT` OUT, set `disbursement_date`, status DISBURSED, trigger installment generation (Phase 5 service; stub here or implemented together), write audit; idempotency required.
- `POST /loans/:id/restructure` – post-approval change, audited (full regeneration of future installments completed in Phase 5).
- Loan number generation (`L-2026-0001`).
- Read endpoints with scope: Admin all; master assigned; member own.
- Approved-but-undisbursed principal counted as a pending obligation for available-cash.

### Mobile
- Loans list with status filters; Create Loan form (beneficiary picker, master picker defaulting from member's current master but editable, principal, EMI, count, first due date, interest if enabled).
- Loan Details with status timeline and Approve / Disburse actions with confirmation and cash-check feedback.

## Tasks
1. Migrations and state machine (explicit allowed transitions, tested).
2. Validation rules + settings.
3. Approve/disburse transaction + available-cash check (shared `CashPositionService` used also in Phase 6).
4. Controllers, scope policies, OpenAPI.
5. Mobile screens.

## Acceptance criteria
- Loans with different principal and EMI can be created; beneficiary and responsible master stored separately.
- Disburse blocked unless APPROVED; approval does not change cash; disbursement reduces cash by principal and creates a ledger entry.
- Disbursement exceeding available cash is rejected; double-click/retry doesn't double-disburse.
- Invalid transitions return 409/422.
- Changes are audited.

## Tests
State machine; insufficient cash; concurrent disburse of two loans competing for the same cash (only one succeeds if funds only cover one); authorization (master/general cannot approve/disburse).

## Risks
- Interest policy unresolved → keep behind setting; ship interest-free first.
