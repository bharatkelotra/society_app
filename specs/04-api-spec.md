# 04 – API Spec

Base path `/api/v1`. JSON. Auth via `Authorization: Bearer <access_token>` except `/auth/*`. Swagger at `/api/docs`.

## Conventions
- **Pagination:** `?page=1&pageSize=20` → `{ data: [], meta: { page, pageSize, total } }`. Max pageSize 100.
- **Money:** strings, e.g. `"500.00"`. **Dates:** `YYYY-MM-DD`; timestamps ISO-8601 UTC.
- **Idempotency:** `Idempotency-Key: <uuid>` REQUIRED on `POST /collections`, `POST /payments`, `POST /loans/:id/disburse`, reversals. Replay with same key + body returns the original response; same key different body → `409 idempotency_key_reuse`.
- **Errors:**
```json
{ "error": { "code": "insufficient_cash", "message": "...", "details": [{ "field": "amount", "issue": "..." }], "requestId": "..." } }
```
Status codes: 400 validation, 401 unauthenticated, 403 forbidden, 404 not found (also for out-of-scope records to avoid leaking existence), 409 conflict/idempotency/state, 422 business-rule violation.
- **Never accept totals/balances from the client.**

## Endpoints

Legend for roles: **A** Admin, **M** Master (own scope), **G** General (own scope), **M\*** only if `can_record_payments`.

### Auth
| Method | Path | Purpose | Roles |
|--------|------|---------|-------|
| POST | /auth/login | `{mobile, password}` → access + refresh tokens | public |
| POST | /auth/refresh | Rotate refresh token | public |
| POST | /auth/logout | Revoke refresh token | any |
| GET | /auth/me | Current user, roles, member link | any |
| POST | /auth/change-password | | any |

### Members
| Method | Path | Purpose | Roles |
|--------|------|---------|-------|
| GET | /members | Search/filter (`q`, `status`, `masterId`) | A; M (assigned only); G (self) |
| POST | /members | Create | A |
| GET | /members/:id | Profile + summary totals | A; M (assigned); G (self) |
| PUT | /members/:id | Update | A |
| POST | /members/:id/activate · /deactivate | Status change | A |
| PUT | /members/:id/master | Reassign master `{masterMemberId, effectiveFrom}` | A |
| GET | /members/:id/transactions | History (contributions, loans, EMIs, receipts) | A; M; G (self) |
| GET | /masters | Masters + associated members | A; M (self) |

### Collections (built in Phase 3)
| Method | Path | Purpose | Roles |
|--------|------|---------|-------|
| GET | /collections?month=YYYY-MM | Dues of a month + summary (lazy generation; months after the current one → 422) | A (all); M (self + assigned); G (self) |
| GET | /members/:id/collections?months=12 | One member's dues, most recent months | A; M (assigned); G (self) |
| POST | /collections/generate | Create the month's due rows (idempotent) | A |
| GET | /settings/collections | Current amount, due day, rate history | A |
| PUT | /settings/contribution-rate | `{amount, effectiveFrom}` — future month only | A |
| PUT | /settings/due-day | `{day: 1-28}` (last date to pay; default 10) | A |
| PUT | /settings/penalty | `{perDay}` late penalty ₹ per member per day (D-056) | A |
| POST | /payments/quote | `{collectionIds[], paymentDate}` → contribution, penalty, total per due (D-056) | A, M, member (own) |
| POST | /uploads/payment-proof | raw image body, `Content-Type: image/jpeg|png|webp`, ≤ 5 MB (D-051) → `{proofKey}` | any |
| POST | /payments | Submit a claim for ONE due month `{collectionId, paymentMode, paymentDate, transactionReference?, proofKey?}`; screenshot optional for every mode; amount set by server; **a member claim always waits for approval, an Admin record is confirmed at once**; `Idempotency-Key` required | A; M/G for own dues |
| POST | /payments/batch | **One claim for many dues** `{collectionIds[1..100], paymentMode, paymentDate, transactionReference?, proofKey?}` → `{batchId, count, totalAmount, payments[]}`. Master: dues of assigned members and own, all pending Admin approval. Admin: recorded and confirmed at once. All-or-nothing; `Idempotency-Key` required (D-053) | M (assigned members); A |
| POST | /payments/:id/approve | body `{penaltyAmount?, penaltyReason?}`: Admin may change the calculated penalty (reason required when it differs; D-056) | A |
| POST | /payments/batch/:batchId/approve | Approve all still-waiting payments of a batch in one transaction (all-or-nothing, idempotent, Admin only; D-054) | A |
| GET | /payments?status=&memberId=&batchId= | List (approval queue = `status=PENDING_APPROVAL`) | A; M (scope); G (self) |
| GET | /payments/:id · /payments/:id/proof | Details · screenshot (authenticated) | A; owner; master of the member |
| POST | /payments/:id/approve · /reject{reason} · /reverse{reason} | Review / correct (`Idempotency-Key` required) | A |
| POST | /payments/:id/cancel | Withdraw own pending claim | submitter |

### Loans
| Method | Path | Purpose | Roles |
|--------|------|---------|-------|
| GET | /loans | List in the caller's scope (`status`, `memberId`, `page`, `pageSize`) | A; M (their members', own, responsible for); G (own) |
| GET | /loans/cash-position | `{availableCash}` = ledger balance (D-062) | A |
| POST | /loans | `{beneficiaryMemberId, responsibleMasterMemberId?, principalAmount, emiAmount, interestRateMonthly?, firstDueDate?, notes?}`; `Idempotency-Key` required | A |
| GET | /loans/:id | Detail incl. outstanding | A; M; G (own) |
| PUT | /loans/:id | Edit while REQUESTED | A |
| POST | /loans/:id/approve · /reject | | A |
| POST | /loans/:id/disburse | `{disbursementDate?}`; 422 `insufficient_cash`; 409 if not APPROVED / already paid out; `Idempotency-Key` required | A |
| POST | /loans/:id/restructure | `{emiAmount?, interestRateMonthly?, firstDueDate?, responsibleMasterMemberId?, principalAmount? (APPROVED only), reason}`; history returned in the loan detail (D-060) | A |
| GET | /settings/loans | `{interestRateMonthly, dueDay}` | A |
| PUT | /settings/loan-interest | `{ratePercent}` default rate for new loans | A |
| POST | /loans/:id/cancel · /reject | `{reason}` required; cancel before disbursal only | A |
| GET | /loans/:id/installments | EMI schedule | A; M; G (own) |

### Payments
| Method | Path | Purpose | Roles |
|--------|------|---------|-------|
| POST | /payments | EMI payment `{loanId, amount, paymentDate, mode, reference}`; server allocates | A; M* |
| GET | /payments | List/filter | A; M; G (own) |
| GET | /payments/:id | Detail | A; M; G (own) |
| POST | /payments/:id/reverse | `{reason}` | A |

### Ledger, expenses, other
| Method | Path | Purpose | Roles |
|--------|------|---------|-------|
| GET | /ledger | Transactions (filter by type/date) | A |
| POST | /expenses | Create expense | A |
| POST | /expenses/:id/approve | Posts ledger entry | A |
| GET | /society/opening-balance | `{amount, asOfDate, cashBalance, history[]}` (D-064) | A |
| PUT | /society/opening-balance | `{amount, asOfDate?, reason?}` set or correct the starting cash; reverses the old entry, reason required when replacing, 422 `insufficient_cash` if cash would go negative (**built**) | A |
| POST | /ledger/other-income · /other-payment | Record | A |
| POST | /ledger/adjustments | Authorized adjustment w/ reason | A |
| GET | /society/balance | Cash, receivables, reserved, available | A |
| GET | /society/reconciliation | Reconciliation result | A |
| POST | /snapshots/generate | Manual snapshot `{date}` | A |
| GET | /snapshots, /snapshots/:id | Stored snapshots | A |

### Dashboard & reports
| Method | Path | Purpose | Roles |
|--------|------|---------|-------|
| GET | /dashboard | Role-appropriate summary (Admin: society; M: assigned liabilities; G: personal) | any |
| GET | /reports/monthly | `?month=`/`?year=`; income, expense, cash | A |
| GET | /reports/members | Member-wise collection, loan outstanding, EMI status | A |
| GET | /reports/loans | Loan register & outstanding | A |
| GET | /reports/emi | Paid/pending/overdue | A |
| GET | /reports/masters | Master-wise liability | A; M (self) |
| GET | /reports/*/export | `format=csv\|pdf` (async if large) | A |

### Receipts & notifications
| Method | Path | Purpose | Roles |
|--------|------|---------|-------|
| GET | /receipts/:id | Metadata + signed S3 URL (short-lived) | A; owner |
| POST | /receipts/:id/regenerate | Rebuild file | A |
| GET | /notifications | History, `unread=true` | any (own) |
| POST | /notifications/:id/read | | any |
| POST | /devices | Register push token | any |

### Settings, users, audit
| Method | Path | Purpose | Roles |
|--------|------|---------|-------|
| GET/PUT | /settings | Society settings | A |
| GET/POST | /users, PUT /users/:id | Users, roles, `can_record_payments`, status (**built in Phase 2**) | A |
| POST | /users/:id/reset-password | Set a new temporary password; revokes sessions (**built in Phase 2**) | A |
| GET | /audit-logs | Filter by record/actor/date | A |
| GET | /health | Liveness/readiness | public |

## Authorization rules
- Guard stack: JWT guard → role guard (`@Roles`) → **scope policy** (resource ownership: member self, master→assigned members, society match).
- All repositories filter by `society_id` taken from the token, never the request body.
- A master's scope = members with an effective relationship **or** loans where they are `responsible_master_member_id`.

## Idempotent response example
`POST /payments` →`201 { id, status:"CONFIRMED", allocations:[{installmentId, amount}], receiptId, loan:{outstandingPrincipal} }`
