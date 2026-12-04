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
| POST | /loans | `{beneficiaryMemberId, responsibleMasterMemberId?, accountCount, principalAmount, emiAmount, interestRateMonthly?, firstDueDate?, notes?}`; `Idempotency-Key` required | A |
| GET | /loans/:id | Detail incl. outstanding | A; M; G (own) |
| PUT | /loans/:id | Edit while REQUESTED | A |
| POST | /loans/:id/approve · /reject | | A |
| POST | /loans/:id/disburse | `{disbursementDate?}`; 422 `insufficient_cash`; 409 if not APPROVED / already paid out; `Idempotency-Key` required | A |
| POST | /loans/:id/restructure | `{emiAmount?, accountCount?, interestRateMonthly?, firstDueDate?, responsibleMasterMemberId?, principalAmount? (APPROVED only), reason}`; history returned in the loan detail (D-060) | A |
| GET | /settings/loans | `{interestRateMonthly, dueDay}` | A |
| PUT | /settings/loan-limit | `{amountPerAccount}` largest loan per account, null = none (D-066); `GET /settings/loans` also returns `maxPerAccount` | A |
| PUT | /settings/loan-interest | `{ratePercent}` default rate for new loans | A |
| POST | /loans/:id/cancel · /reject | `{reason}` required; cancel before disbursal only | A |
| GET | /loans/:id/foreclosure-quote?paymentDate= | Principal + interest + penalty to close the loan early, by month (**built**, D-080) | A |
| POST | /loans/:id/foreclose | Receive the settlement and close the loan: `paymentMode`, `paymentDate`, `transactionReference?`, `description` (**built**, D-080) | A |
| GET | /loans/:id/dues | Monthly dues (lazily created), with penalty so far and the open claim (**built**, D-069) | A; M; G (own) |
| GET | /loan-dues | Dues in the caller's scope; `status`, `loanId`, `overdue=true` (**built**) | A; M; G (own) |
| POST | /loans/:id/reverse-disbursement | `{reason}`; only while no payment exists; 422 `repayment_exists` (D-074) | A |
| PUT | /settings/loan-penalty | `{perAccountPerDay}` (D-072); `GET /settings/loans` returns `penaltyPerAccountPerDay` | A |

### Loan payments (built in Phase 5, D-070..D-073)
| Method | Path | Purpose | Roles |
|--------|------|---------|-------|
| POST | /loan-payments/quote | `{dueId, paymentDate, principalAmount?}` → interest, principal, penalty, total, `closesLoan` | A; M; G (own) |
| POST | /loan-payments | `{dueId, principalAmount?, paymentMode, paymentDate, transactionReference?, proofKey?, penaltyAmount?, penaltyReason?}`; Admin = confirmed at once; `Idempotency-Key` | A; M; G (own) |
| POST | /loan-payments/batch | `{dueIds[], paymentMode, paymentDate, ...}` one due per loan, minimum principal, all-or-nothing | A; M |
| POST | /loan-payments/batch/:batchId/approve | Approve a batch | A |
| GET | /loan-payments · /:id · /:id/proof | List (`status`, `loanId`, `batchId`), details, screenshot | A; M; G (scope) |
| POST | /loan-payments/:id/approve · /reject · /reverse · /cancel | Approve (optional penalty change + reason), reject/reverse `{reason}`, submitter cancels | A (cancel: submitter) |

### Ledger, expenses, other (Phase 6, built; all Admin only)
| Method | Path | Notes |
|---|---|---|
| GET | /society/balance | Cash, available for loans (= cash, D-062), loan principal outstanding (receivable), live totals by kind |
| GET | /society/reconciliation | 9 checks `{code,label,expected,actual,difference,ok}` + `ok`; on demand (D-082) |
| GET | /ledger | History: filter `type, direction, status, from, to`, paged |
| POST | /ledger/other-income · /ledger/other-payment | `{amount,date,description}`; OUT needs cash (422 `insufficient_cash`) |
| POST | /ledger/adjustments | `{amount,direction,date,description}` |
| POST | /ledger/:id/reverse | `{reason}`; manual entries only (422 `use_source_screen` otherwise); reversing income needs cash |
| GET/POST/PATCH | /expense-categories(/:id) | List, add, rename/switch off (409 `category_exists`) |
| GET/POST | /expenses | List (filter `categoryId,status,from,to`); create `{categoryId,amount,expenseDate,payee?,description,proofKey?}` posts at once |
| GET | /expenses/:id · /expenses/:id/proof | Detail, bill photo |
| POST | /expenses/:id/reverse | `{reason}` |
| POST | /snapshots/generate | `{month: YYYY-MM}` finished month only (422 `month_not_finished`); new version each run |
| GET | /snapshots · /snapshots/:id | Stored snapshots, newest first |

### Dashboard & reports (Phase 7, built: D-086..D-088)
| Method | Path | Notes | Roles |
|---|---|---|---|
| GET | /dashboard | Role-aware summary; cash and loans owed kept apart | any |
| GET | /members/:id/transactions | Member history + totals (`from`,`to` optional) | A; M (their members); G (self) |
| GET | /reports/monthly?month=YYYY-MM | Money in/out lines, expenses by category, opening/closing cash | A |
| GET | /reports/annual?year=YYYY | One row per month: opening, in, loans out, expenses, closing | A |
| GET | /reports/members?month= | Member-wise contribution and loan figures | A |
| GET | /reports/loans?status= | Loan register with repaid/owed/overdue | A |
| GET | /reports/emi?month= | Loan dues of the month: paid / pending / overdue with penalty | A |
| GET | /reports/masters | Master-wise liability (a Master sees their own row) | A; M |

### Receipts & notifications (Phase 8, built: D-091..D-095)
| Method | Path | Notes | Roles |
|---|---|---|---|
| GET | /receipts | List (`memberId, kind, status, paymentId`, paged), readable by every member | any |
| GET | /receipts/:id | One receipt: number, society, member, lines, total, mode, reference, received by, VALID/VOID | any |
| GET | /notifications | The caller's own, newest first (`unread=true`), with `unread` count | any |
| GET | /notifications/unread-count | `{unread}` for the badge | any |
| POST | /notifications/:id/read · /notifications/read-all | Mark read (404 for someone else's) | any |
| POST | /notifications/reminders/run | Run today's overdue reminders now (also runs daily 09:00 IST); repeat-safe | A |
| (none) | receipts are created by payment confirmation and voided by reversal; no create/delete endpoint | | |

### Settings, users, audit
| Method | Path | Purpose | Roles |
|--------|------|---------|-------|
| GET/PUT | /settings | Society settings | A |
| GET/POST | /users, PUT /users/:id | Users, roles, `can_record_payments`, status (**built in Phase 2**) | A |
| POST | /users/:id/reset-password | Set a new temporary password; revokes sessions (**built in Phase 2**) | A |
| GET | /audit-logs | Filter by record/actor/date | A |
| GET | /health | Liveness/readiness | public |

## Authorization rules
- Guard stack: JWT guard → role guard (`@Roles`) → **scope policy**.
- **Reading is open to every signed-in member (D-089):** all GET endpoints except `/users` (Admin only) return the whole society to any role (so the role columns marked A/M/G for reads in the tables above are superseded). Waiting payment claims are visible only to the Admin, the submitter, the member and the member's master (D-090). Every write is Admin only, except payment claims, which a member may submit for themself and a master for their members / loans they are responsible for.
- All repositories filter by `society_id` taken from the token, never the request body.
- A master's scope = members with an effective relationship **or** loans where they are `responsible_master_member_id`.

## Idempotent response example
`POST /payments` →`201 { id, status:"CONFIRMED", allocations:[{installmentId, amount}], receiptId, loan:{outstandingPrincipal} }`
