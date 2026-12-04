# 00 – Product Overview

## 1. Purpose
A centralized Android/iOS app to manage society members, monthly contributions, loans, EMI collections, financial balances and reporting, with an auditable transaction history. The system must always distinguish **cash actually held** from **loan amounts still receivable**.

## 2. Goals
- Single reliable record of members and all financial activity.
- Correct, reconcilable balances derived from an append-only ledger.
- Clear accountability: each loan has a beneficiary and a separate responsible master member.
- Role-based visibility enforced server-side.

## 3. Non-goals (v1)
- Multi-society UI (schema supports it via `society_id`; no society switching in app).
- Online payment gateway integration (payments are recorded by authorized users).
- Microservices (modular monolith only).
- **iOS release (deferred, D-025).** v1 ships Android only. The codebase stays cross-platform so iOS can be added later; see the iOS-readiness rules in [decision-log.md](decision-log.md).
- Accounting features beyond those listed (no GST, double-entry chart of accounts).

## 4. Users and roles

| Role | Can do |
|------|--------|
| **Admin** | Everything: settings, users, members, master assignment, collections, loans (create/approve/disburse), payments, expenses, reports, audit log |
| **Master Member** | View everything in the society (D-089); submit payment claims for their members and loans they are responsible for; record payments only if explicitly authorized (per-user flag) |
| **General Member** | View everything in the society, including every member's contributions and loans, all reports and the balance (D-089); submit their own payment claims; cannot change anything |

Authorization is enforced on the backend for every request (see 06).

## 5. Scope summary (modules)
Member management · Monthly collections · Loans · EMI & payments · Society balance/dashboard · Monthly snapshot (1st of month) · Reports · Member history · Reminders/notifications · Digital receipts · Audit log. Detailed requirements are in the SRS §5 and mapped to phases in `phases/`.

## 6. MVP acceptance criteria (from SRS §14)
1. Admin can add, update, deactivate members and assign masters.
2. Monthly ₹500 contributions recorded; pending/partial supported.
3. Loans with differing principal and EMI amounts.
4. Beneficiary and responsible master stored separately.
5. Approved loans can be disbursed and appear in the ledger.
6. EMI installments generated and tracked.
7. Payments update installment balances and loan outstanding correctly.
8. Dashboard shows actual cash and available-for-loans separately.
9. Monthly snapshot for the 1st of each month.
10. Members see only what their role permits.
11. Financial transactions cannot be silently modified or deleted.
12. Member, collection, loan and EMI reports can be generated.

## 7. Open decisions and proposed defaults
SRS §16 requires confirming these before the schema is final. Defaults below let work proceed; each is isolated behind a **society setting or policy flag** so it can change without a rewrite.

| # | Question | `[ASSUMPTION]` default | Affects |
|---|----------|------------------------|---------|
| D1 | Is ₹500 mandatory for every active member? | **Confirmed (D-044):** mandatory; amount editable by Admin, effective from a future month | Collections |
| D2 | Multi-month and partial payments? | **Decided (D-045): full month only** — no partial, combined or advance payments | Collections |
| D3 | Multiple active loans per member? | Allowed, with `max_active_loans_per_member` setting (default 1 until confirmed) | Loan validation |
| D4 | Interest? | Support `interest_rate` nullable; v1 default **interest-free** (flat EMI = principal / count); reducing-balance method implemented but disabled behind setting `interest_method` | Schedule generation |
| D5 | EMI/dates changeable mid-loan? | Only by Admin via "loan restructure" action that audits and regenerates future unpaid installments | Loans, audit |
| D6 | Master combined payment for multiple members/loans? | Supported as one *payment batch* that creates one `payments` row per loan/installment target; master may do so only if `can_record_payments` | Payments |
| D7 | Who requests/approves/disburses loans? | Request: Admin (on behalf of member) in v1; Approve and Disburse: Admin, and **approver ≠ creator** setting (default off) | Loans |
| D8 | Member visibility | General member sees own records only; no society-wide data | Authorization |
| D9 | Payment modes | **Decided (D-046):** no in-app payment; members submit a claim with a screenshot, Admin approves or records on behalf. Modes: CASH, UPI, BANK_TRANSFER, OTHER | Payments |
| D10 | Reserve before new loans | `reserved_amount` setting (fixed ₹ amount, default 0), editable by Admin, audited | Available cash |

## 8. Glossary
- **Beneficiary** – member who receives the loan.
- **Responsible master** – master member accountable for repaying the EMI.
- **Disbursement** – actual payout; the only event that reduces cash for a loan.
- **Ledger** – append-only `financial_transactions`; source of truth for all balances.
- **Reversal** – new ledger entry negating a prior one; posted entries are never edited/deleted.
- **Snapshot** – stored financial position on the 1st of a month.
