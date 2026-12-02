# Phase 9 – Audit History, Permissions and Security Testing

**Goal:** Make accountability visible and verify the system resists misuse.

## Scope

### Audit
- Verify coverage: every create/update/approve/reject/disburse/reverse/cancel on financial records, loan term changes, master reassignment, settings, roles/permissions has an audit row with actor, timestamp, action, record, before/after.
- `GET /audit-logs` with filters (record type/id, actor, action, date) and pagination; Admin only.
- Mobile Audit History screen with diff view of before/after.
- Tamper resistance review: triggers, DB privileges, no code path with UPDATE/DELETE on ledger/audit; test that attempts fail.

### Permissions
- Finalize permission matrix per endpoint (generate table from decorators and compare to spec).
- Finalize `can_record_payments` and any "authorized to view" exceptions (D8).
- Confirm 404-vs-403 behavior to avoid leaking resource existence.
- Optional Postgres RLS on `society_id`.

### Security testing & hardening
- Automated authorization matrix (role × endpoint × in/out of scope) in CI.
- IDOR tests across members/loans/payments/receipts.
- Auth: brute-force limits, refresh rotation/reuse detection, token tampering, password policy.
- Input fuzzing on money/date fields; SQL injection review (Prisma parameterization; check raw queries).
- Concurrency/chaos: double-submit, parallel pay/reverse, disbursement races, job overlap.
- Dependency & container scans; secret scan; npm audit; fix criticals.
- Mobile: no sensitive data in logs, secure storage, certificate/HTTPS only, screenshot protection optional, jailbreak detection optional.
- Rate limits and WAF rules tuned.
- Privacy: masking in logs, retention policy document, data export procedure.
- Performance/load test of critical endpoints at 10× expected load.

## Tasks
1. Audit coverage test (enumerate mutating endpoints; assert audit row).
2. Audit screen + API.
3. Authorization/IDOR suite.
4. Security hardening backlog (fix findings).
5. Load and concurrency tests.
6. Security review report with sign-off.

## Acceptance criteria
- No mutating financial endpoint lacks an audit entry (automated).
- Members/masters cannot access out-of-scope data (automated matrix passes).
- Attempted modification/deletion of posted transactions fails at DB level.
- No critical/high findings open; scans clean.
- Concurrency tests show no double-posting or negative cash.
