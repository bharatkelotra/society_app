# 02 – Data Model

General rules (SRS §9):
- UUID PKs; every society-owned table has `society_id` (FK, indexed); all queries are scoped by it.
- Money: `NUMERIC(14,2)`, currency `INR` (`societies.currency`).
- Timestamps `timestamptz` UTC (`created_at`, `updated_at`); business dates are `date`.
- No hard deletes for anything linked to financial history; use `status`/soft deactivation.
- Enums as Postgres enums or `CHECK` constraints.

## Tables

### societies
`id, name, timezone (default 'Asia/Kolkata'), currency ('INR'), status, created_at`
Settings are held in `society_settings` (key/value or typed columns, effective-dated where noted):
`monthly_contribution_amount` (effective-dated), `collection_due_day`, `reserved_amount`, `max_active_loans_per_member`, `interest_method`, `allow_partial_payments`, `allow_advance_payments`, `accepted_payment_modes`, `require_separate_approver`.

### users
`id, society_id, mobile_number (unique per society), password_hash, member_id (nullable FK), status, can_record_payments (bool), last_login_at`

### roles / user_roles
`roles(id, code: ADMIN|MASTER_MEMBER|GENERAL_MEMBER)`; `user_roles(user_id, role_id)`. Seed the three roles. A user can hold multiple roles (e.g. a member who is also admin).

### members
`id, society_id, member_code (unique per society), name, mobile_number, master_member_id (nullable FK members — denormalized current master), joining_date, status (ACTIVE|INACTIVE), created_at, updated_at`
- CHECK `master_member_id <> id`.
- "Master member" status: a member is a master if referenced as a master; add `is_master boolean` for clarity.

### member_relationships
`id, society_id, member_id, master_member_id, effective_from, effective_to (nullable), created_by`
- CHECK `member_id <> master_member_id`.
- `effective_from` inclusive, `effective_to` exclusive (D-038). At most one open row per member via partial unique index `WHERE effective_to IS NULL` (replaces the earlier `btree_gist` exclusion-constraint idea). Rows can only be closed, never altered or deleted (trigger).
- Also: `members.is_master`, UNIQUE `(society_id, mobile_number)`, `users.member_id` UNIQUE with FK `ON DELETE RESTRICT`.
- `members.master_member_id` is kept in sync with the open row (service layer, same transaction).

### contribution_rates
`id, society_id, effective_from (first of month), amount, created_by, created_at` UNIQUE `(society_id, effective_from)`. The latest row with `effective_from <= month` applies (D-044).

### monthly_collections
`id, society_id, member_id, collection_month (first of month), due_date, expected_amount, paid_amount, status (PENDING|PAID), paid_at, created_at`
- UNIQUE `(society_id, member_id, collection_month)`; CHECK paid is 0 (PENDING) or equals expected (PAID) — full month only (D-045).
- `paid_amount/status` cache the confirmed payment; the ledger is the truth.

### loans
`id, society_id, loan_number (unique per society), beneficiary_member_id, responsible_master_member_id, principal_amount, emi_amount, total_installments, interest_rate (nullable), loan_date, first_due_date, disbursement_date (nullable), status (REQUESTED|APPROVED|REJECTED|DISBURSED|CLOSED|CANCELLED), requested_by, approved_by, approved_at, disbursed_by, created_at, updated_at`
- CHECK `principal_amount > 0`, `emi_amount > 0`.
- `account_count INT NOT NULL DEFAULT 1 CHECK (>= 1)`: member accounts the loan is taken on (D-066); drives the loan limit and the Phase 5 late penalty (D-067).
- Approval and disbursement are separate columns/events.
- Beneficiary and responsible master are separate fields, but may point to the same member when a master borrows (D-068).
- Built (Phase 4): `interest_rate_monthly NUMERIC(5,2)` (percent per month of the remaining principal, D-059; replaces the nullable `interest_rate`), `total_installments` = ceil(principal / emi) at the minimum EMI, `notes`, `rejection_reason`, `cancellation_reason`, `disbursed_at`, `disbursement_ledger_transaction_id` (unique). CHECKs: principal > 0; `0 < emi ≤ principal`; rate 0–100; installments > 0; master ≠ beneficiary; DISBURSED/CLOSED need date + ledger entry + disburser; approved states need approver; REJECTED/CANCELLED need a reason.

### loan_restructures (append-only)
`id, society_id, loan_id, reason, changes (JSON {field:{from,to}}), changed_by, created_at` — history of terms changed after approval (D-060); trigger forbids UPDATE/DELETE.

### loan_installments
`id, society_id, loan_id, installment_number, due_date, due_amount, principal_due, interest_due, paid_amount, remaining_amount, status (PENDING|PARTIAL|PAID|OVERDUE), paid_at`
- UNIQUE `(loan_id, installment_number)`.
- CHECK `paid_amount >= 0`, `paid_amount <= due_amount` (advance payments are allocated to future installments, never exceed).
- `OVERDUE` is derived/maintained by job; computed from `due_date < today and remaining > 0`.

### payments
`id, society_id, member_id, payment_type (COLLECTION|EMI), collection_id, amount, payment_date, payment_mode (CASH|UPI|BANK_TRANSFER|OTHER), transaction_reference, proof_key, status (PENDING_APPROVAL|CONFIRMED|REJECTED|CANCELLED|REVERSED), submitted_by, recorded_by_admin, reviewed_by, reviewed_at, rejection_reason, reversal_reason, ledger_transaction_id (unique), created_at, updated_at`
- CHECK amount > 0; a COLLECTION payment needs `collection_id`; a CONFIRMED payment needs `ledger_transaction_id`.
- Partial UNIQUE index on `collection_id` WHERE status IN (PENDING_APPROVAL, CONFIRMED): one open-or-confirmed payment per due month.
- EMI columns (loan/installment) are added in Phase 5. Screenshots are files on the server (`proof_key` → `UPLOADS_DIR/proofs/<society>/<user>/<uuid>.<ext>`).

### financial_transactions (append-only ledger)
`id, society_id, transaction_type, direction (IN|OUT), amount, transaction_date, reference_type, reference_id, description, created_by, status (POSTED|REVERSED), reversal_of_transaction_id (nullable), created_at`
- `transaction_type`: `OPENING_BALANCE, COLLECTION, EMI_RECEIPT, OTHER_INCOME, LOAN_DISBURSEMENT, EXPENSE, OTHER_PAYMENT, ADJUSTMENT, REVERSAL`.
- For EMI receipts store principal/interest split in two lines or in `principal_amount`/`interest_amount` columns `[ASSUMPTION: columns]` so principal-repaid is queryable.
- amount always positive; `direction` signals effect on cash. Reversals have the opposite direction and `reversal_of_transaction_id` set.
- **Enforcement:** DB trigger rejects `UPDATE` (except permitted status flip POSTED→REVERSED) and all `DELETE`; app DB role has no `DELETE`/`UPDATE` privilege on this table beyond that.
- UNIQUE `reversal_of_transaction_id` (a transaction can be reversed once).

### expense_categories (D-084)
`id, society_id, name, active, created_at`. UNIQUE `(society_id, lower(name))`; never deleted.

### expenses (D-083)
`id, society_id, category_id, amount, expense_date, payee, description, proof_key, status (POSTED|REVERSED), ledger_transaction_id (unique), created_by, reversal_reason, reversed_by, created_at`. Posts `EXPENSE` OUT at creation (no approval step); reversal posts a ledger reversal.

### monthly_snapshots (D-082)
`id, society_id, snapshot_month (1st), version, period_start, period_end, opening_cash, collections_received, penalties_received, emi_principal_received, emi_interest_received, other_income, loans_disbursed, expenses_paid, other_payments, opening_balance_entries, adjustments_net, reversals_net, closing_cash, outstanding_principal, generated_by, created_at`.
- UNIQUE `(society_id, snapshot_month, version)`; UPDATE/DELETE/TRUNCATE blocked by trigger; CHECK `closing_cash = opening + movements`. Re-running a month adds a new version.

### receipts (D-091)
`id, society_id, receipt_number (unique per society, `R-YYYY-NNNNNN`), kind (CONTRIBUTION|LOAN_PAYMENT), payment_id (payments.id or loan_payments.id; UNIQUE with kind), member_id/name/code (snapshot), title, lines (JSON [{label, amount}]), total_amount, payment_date, payment_mode, transaction_reference, received_by, status (VALID|VOID), void_reason, voided_at, created_at`. Created in the confirming transaction; a trigger allows only VALID → VOID. `receipt_counters(society_id, year, last_no)` is the row-locked counter.

### notifications (D-093)
`id, society_id, user_id, type, title, message, related_type, related_id, dedupe_key (UNIQUE with user_id), read_at, created_at`.

### device_tokens (Phase 8)
`id, user_id, token, platform, last_seen_at`

### audit_logs
`id, society_id, actor_user_id, action, record_type, record_id, before (jsonb), after (jsonb), ip, user_agent, created_at`
- Append-only, same enforcement as the ledger.

### idempotency_keys
`id, society_id, key, endpoint, request_hash, response_status, response_body, created_at` UNIQUE `(society_id, key, endpoint)`.

### refresh_tokens
`id, user_id, token_hash, expires_at, revoked_at, device_info`

## Index checklist
`society_id` on every table; `members(master_member_id)`, `members(member_code)`; `monthly_collections(member_id, collection_month)`; `loans(beneficiary_member_id)`, `loans(responsible_master_member_id)`, `loans(status)`; `loan_installments(loan_id)`, `loan_installments(due_date, status)`; `payments(member_id, payment_date)`, `payments(loan_id)`; `financial_transactions(transaction_date)`, `(reference_type, reference_id)`; `audit_logs(record_type, record_id)`, `(created_at)`; `notifications(recipient_user_id, read_at)`.

## Migration order
1. societies, settings, roles, users, user_roles, refresh_tokens
2. members, member_relationships
3. financial_transactions, audit_logs, idempotency_keys (+ triggers) — **early, used by everything**
4. monthly_collections, payments
5. loans, loan_installments
6. expenses, monthly_snapshots
7. receipts, notifications, device_tokens

### Phase 5 additions (D-069..D-075)
- `loans.outstanding_principal NUMERIC(14,2)` (0 ≤ x ≤ principal; set at disbursement, reduced by confirmed payments), `loans.closed_at`.
- **loan_dues** `id, society_id, loan_id, due_month (1st), due_date, opening_principal, interest_due, principal_due, account_count, status (PENDING|PAID|CANCELLED), principal_paid, interest_paid, penalty_paid, paid_at, cancelled_by_payment_id, created_at`; unique `(loan_id, due_month)`; CHECKs `ld_first_of_month`, `ld_amounts`, `ld_accounts`, `ld_paid_has_amounts`, `ld_pending_nothing_paid`. Replaces the planned `loan_installments`: dues are monthly, interest-bearing and recalculated, not a fixed schedule.
- **loan_payments** (separate from contribution `payments`) `id, society_id, loan_id, due_id, member_id, responsible_master_member_id, principal_amount, interest_amount, payment_date, payment_mode, transaction_reference, proof_key, status, submitted_by, recorded_by_admin, batch_id, reviewed_by/at, rejection_reason, reversal_reason, ledger_transaction_id, penalty_computed, penalty_amount, penalty_reason, penalty_adjusted_by, penalty_ledger_transaction_id, created_at, updated_at`; partial unique index one PENDING_APPROVAL/CONFIRMED payment per due; CHECK confirmed ⇒ ledger entry.

