# 07 – Server Deployment Notes (shared Lightsail server)

Checklist of everything needed to run the society app on the existing server. **Nothing here has been done yet**; do it when Phase 2 reaches deployment (see phase-02 task 7 and phase-10). Decisions: D-024, D-026–D-030 in [decision-log.md](decision-log.md).

Hard rule: **the trading terminal (`/…/trading_terminal`, compose project `trading_terminal`) must not be modified, restarted or reconfigured.** Ask the user before any server change; read-only checks are fine.

## 1. Server facts (checked 2026-12-01)
- Host `15.207.123.165`, user `ubuntu`, SSH key `~/.ssh/id_ed25519_trading_terminal` (on the user's PC). Private IP `172.26.4.190`. Region ap-south-1.
- Ubuntu 24.04, 2 vCPU, 3.7 GB RAM (~2.5 GB available), 2 GB swap present, 66 GB free disk, clock synced (UTC).
- Docker 29.9 + Compose v5 installed.
- Existing containers: `trading_terminal-{oms,marketdata,api,redis,postgres}-1` (~520 MB total).
- Already listening: SSH 22 (public); `127.0.0.1:8000` (trading API) and `127.0.0.1:6379` (Redis); **Tailscale on `100.71.110.74:443`** (and IPv6) – so `0.0.0.0:443` is NOT free.
- Re-check `free -h`, `df -h /`, `docker stats --no-stream`, `ss -tlnp` before deploying (market hours reading is the most representative).

## 2. Items the user must do (console/accounts)
1. **Lightsail firewall:** add inbound TCP 80 and TCP 443 (keep SSH rule as is). Optionally restrict nothing else.
2. **DuckDNS:** create a free subdomain (e.g. `<name>.duckdns.org`) pointing to `15.207.123.165`; keep the DuckDNS token private (never commit it).
3. **Google Play developer account** ($25 one-time) for the Android release – not needed for server work.
4. Off-box backup target: create a Lightsail bucket (or S3 bucket) and an access key limited to that bucket; keep keys in the server `.env` only.
5. Enable **Lightsail automatic snapshots** for the instance (daily) – this also covers the trading terminal, so confirm the user is happy with the added snapshot cost.

## 3. What gets installed on the server (new, isolated)
```
/opt/society_app/
├─ docker-compose.yml        # project name: society
├─ .env                      # chmod 600; secrets; never in git
├─ caddy/Caddyfile
├─ backups/                  # local dumps (also copied off-box)
└─ (images pulled from a registry, no source build on server)
```
Compose project name `society`; network `society_net`; volumes `society_pgdata`, `society_uploads` (payment screenshots + receipts; env `UPLOADS_DIR`, mounted into the api container), `caddy_data`, `caddy_config`. **The uploads volume must be included in the nightly backup and restore drill** (D-048). Caddy `request_body max_size` should allow at least 6 MB for `/api/v1/uploads/*` (raw image body, D-051).

### Containers and limits
| Container | Image | mem_limit | cpus | Ports |
|-----------|-------|-----------|------|-------|
| society-api | built from `apps/backend` (NestJS, non-root) | 384m | 0.5 | none (internal 3000) |
| society-postgres | postgres:16-alpine | 384m | 0.5 | **none** (not published) |
| society-caddy | caddy:2 | 64m | 0.25 | `172.26.4.190:80`, `172.26.4.190:443` only |
| society-backup | small image (pg_dump + upload) | 128m | 0.25 | none |

Postgres tuning: `shared_buffers=128MB`, `max_connections=20`, `work_mem=4MB`, `TZ=UTC`.
All containers: `init: true`, `restart: unless-stopped`, json-file log rotation (`10m × 3`), healthchecks, no `privileged`, no docker.sock, no host network, non-root user.

### Caddy
- Bind only to the private IP (Tailscale occupies 443 on its own IP). If the private IP ever changes, update the compose file.
- Caddyfile: `<name>.duckdns.org { reverse_proxy society-api:3000 }`; automatic Let's Encrypt via HTTP-01 on port 80.
- Security headers, request size limit, basic rate limit on `/api/v1/auth/*`; only `/api/*` proxied.
- Verify certificate renewal works (Caddy handles it; confirm `caddy_data` volume persists).

## 4. Secrets and configuration (`/opt/society_app/.env`)
`POSTGRES_PASSWORD`, `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `NODE_ENV=production`, `PUBLIC_BASE_URL`, `TZ`/society timezone, backup bucket + key variables, optional `SENTRY_DSN`. Generate strong random values on the server; `chmod 600`; never paste into chat or commit.

## 5. Deployment pipeline
- GitHub Actions: lint/test → build image → push to registry (GitHub Container Registry, free) → SSH to server → `docker compose pull && docker compose run --rm api npx prisma migrate deploy && docker compose up -d`.
- Needs a **dedicated deploy SSH key** (not the trading-terminal key) restricted to `/opt/society_app`, stored as a GitHub secret. Create a dedicated `deploy` user in the `docker` group only if the user agrees (docker group is effectively root; prefer deploying as `ubuntu` via forced command if possible).
- Rollback: redeploy the previous image tag (keep last 3 tags).
- Migrations must be backward compatible (expand → migrate → contract).
- After every deploy: verify `docker ps` shows trading terminal containers unchanged and healthy.

## 6. Backups and recovery
- Nightly `pg_dump` (custom format) + receipts tar at e.g. 02:30 IST; keep 14 daily + 8 weekly locally; upload each to the off-box bucket; backup container health fails if last good backup > 36 h.
- Lightsail instance snapshots as a second layer.
- **Restore drill before go-live** (restore into a scratch DB, run reconciliation) and repeat quarterly. Document in a runbook.
- The 1st-of-month snapshot job (00:05 IST) must be verified after the first month-start in production.

## 7. Monitoring
Docker healthchecks; `/health` endpoint; free external uptime monitor (e.g. UptimeRobot) on the HTTPS health URL; disk-space check (alert > 80%); log rotation. Weekly glance at `docker stats` the first month, especially during market hours (trading terminal's busiest period) to confirm no contention.

## 8. Security notes for the shared host
- Broker credentials of the trading terminal live on this machine: keep the society containers unprivileged and network-isolated; do not mount trading directories; do not reuse its passwords/keys.
- Only 22, 80, 443 reachable from the internet. Postgres/Redis never published.
- SSH key-only (already), consider `fail2ban`; keep OS patches applied (unattended-upgrades) – kernel updates need a reboot, which interrupts the trading terminal: **schedule reboots outside market hours and tell the user first**.
- Time zone: server is UTC; app stores UTC and renders Asia/Kolkata.

## 9. Go-live checklist
- [ ] Re-check RAM/disk/ports on the server
- [ ] Lightsail ports 80/443 open; DuckDNS record resolves
- [ ] Compose project started; Caddy certificate issued; HTTPS health OK from a phone on mobile data
- [ ] Migrations applied; admin user seeded; password changed
- [ ] Backup ran, uploaded off-box, restore drill passed
- [ ] Trading terminal containers unchanged and healthy (compare `docker ps` before/after)
- [ ] Android release build points to the HTTPS URL
- [ ] Runbook written (deploy, rollback, restore, rotate secrets)
