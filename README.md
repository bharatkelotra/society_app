# Society Management App

Android app (Expo / React Native) + NestJS API + PostgreSQL for managing society members, monthly collections, loans, EMIs and balances.

- Requirements: `Society_Management_App_SRS.pdf`
- Specs, phases, decisions and progress: [specs/README.md](specs/README.md)
- Current status: see [specs/development-log.md](specs/development-log.md)

## Repository layout
```
apps/backend    NestJS API (Prisma, PostgreSQL)
apps/mobile     Expo app (Android first; iOS kept possible, see decision D-025)
packages/shared Zod schemas and types shared by API and app
specs/          Specifications, decision log, development log
```

## Prerequisites
Node.js 22+ (tested on 26), pnpm 12 (`npm i -g pnpm`), and either Docker or the embedded dev database below.

## Backend – first run
```powershell
pnpm install                                  # also generates the Prisma client
Copy-Item apps/backend/.env.example apps/backend/.env

# 1) Database (pick one)
pnpm db:up                                    # Docker: Postgres 16 on 127.0.0.1:5433
pnpm --filter @society/backend dev:db         # no Docker: embedded Postgres 16 on 127.0.0.1:5433 (leave running)

# 2) Schema + seed
pnpm --filter @society/shared build
pnpm --filter @society/backend prisma:migrate
pnpm --filter @society/backend seed           # creates roles, society, admin (SEED_ADMIN_* in .env)
pnpm --filter @society/backend seed:demo      # optional, local only: 12 demo members, 2 masters, 2 demo logins (password DemoPass123!)

# 3) Run
pnpm --filter @society/backend start:dev      # http://localhost:3000/api/v1/health , Swagger at /api/docs
```
First login uses the seeded admin (`SEED_ADMIN_MOBILE` / `SEED_ADMIN_PASSWORD`) and forces a password change.

## Tests
```powershell
pnpm typecheck
pnpm test        # backend e2e tests need the database above (they use the `society_test` database)
```

## Mobile
```powershell
pnpm --filter @society/mobile start           # Expo dev server; press "a" for an Android emulator
```
Set `EXPO_PUBLIC_API_URL` for a physical phone, e.g. `http://192.168.1.20:3000/api/v1` (the default `10.0.2.2` only works in the Android emulator). Requires Android Studio's emulator or the Expo Go app on a phone.

### Android emulator (already set up on the dev PC)
```powershell
& "$env:LOCALAPPDATA\Android\Sdk\emulator\emulator.exe" -avd society_pixel     # start the virtual phone (about 1 minute to boot)
cd apps\mobile
$env:REACT_NATIVE_PACKAGER_HOSTNAME = "10.0.2.2"                                  # fixed alias of the PC inside the emulator
pnpm exec expo start --port 8082                                                 # then open exp://10.0.2.2:8082 in Expo Go (adb shell am start -a android.intent.action.VIEW -d exp://10.0.2.2:8082)
```
The emulator reaches the API at `http://10.0.2.2:3000/api/v1` (the app's default), so no `EXPO_PUBLIC_API_URL` is needed.
For a real phone, set both `EXPO_PUBLIC_API_URL` and `REACT_NATIVE_PACKAGER_HOSTNAME` to the PC's **current** Wi-Fi address (check `ipconfig`; it changes, and it must not be the Tailscale `100.x` one). A stale address is what causes the Expo Go "Something went wrong" screen.

## Notes
- Money is `NUMERIC(14,2)` in the database and decimal strings in the API; never floats.
- `financial_transactions` and `audit_logs` are append-only (database triggers); corrections are reversals/adjustments.
- Server deployment is described in [specs/07-server-deployment-notes.md](specs/07-server-deployment-notes.md).
