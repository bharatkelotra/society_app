# 05 – Mobile App

Expo (React Native, TypeScript) with Expo Router. Single codebase for Android and iOS.

## 1. Navigation
```
(auth)/login
(tabs)/                    ← bottom tabs vary by role
   dashboard | members | collections | loans | more
members/[id]
loans/[id]  (+ installments, pay)
society-balance, reports/*, notifications, transactions, audit, settings, masters
```

### Tabs by role
| Role | Tabs |
|------|------|
| Admin | Dashboard · Members · Collections · Loans · More (Balance, Reports, Notifications, Transactions, Audit, Settings, Masters) |
| Master | Dashboard · My Members · Loans (assigned) · Notifications · Profile |
| General | Dashboard (personal) · Collections · Loans · Receipts · Profile |

Hiding is UX only; the backend enforces authorization. Since D-089 every role sees the same read-only screens (dashboard, members, collections, loans, balance, reports); only action buttons differ (Admin: all; payers: pay/submit where allowed).

## 2. Screens

| Screen | Features | Roles |
|--------|----------|-------|
| Login | Mobile + password (OTP later), secure session, biometric unlock optional | all |
| Dashboard | Admin: actual cash, collected this month, EMI received, active loans, pending collections, available-for-loans (visually separate from receivables). Master: assigned liability, overdue. Member: own totals | all |
| Members | Searchable paginated list, status filter, add member | A (M: assigned) |
| Member Details | Profile, master, contributions, loans, EMI, history, totals | A, M, G(self) |
| Master Members | Masters and their members, liability | A |
| Collections | Month picker, per-member status (paid/partial/pending), arrears, record payment (multi-month) | A, M* |
| Loans | List with status; create/request; approve; disburse workflow | A (M/G view) |
| Loan Details | Beneficiary, responsible master, terms, status timeline, EMI schedule, outstanding | all (scoped) |
| EMI Payments | Installment status, record payment, allocation preview | A, M* |
| Society Balance | Cash, outstanding receivables, reserved, available for loans, latest snapshot | A |
| Reports | Monthly, annual, member-wise, master-wise, loan, EMI; view + export/share | A (M: own) |
| Notifications | Due reminders and history, unread badge | all |
| Transaction History | Ledger/payments with receipts | A; own for others |
| Audit History | Filterable change log | A |
| Settings | Society profile, contribution amount, due dates, reserve, users & roles | A |

## 3. UX rules
- Money formatted `₹12,345.00` (Indian grouping, `en-IN`), parsed/validated as decimal strings; **no float math** on device.
- Confirmation dialog with summary before any money-moving action (payment, disbursement, reversal).
- Allocation preview comes from a server dry-run `POST /payments?dryRun=true` `[ASSUMPTION]`, not client calculation.
- Generate an `Idempotency-Key` per submit attempt; reuse on retry; disable button while pending.
- Distinct visual treatment: **Cash** vs **Receivable**.
- Loading skeletons, empty states, error states with retry; offline banner (v1 is online-only; no queued payments).
- Accessible: font scaling, contrast, labels.
- Dates in Asia/Kolkata, `DD MMM YYYY`.

## 4. Data & state
- `services/api`: typed fetch client; base URL from env; attaches token; refreshes on 401 once, then logs out.
- TanStack Query for all server data; query keys by resource + filters; invalidate related keys after mutations (payment → loan, installments, dashboard, balance, member).
- Zustand (or Context) only for auth/session/UI state.
- Tokens in `expo-secure-store`.
- Forms: React Hook Form + Zod schemas imported from `packages/shared`.
- Pagination with infinite queries for members/transactions.

## 5. Notifications & sharing
- `expo-notifications` registers push token → `POST /devices` (Phase 8).
- Receipt view: render PDF/image from signed URL; share through `expo-sharing` (WhatsApp etc.).

## 6. Builds
**Android only for v1 (D-025); iOS is deferred but must stay possible.** Follow the iOS-readiness rules in the decision log: Expo managed workflow, platform code behind `services/platform/`, `ios` block kept in `app.config.ts` but never built.

EAS Build profiles (Android): `development`, `preview` (internal testers, APK), `production` (AAB for Play). Environment-specific API URLs. OTA updates via EAS Update for non-native changes.

## Languages (English and Hindi, D-096)
- **How it works:** `components/AppText.tsx` is a drop-in `Text` that translates its text; `i18n/index.ts` has `t()` and an `Alert` wrapper. Screens keep writing plain English; nothing else changes. A change of language redraws the app.
- **Catalogs:** `i18n/hi-ui.ts` (the app's own text) and `i18n/hi-server.ts` (server-built text). Key = the English sentence; `{}` = a part that changes (name, amount, month); in Hindi use `{}` in order or `{1}`, `{2}` to reorder. Texts without an entry show in English.
- **New or changed text:** write it in English, add the Hindi line to the right catalog, run `pnpm check:i18n` (checks the placeholders). In development the Metro log prints `[i18n-missing] <text>` for any text shown in Hindi mode without an entry.
- **Style:** simple Hindi; common English words stay (loan, payment, balance, admin, master, notification, snapshot).

