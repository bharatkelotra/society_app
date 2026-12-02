# Phase 10 – AWS Deployment, UAT and Mobile Release

**Goal:** Production-ready infrastructure, validated by the society's real users, and published apps.

(Staging infra exists since Phase 2; this phase hardens it into production.)

## Scope

> **Revised by D-026–D-029:** deployment is Docker Compose on the existing Lightsail server (see 01 §1a), not the AWS-native stack below. Treat the list below as a checklist of *intent* and map each item to its Lightsail/Compose equivalent: compose file + Caddy/tunnel (ALB/ACM), Postgres container with off-box backups and a restore drill (RDS/Backup), `.env` (Secrets Manager), Docker health/logs and a free uptime monitor (CloudWatch alarms), firewall (security groups/WAF). Verify trading terminal containers are unaffected before and after every deploy.

### Infrastructure (original AWS-native intent)
- Production VPC: public subnets (ALB), private subnets (ECS, RDS); NAT/VPC endpoints.
- RDS PostgreSQL: Multi-AZ (decision), encryption, automated backups with PITR, deletion protection, parameter group, private only.
- ECR + ECS Fargate service (≥ 2 tasks, autoscaling, rolling deploy, health checks), ALB with ACM cert + HTTPS redirect, custom domain (Route 53).
- S3 receipt/export bucket (private, SSE, lifecycle), Secrets Manager, least-privilege task roles, WAF.
- CloudWatch dashboards and alarms (5xx, latency, CPU/memory, RDS storage/connections, snapshot job failure, reconciliation mismatch); SNS alert topic.
- AWS Backup plan; **documented and executed restore drill**.
- Budget alarm.

### CI/CD
- GitHub Actions: build image → push ECR → run migrations (one-off task) → deploy staging automatically; production via manual approval; rollback procedure.
- EAS Build/Submit workflows for preview and production.

### Data go-live
- Opening balance entry and migration of existing members/collections/loans from the society's records; Admin sign-off after reconciliation screen shows zero discrepancy.
- Create user accounts for members/masters; distribute credentials safely (force password change).

### UAT
- UAT plan covering all MVP acceptance criteria (SRS §14) and open-decision outcomes, run on staging with real Admin/Master/Member participants.
- Defect triage; fix; regression run.
- Training notes/short user guide for Admins.

### Mobile release
- App icons, splash, store listings, screenshots, privacy policy, data-safety / App Privacy declarations.
- Android only (D-025): Google Play internal → closed track → production. TestFlight/App Store are deferred.
- Versioning, crash reporting, OTA update policy.

### Operations
- Runbook: deploy, rollback, restore, rotate secrets, on-call/alerts, month-start snapshot verification checklist.
- Post-launch hypercare period (first 2 monthly cycles), including verifying the 1st-of-month snapshot.

## Tasks
1. Production stack via IaC; security review of IAM/network.
2. CI/CD with approval gates; rollback test.
3. Backup restore drill.
4. Data migration + reconciliation sign-off.
5. UAT cycles.
6. Store submissions.
7. Runbook + hypercare.

## Acceptance criteria
- All MVP acceptance criteria pass in UAT on staging and smoke-test on production.
- Restore from backup tested successfully within RTO.
- Alarms fire and notify on simulated failures.
- Android app approved and live on Google Play (iOS deferred, D-025).
- Admin signs off opening balances and reconciliation.
- Monthly snapshot job verified in production on the first 1st-of-month after launch.
