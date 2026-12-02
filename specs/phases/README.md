# Implementation Phases

| Phase | Name | Priority | Depends on | Key outcome |
|-------|------|----------|------------|-------------|
| 1 | [Foundation](phase-01-foundation.md) | High | – | Monorepo, CI, DB, auth, RBAC, ledger/audit primitives |
| 2 | [Members & Masters](phase-02-members.md) | High | 1 | Member CRUD, master relationships |
| 3 | [Collections](phase-03-collections.md) | High | 1, 2 | ₹500 monthly collections with partial/multi-month |
| 4 | [Loans](phase-04-loans.md) | High | 2, 3 (ledger) | Create → approve → disburse |
| 5 | [EMI & Payments](phase-05-emi-payments.md) | High | 4 | Schedules, allocation, payment, reversal |
| 6 | [Ledger & Balances](phase-06-ledger.md) | **Critical** | 3–5 | Balances, reconciliation, snapshots, expenses |
| 7 | [Dashboard & Reports](phase-07-dashboard-reports.md) | High | 6 | Dashboards, reports, export |
| 8 | [Receipts & Notifications](phase-08-receipts-notifications.md) | Medium | 3, 5 | PDF receipts, reminders, push |
| 9 | [Audit, Permissions, Security](phase-09-audit-security.md) | High | all features | Audit UI, hardening, security tests |
| 10 | [AWS Deploy, UAT, Release](phase-10-deployment-release.md) | High | 9 | Production + store release |

```
1 → 2 → 3 → 4 → 5 → 6 → 7 → 9 → 10
         └──────────────→ 8 ──┘
```
Phase 8 can run in parallel with 6–7 once collections and payments exist. A staging AWS environment should be stood up at the end of Phase 2 (not left to Phase 10) so every phase is verified on real infrastructure.

## Phase document structure
Each phase lists: **Goal · Scope (backend / mobile / data) · Tasks · Deliverables · Acceptance criteria · Tests · Risks/Decisions**.

## Definition of done (all phases)
- Code reviewed and merged via PR; CI (lint, typecheck, unit, integration) green.
- Migrations reversible or forward-safe; Prisma schema in sync.
- OpenAPI updated; authorization matrix tests updated for new endpoints.
- Money-moving code covered by transaction, idempotency and concurrency tests.
- Mobile screens work on Android and iOS, handle loading/empty/error states.
- Audit entries written for every state-changing financial/admin action.
- Demoable on the staging environment.

## Pre-coding gate
Before Phase 3, get answers to the decisions in [00-product-overview.md §7](../00-product-overview.md). Phase 1–2 do not depend on them.
