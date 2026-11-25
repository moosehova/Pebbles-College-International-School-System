# Admissions isolated test environment — handoff

Branch: `admissions-v1-prototype`. Full procedure: `admissions-test-environment.md` (this file is only the current state).
No secrets belong in this file.

## Done
- Safeguards implemented and tested (CORS flag, `EXPECTED_DATABASE_HOST`, `RUNTIME_MIGRATIONS=off`, `npm run migrate:test-db`, connection-path inventory test). Backend suite: 21 suites, 398 tests passing.
- Neon project `pebbles-admissions-test`, ID `divine-dust-37572522`, region `aws-us-east-2`, database `neondb`, role `neondb_owner`. Claimed into owner's account. Endpoint verified separate from production.
  - Direct host: `ep-muddy-paper-bech9tc3.c-9.us-east-2.aws.neon.tech`
  - Pooled host: `ep-muddy-paper-bech9tc3-pooler.c-9.us-east-2.aws.neon.tech`
- **Migrations applied: 16/16.** Final `migrate:test-db` dry run shows 16 applied, 0 pending.
- Demo-admin rotation complete: `admin@pebblescollege.edu.zm` deactivated (sentinel hash); `admissions-test-staff@test.internal` created. Store the one-time password from the rotation output in a password manager.
- Vercel project `pebbles-admissions-test-backend` created in `moosehova-6389s-projects`. GitHub connected. Root: `school-erp/backend`.
  - Env vars set (Production + Preview/admissions-v1-prototype):
    - `JWT_SECRET`, `EXPECTED_DATABASE_HOST`, `RUNTIME_MIGRATIONS=off`, `CORS_ALLOW_SCHOOL_DEFAULTS=false`, `NODE_ENV=production`, `DATABASE_URL`, `ADMISSIONS_URL`
  - Stable branch alias: `pebbles-admissions-test-bac-git-374950-moosehova-6389s-projects.vercel.app`
  - Latest working manual deployment: `pebbles-admissions-test-backend-duuj5hqnm.vercel.app`
- Admissions portal (`pebbles-admissions-portal-preview`) redeployed. `vercel.json` now rewrites `/api/*` to the test backend (`duuj5hqnm`).
  - Stable branch alias: `pebbles-admissions-portal-p-git-cce2f0-moosehova-6389s-projects.vercel.app`
- `ADMISSIONS_URL` = `https://pebbles-admissions-portal-p-git-cce2f0-moosehova-6389s-projects.vercel.app`

## ⚠️ Blocking: Vercel Authentication must be disabled on the backend

The backend project has Vercel Authentication (SSO protection) enabled, which blocks all API calls from the portal with a 302 redirect. The portal's React app cannot authenticate through SSO.

**Manual step — do this in the Vercel dashboard:**
1. Go to [vercel.com/moosehova-6389s-projects/pebbles-admissions-test-backend/settings/security](https://vercel.com/moosehova-6389s-projects/pebbles-admissions-test-backend/settings/security)
2. Under **Deployment Protection**, disable "Vercel Authentication" (set it to "Disabled" or "Standard Protection")
3. Save changes

The backend API has its own JWT authentication — Vercel SSO is redundant here and blocks the portal.

The PORTAL (`pebbles-admissions-portal-preview`) should KEEP Vercel Authentication enabled (runbook security rule).

## Not done
1. **Disable Vercel Authentication on the backend** (see above — manual step).
2. **Change production branch** in Vercel dashboard: Settings → Git → Production Branch → `admissions-v1-prototype`. Then run `vercel deploy --prod` from `school-erp/backend`.
3. **Firebase test project** + private bucket (`FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_STORAGE_BUCKET`). Uploads blocked until this exists.
4. **Update portal vercel.json when backend is promoted to production.** Currently points to specific deployment `duuj5hqnm`; change to the production URL after `vercel deploy --prod`.
5. End-to-end test checklist (runbook section 9).

## Notes on git-triggered backend deployments

Backend deployments triggered by GitHub pushes (when only portal files changed) may show as ERROR with 0ms build time — this is Vercel using a cached error state from an earlier failed build. Manual `vercel deploy` from `school-erp/backend` always works. For the production setup, always deploy manually: `cd school-erp/backend && vercel deploy --prod`.

## Add DATABASE_URL to Vercel (already done — for reference)
Used the **pooled** URL (`ep-muddy-paper-bech9tc3-pooler…`) for the app. Direct host is only for migrations.

## Rules that still apply
Never merge to `main`, never deploy to or change the shared backend (`pebbles-college-international-schoo`), never touch the Parent Portal, public website or production Neon/Firebase, never print secrets, keep Vercel Authentication on the Admissions portal preview.
