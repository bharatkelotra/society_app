# 06 – Security & Non-Functional Requirements

## 1. Authentication
- HTTPS only (ALB TLS via ACM; HSTS).
- Passwords hashed with argon2id (or bcrypt cost ≥ 12). Login rate-limited and locked after repeated failures.
- Short-lived access token (15 min); refresh token (30 days) stored hashed, rotated on use, revocable, tied to device.
- Mobile stores tokens in `expo-secure-store` only.
- Provider abstraction allows swapping to Cognito.

## 2. Authorization
- Every protected endpoint has `@Roles` plus a resource-scope policy (see 04).
- Society isolation: `society_id` from token, applied in all queries (consider Postgres RLS as defense in depth).
- Per-user `can_record_payments` flag for masters.
- Negative tests in CI: each endpoint × each role × in-scope/out-of-scope.

## 3. Data integrity
- Server-side validation (Zod/class-validator) plus DB constraints (CHECK, UNIQUE, FK, exclusion).
- Ledger & audit tables immutable via trigger and restricted DB privileges.
- Atomic transactions + row locking for money operations; idempotency keys.
- Money as NUMERIC(14,2).

## 4. Audit
Log who/when/what/before/after for: create/update/approve/reject/disburse/reverse/cancel of financial records, loan term changes, master reassignment, settings changes, role/permission changes, login events (optional). Audit write is in the same transaction as the change. Read access Admin only.

## 5. Privacy
- Minimize PII (name, mobile). Mask mobile numbers in logs. No PII in notification payloads beyond what's needed.
- Retention/privacy policy to be defined by the society `[OPEN]`; member deactivation never deletes financial data; offer export on request.

## 6. AWS and infrastructure
> **Superseded in part by D-026–D-029 (shared Lightsail server, Docker Compose, see 01 §1a).** The bullets below are the original AWS-native baseline. For this deployment apply the equivalents: private Docker network and unpublished Postgres port instead of VPC/subnets; Lightsail firewall allowing only SSH (own IP) and the HTTPS entry; `.env` chmod 600 instead of Secrets Manager; nightly dump + off-box copy + snapshots instead of RDS/AWS Backup; Docker health/log rotation instead of CloudWatch; Cloudflare/Caddy rate limiting instead of WAF; single-instance (no Multi-AZ). Security of the shared host matters: the trading terminal's broker credentials live on the same machine, so keep the society containers unprivileged (no `--privileged`, no docker socket mounts, no host network, non-root user).

- VPC with private subnets for ECS tasks and RDS; ALB in public subnets; RDS not publicly accessible; security groups least-privilege.
- IAM task roles scoped to specific S3 prefix, Secrets, CloudWatch.
- Secrets in Secrets Manager (DB credentials, JWT keys); no secrets in images or repo.
- S3 buckets: private, SSE enabled, block public access, signed short-lived URLs for receipts.
- RDS: Multi-AZ for production `[ASSUMPTION; single-AZ acceptable initially]`, automated backups (≥ 7 days, PITR), deletion protection, AWS Backup plan; **restore drill** performed and documented before launch and periodically.
- Environments: `dev`, `staging`, `prod` (separate stacks/accounts preferred).
- WAF on ALB (basic managed rules, rate limit).

## 7. Observability
- Structured JSON logs with request ID; no secrets/PII.
- CloudWatch alarms: 5xx rate, latency p95, ECS task health, RDS CPU/storage/connections, reconciliation mismatch, snapshot job failure.
- Error tracking (Sentry optional) for mobile and backend.

## 8. Performance and scalability targets (initial scale: tens–hundreds of members)
- p95 API latency < 500 ms for list/detail endpoints; dashboard < 1 s.
- Pagination mandatory for lists; indexes per 02.
- Dashboard aggregates may be cached for 30–60 s but must be exact after mutations (invalidate) – correctness over speed.

## 9. Reliability
- Health checks; ECS ≥ 2 tasks in production; zero-downtime rolling deploys.
- DB migrations run as an explicit pre-deploy step, backward compatible (expand → migrate → contract).
- RPO ≤ 5 min (PITR), RTO ≤ 4 h `[ASSUMPTION]`.

## 10. Security testing (Phase 9)
- Authorization matrix tests; IDOR tests; JWT tampering/expiry tests.
- Dependency scanning (`npm audit`/Dependabot), container scan (ECR scan), secret scanning in CI.
- OWASP Mobile/API Top 10 checklist review; basic penetration test / self-assessment before release.
- Concurrency tests for payments/disbursement (double submit, parallel requests).

## 11. Compliance with app stores
Google Play only for v1 (iOS deferred, D-025). Privacy policy URL, Play Data Safety form (App Privacy form when iOS is added), minimum OS versions defined, app icons/screenshots (Phase 10).
