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
  - `ADMISSIONS_URL` = `https://pebbles-admissions-portal-p-git-cce2f0-moosehova-6389s-projects.vercel.app` (Production + Preview/admissions-v1-prototype)
  - `FIREBASE_PROJECT_ID` = `pebbles-admissions-test`
  - `FIREBASE_CLIENT_EMAIL` = `firebase-adminsdk-fbsvc@pebbles-admissions-test.iam.gserviceaccount.com`
  - `FIREBASE_PRIVATE_KEY` (encrypted)
  - `FIREBASE_STORAGE_BUCKET` = `pebbles-admissions-test.firebasestorage.app`
  - Latest working deployment (all env vars active): `pebbles-admissions-test-backend-m2byvj3ca.vercel.app`
- Firebase project `pebbles-admissions-test` created. Storage initialized and deployed (deny-all rules — backend service account only). Service account: `firebase-adminsdk-fbsvc@pebbles-admissions-test.iam.gserviceaccount.com`.
- Admissions portal (`pebbles-admissions-portal-preview`) deployed; `vercel.json` rewrites `/api/*` to test backend `m2byvj3ca`.
  - Portal branch alias: `pebbles-admissions-portal-p-git-cce2f0-moosehova-6389s-projects.vercel.app`

## ⚠️ Blocking: redeploy backend before testing

Vercel serverless env vars are sealed at deploy time. The `m2byvj3ca` deployment was created before `ADMISSIONS_URL`, `CORS_ALLOW_SCHOOL_DEFAULTS=false`, `RUNTIME_MIGRATIONS=off`, and `EXPECTED_DATABASE_HOST` were added to the `Preview (admissions-v1-prototype)` scope. **Behavioral evidence confirms these safeguards are NOT active on `m2byvj3ca`:**
- `CORS_ALLOW_SCHOOL_DEFAULTS`: School production origins are ALLOWED (pebbles-college-international-schoo.vercel.app, localhost:5173, pebbleseducation.com.au all return HTTP 204) — env var missing, defaulting to `true`. The school production frontend CAN currently reach this test backend.
- Portal origin: REJECTED (env var `ADMISSIONS_URL` also not sealed) — HTTP 500 CORS error.

A fresh deploy from `admissions-v1-prototype` with all env vars in scope will have the correct sealed environment.

Vercel free tier hit 100 deployments/day rolling limit. Wait for explicit authorization before deploying.

**When authorized:**
1. `cd school-erp/backend && vercel deploy` → note the new URL (e.g. `pebbles-admissions-test-backend-xxxxxxxx.vercel.app`)
2. Update `admissions-portal/vercel.json` → replace `m2byvj3ca` with the new hash
3. `git add admissions-portal/vercel.json && git commit -m "Point portal at new test backend" && git push`
4. Verify CORS: `curl -sI -X OPTIONS https://pebbles-admissions-test-backend-<NEW>.vercel.app/api/auth/register-parent -H "Origin: https://pebbles-admissions-portal-p-git-cce2f0-moosehova-6389s-projects.vercel.app"` → expect `access-control-allow-origin: https://pebbles-...`
5. Verify isolation: school origin must be REJECTED after new deploy (confirms `CORS_ALLOW_SCHOOL_DEFAULTS=false` is sealed)

The portal (`pebbles-admissions-portal-preview`) keeps its Vercel Authentication.

## Not done
1. **Redeploy backend** (see above) — CORS will work once the new deployment has sealed env vars with `ADMISSIONS_URL`.
2. **Change production branch** in Vercel dashboard: Settings → Git → Production Branch → `admissions-v1-prototype`. Then run `vercel deploy --prod` from `school-erp/backend`. After this, update portal `vercel.json` to the new stable production URL.
3. End-to-end test checklist (runbook section 9): health check, guard check, CORS preflight, demo controls, registration flow, staff workflow, security tests.

## Note on backend deployment pattern
Git-triggered backend deployments may show ERROR (Vercel uses cached error state when only portal files changed). Always redeploy the backend manually: `cd school-erp/backend && vercel deploy`. After each backend redeploy, update `admissions-portal/vercel.json` to the new URL until the production branch is configured.

## Rules that still apply
Never merge to `main`, never deploy to or change the shared backend (`pebbles-college-international-schoo`), never touch the Parent Portal, public website or production Neon/Firebase, never print secrets, keep Vercel Authentication on the Admissions portal preview.
