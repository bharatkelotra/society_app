# Society Management App – Specification Set

Derived from `Society_Management_App_SRS.pdf` (v1.0). The SRS remains the source of requirements; these documents break it into build-ready specs.

## Core specs

| # | Document | Contents |
|---|----------|----------|
| 00 | [Product Overview](00-product-overview.md) | Goals, roles, scope, glossary, **open decisions with proposed defaults** |
| 01 | [Architecture](01-architecture.md) | Stack, system diagram, monorepo layout, backend module design, conventions |
| 02 | [Data Model](02-data-model.md) | Tables, fields, constraints, indexes |
| 03 | [Financial Rules](03-financial-rules.md) | Ledger model, formulas, payment allocation, snapshots, corrections |
| 04 | [API Spec](04-api-spec.md) | REST endpoints, permissions, idempotency, errors |
| 05 | [Mobile App](05-mobile-app.md) | Screens, navigation, role visibility, state/data handling |
| 06 | [Security & NFR](06-security-nfr.md) | Auth, authorization, audit, AWS, backups, observability, testing |

| 07 | [Server Deployment Notes](07-server-deployment-notes.md) | Shared Lightsail server facts and everything needed to deploy later (not yet done) |

## Repository
Source: <https://github.com/bharatkelotra/society_app.git> (decision D-037). GitHub Actions CI is defined in `.github/workflows/ci.yml` and runs on pushes to `main` and on pull requests.

## Living records (update continuously)

- [Decision Log](decision-log.md) – every decision, its status (Proposed/Confirmed/Superseded) and the phase it gates
- [Development Log](development-log.md) – phase status table and chronological work history

## Implementation phases

See [phases/README.md](phases/README.md) for the roadmap and dependency graph.

1. [Foundation](phases/phase-01-foundation.md)
2. [Members & Masters](phases/phase-02-members.md)
3. [Monthly Collections](phases/phase-03-collections.md)
4. [Loans: create / approve / disburse](phases/phase-04-loans.md)
5. [EMI schedule & payments](phases/phase-05-emi-payments.md)
6. [Ledger, reconciliation & balances](phases/phase-06-ledger.md)
7. [Dashboard & reports](phases/phase-07-dashboard-reports.md)
8. [Receipts & notifications](phases/phase-08-receipts-notifications.md)
9. [Audit, permissions & security testing](phases/phase-09-audit-security.md)
10. [AWS deployment, UAT & release](phases/phase-10-deployment-release.md)

## Notes on ordering

The SRS lists collections (phase 3) and loans/payments (4–5) before the ledger (phase 6), but also says the ledger is the foundation and every financial movement needs a ledger entry. **Ledger primitives (append-only table + posting service) are therefore built in Phase 1/3**, and Phase 6 delivers balance calculations, reconciliation and snapshots on top of them. See the phase docs.

## Conventions used

- **MUST / SHOULD / MAY** follow RFC 2119.
- `[ASSUMPTION]` marks a default I chose where the SRS leaves a business decision open (SRS §16). Confirm these with the society before Phase 3/4.
- Currency is INR (₹). Money is `NUMERIC(14,2)`; never floats.
