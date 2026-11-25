# Admissions isolated test environment — handoff

Branch: `admissions-v1-prototype`. Full procedure: `admissions-test-environment.md` (this file is only the current state).
No secrets belong in this file.

## Done
- Safeguards implemented and tested (CORS flag, `EXPECTED_DATABASE_HOST`, `RUNTIME_MIGRATIONS=off`, `npm run migrate:test-db`, connection-path inventory test). Backend suite: 21 suites, 398 tests passing.
- Neon project `pebbles-admissions-test`, ID `divine-dust-37572522`, region `aws-us-east-2`, database `neondb`, role `neondb_owner`.
  - Direct host: `ep-muddy-paper-bech9tc3.c-9.us-east-2.aws.neon.tech`
  - Pooled host: `ep-muddy-paper-bech9tc3-pooler.c-9.us-east-2.aws.neon.tech`
  - Migrations: 16/16 applied.
- Demo-admin rotation complete: `admin@pebblescollege.edu.zm` deactivated; `admissions-test-staff@test.internal` created (store password in password manager).
- Vercel project `pebbles-admissions-test-backend` — env vars set (Production + Preview/admissions-v1-prototype):
  - `JWT_SECRET`, `EXPECTED_DATABASE_HOST`, `RUNTIME_MIGRATIONS=off`, `CORS_ALLOW_SCHOOL_DEFAULTS=false`, `NODE_ENV=production`
  - `DATABASE_URL` (pooled Neon URL)
  - `ADMISSIONS_URL` = `https://pebbles-admissions-portal-p-git-cce2f0-moosehova-6389s-projects.vercel.app`
  - `FIREBASE_PROJECT_ID` = `pebbles-admissions-test`
  - `FIREBASE_CLIENT_EMAIL` = `firebase-adminsdk-fbsvc@pebbles-admissions-test.iam.gserviceaccount.com`
  - `FIREBASE_PRIVATE_KEY` (encrypted)
  - `FIREBASE_STORAGE_BUCKET` = `pebbles-admissions-test.firebasestorage.app`
  - Latest working deployment (all env vars active): `pebbles-admissions-test-backend-m2byvj3ca.vercel.app`
- Firebase project `pebbles-admissions-test` created. Storage initialized and deployed (deny-all rules — backend service account only). Service account: `firebase-adminsdk-fbsvc@pebbles-admissions-test.iam.gserviceaccount.com`.
- Admissions portal (`pebbles-admissions-portal-preview`) deployed; `vercel.json` rewrites `/api/*` to test backend `m2byvj3ca`.
  - Portal branch alias: `pebbles-admissions-portal-p-git-cce2f0-moosehova-6389s-projects.vercel.app`

## ⚠️ Blocking: Vercel Authentication must be disabled on the backend

The backend project has Vercel Authentication (SSO protection) enabled, which blocks all API calls with a 302 redirect. The portal's React app cannot authenticate through SSO.

**Manual step — Vercel dashboard:**
1. Go to `vercel.com/moosehova-6389s-projects/pebbles-admissions-test-backend/settings/security`
2. Under **Deployment Protection**, set to **Disabled**
3. Save

The portal (`pebbles-admissions-portal-preview`) should **keep** its Vercel Authentication.

## Not done
1. **Disable Vercel Authentication on the backend** (see above).
2. **Change production branch** in Vercel dashboard: Settings → Git → Production Branch → `admissions-v1-prototype`. Then run `vercel deploy --prod` from `school-erp/backend`. After this, update portal `vercel.json` to the new stable production URL.
3. End-to-end test checklist (runbook section 9): health check, guard check, CORS preflight, demo controls, registration flow, staff workflow, security tests.

## Note on backend deployment pattern
Git-triggered backend deployments may show ERROR (Vercel uses cached error state when only portal files changed). Always redeploy the backend manually: `cd school-erp/backend && vercel deploy`. After each backend redeploy, update `admissions-portal/vercel.json` to the new URL until the production branch is configured.

## Rules that still apply
Never merge to `main`, never deploy to or change the shared backend (`pebbles-college-international-schoo`), never touch the Parent Portal, public website or production Neon/Firebase, never print secrets, keep Vercel Authentication on the Admissions portal preview.
