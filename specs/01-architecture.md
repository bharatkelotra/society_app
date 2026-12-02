# 01 – Architecture

## 1. Stack

| Layer | Choice |
|-------|--------|
| Mobile | React Native + Expo + TypeScript |
| Navigation | Expo Router (file-based) |
| Server state | TanStack Query |
| Forms | React Hook Form + Zod |
| Backend | Node.js + NestJS + TypeScript (modular monolith) |
| DB / ORM | PostgreSQL (Amazon RDS) + Prisma |
| Auth | **Backend-managed JWT** for v1 `[ASSUMPTION]` (mobile-number + password, OTP later); Cognito is a drop-in alternative behind an `AuthProvider` interface |
| Hosting | ECS Fargate behind ALB (HTTPS) |
| Files | S3 (receipts) |
| Secrets | AWS Secrets Manager |
| Observability | CloudWatch |
| Backup | RDS automated backups + AWS Backup |
| CI/CD | GitHub Actions |
| IaC | AWS CDK (TypeScript, matches the rest of the repo) `[ASSUMPTION]`; Terraform acceptable |

> **Hosting update (D-024, D-026–D-029) supersedes the AWS rows above** (ECS Fargate, ALB, RDS, Secrets Manager, CloudWatch, CDK/Terraform, AWS Backup). See §1a. Application stack rows are unchanged.

## 1a. Hosting: shared Lightsail server, Docker Compose
Target: internal app, 20–30 users, 5–10 concurrent, minimum cost. Runs on the existing Lightsail server **without changing the trading terminal**.

```
Android app ──HTTPS──> Cloudflare Tunnel or Caddy ──> society-api (NestJS) ──> society-postgres
                                                          └─> local volume for receipts (+ off-box copy)
Server dir:  /opt/society_app/  (own docker-compose.yml, .env chmod 600, project name "society")
```
- **Isolation:** separate compose project, network, volumes (`society_pgdata`), container names prefixed `society-`; no shared Redis/Postgres; Postgres port never published to the host; no published ports other than the HTTPS entry.
- **Resource caps:** api `mem_limit` ~384 MB, postgres ~384 MB, caddy/tunnel ~64 MB, `cpus` capped (e.g. api 0.5, postgres 0.5); target total < ~0.9 GB. Verify free RAM/disk on the server before deployment; add 2 GB swap if none.
- **Server facts (checked 2026-12-01):** Ubuntu 24.04, 2 vCPU, 3.7 GB RAM (~2.5 GB available), 2 GB swap present, 66 GB free disk, Docker + Compose installed, clock synced (UTC). Tailscale already listens on 443 of its own IP, so Caddy publishes only on the instance private IP (`172.26.4.190:80/443`), not `0.0.0.0` (D-030). Public access needs Lightsail firewall rules for TCP 80 and 443 (added by the user in the Lightsail console).
- **Secrets:** `.env` on the server (chmod 600), never in git or images.
- **Receipts:** stored on a Docker volume (no S3 needed); included in backups. A Lightsail bucket/S3 can be added later behind a storage adapter.
- **Backups:** nightly `pg_dump` + receipts archive, retention 14 daily / 8 weekly, **copied off the server** (Lightsail bucket or S3) plus Lightsail instance snapshots; a restore drill before go-live.
- **Logs/monitoring:** Docker json-file log rotation, healthchecks, `/health` endpoint, optional free uptime monitor; no CloudWatch.
- **Deploy:** GitHub Actions builds the image and deploys over SSH (`docker compose pull && up -d`), migrations as a one-off container before the new API starts; manual rollback by previous image tag.
- **Scheduled jobs** run inside the single API container (advisory lock still used; only one API instance).
- **Cost:** extra cost is a domain (~$10/yr, optional with DuckDNS), Google Play $25 once, and any snapshot storage (cents). No new Lightsail plan if the server has headroom.

Why JWT over Cognito for v1: fewer moving parts and the login identity is a mobile number mapped to a member. Keep behind an interface so migration is possible.

## 2. System diagram
```
Mobile (Expo) ──HTTPS/REST──> ALB ──> NestJS (ECS Fargate) ──> PostgreSQL (RDS, private subnet)
                                          ├──> S3 (receipts)
                                          ├──> Secrets Manager
                                          ├──> CloudWatch (logs/metrics)
                                          └──> Push (Expo/FCM) [Phase 8]
```
Principle: **backend is the source of truth.** All financial calculations and permission checks happen server-side; the app only renders results and never submits totals.

## 3. Monorepo layout
```
society-app/
├─ apps/
│  ├─ mobile/            # Expo app: app/ (routes), components/, hooks/, services/ (API client), store/, utils/
│  └─ backend/           # NestJS: src/<module>/, prisma/, test/
├─ packages/
│  └─ shared/            # types/, validations/ (Zod schemas shared by app & API DTOs)
├─ infrastructure/aws/   # CDK
├─ specs/
└─ README.md
```
Package manager: pnpm workspaces `[ASSUMPTION]`.

## 4. Backend modules

`auth`, `users`, `members`, `collections`, `loans`, `payments`, `ledger`, `dashboard`, `reports`, `notifications`, `audit`, plus cross-cutting `common` (guards, interceptors, errors, pagination), `settings`, `receipts`.

Dependency rules:
- `ledger` is a low-level module; `collections`, `loans`, `payments` call `LedgerService.post()`; `ledger` depends on nothing business-specific.
- `dashboard` and `reports` are read-only and query ledger/read models.
- `audit` is invoked via a Nest interceptor/decorator and explicit service calls for before/after diffs.
- No module writes another module's tables directly; use that module's service.

## 5. Cross-cutting conventions
- **API:** `/api/v1`, JSON, pagination (`page`, `pageSize` or cursor), consistent error envelope (see 04).
- **Validation:** Zod schemas in `packages/shared`, wired into Nest via a validation pipe; DB constraints as second line of defense.
- **Transactions:** every money-moving operation runs in one Prisma `$transaction` (payment + installment update + ledger + audit + receipt row). Use `SERIALIZABLE` or row locks (`SELECT … FOR UPDATE`) on the loan/installment rows being changed.
- **Idempotency:** `Idempotency-Key` header on payment, collection and disbursement POSTs; stored in `idempotency_keys` with request hash and response.
- **Time:** store UTC; society timezone `Asia/Kolkata` for period boundaries and display. "Collection month" is a `date` (first of month), not a timestamp.
- **Money:** `NUMERIC(14,2)`; in TypeScript use `Prisma.Decimal` / decimal.js. Never `number`. API serializes money as strings (`"500.00"`).
- **IDs:** UUID v7 (or v4) primary keys.
- **Config:** env + Secrets Manager; no secrets in repo.
- **Docs:** Swagger/OpenAPI generated from Nest decorators.
- **Scheduled jobs:** monthly snapshot (1st, 00:05 IST), overdue marking, reminders. Implemented with `@nestjs/schedule` guarded by a DB advisory lock so multiple Fargate tasks don't double-run `[ASSUMPTION]`; EventBridge → internal endpoint is the alternative.

## 5a. Platform strategy (D-025)
Android only for v1; iOS later. Mobile code is written cross-platform: Expo managed workflow, Expo SDK modules, platform-specific code isolated in `apps/mobile/services/platform/`. Backend is platform-agnostic (`device_tokens.platform`). See iOS-readiness rules in the decision log.

## 6. Testing strategy
- Unit: financial calculators (schedule generation, allocation, balance formulas) with table-driven tests incl. rounding.
- Integration: Nest + real Postgres (Testcontainers) for transactional flows and constraints.
- E2E API: authorization matrix per role per endpoint.
- Mobile: component tests (Jest + RNTL), a few Maestro/Detox smoke flows.
- Reconciliation test: after random operation sequences, ledger-derived balances equal module-derived totals.
