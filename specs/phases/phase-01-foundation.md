# Phase 1 – Foundation

**Goal:** A running monorepo with mobile shell, backend, PostgreSQL, authentication, role-based access, and the append-only primitives (ledger, audit, idempotency) that every later phase relies on.

## Scope

### Repo / tooling
- pnpm workspace: `apps/mobile`, `apps/backend`, `packages/shared`, `infrastructure/aws`.
- TypeScript strict, ESLint, Prettier, Husky pre-commit, commit conventions.
- GitHub Actions: install, lint, typecheck, unit + integration tests (Postgres service container) on PR.
- `docker-compose` for local Postgres; `.env.example`; README with setup steps.

### Backend
- NestJS app with `common` (config, logging with request ID, exception filter → error envelope, validation pipe, pagination helper, Swagger).
- Prisma setup; initial migrations: societies, settings, roles, users, user_roles, refresh_tokens, **financial_transactions, audit_logs, idempotency_keys** (with immutability triggers).
- Seed: society, three roles, first Admin user.
- Auth module: login, refresh (rotation), logout, `me`, change-password; argon2 hashing; rate limiting.
- Authorization: JWT guard, `@Roles`, scope-policy framework, society scoping helper.
- `LedgerService.post()` (append-only, transactional) and `AuditService.record()` skeletons with tests.
- Idempotency interceptor.
- `/health`.

### Mobile
- Expo + Expo Router + TypeScript; theme, base components (Button, Input, Card, MoneyText, EmptyState).
- Platform adapter folder `services/platform/` (push, share, file, biometrics) with Android implementation; `ios` config kept in `app.config.ts` but not built (D-025).
- API client with token refresh; secure token storage; auth store.
- Login screen; role-based tab shell with placeholder screens.
- TanStack Query provider; env config per build profile.

### Shared
- Zod schemas for auth and common types (`Money`, pagination), shared enums.

## Tasks
1. Scaffold repo + CI.
2. Prisma schema + migrations + triggers for immutable tables; seed script.
3. Auth endpoints + tests.
4. RBAC/scope guard + authorization test harness.
5. Ledger/audit/idempotency primitives + tests (attempted UPDATE/DELETE on ledger must fail).
6. Mobile shell + login + session handling.
7. Local dev docs.

## Deliverables
Running backend + app login against local DB; CI green; Swagger available; seeded admin can log in on device/emulator.

## Acceptance criteria
- Admin logs in on mobile, sees role-based tabs; token refresh works; logout revokes refresh token.
- Expired/tampered token → 401; wrong role → 403.
- `UPDATE`/`DELETE` on `financial_transactions` and `audit_logs` is rejected by the DB.
- Same `Idempotency-Key` replay returns the original response.
- CI blocks merge on failure.

## Tests
Auth unit/e2e; guard matrix; trigger tests; idempotency tests.

## Risks / decisions
- Confirm JWT vs Cognito (default JWT).
- Confirm package manager and IaC tool (defaults: pnpm, CDK).
