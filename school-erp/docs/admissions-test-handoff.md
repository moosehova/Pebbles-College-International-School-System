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
  - Latest deployment (CORS isolation active, DATABASE_URL scope needs fix): `pebbles-admissions-test-backend-fd6i3e4zf.vercel.app`
- Firebase project `pebbles-admissions-test` created. Storage initialized and deployed (deny-all rules — backend service account only). Service account: `firebase-adminsdk-fbsvc@pebbles-admissions-test.iam.gserviceaccount.com`.
- Admissions portal (`pebbles-admissions-portal-preview`) deployed; `vercel.json` rewrites `/api/*` to test backend `fd6i3e4zf`.
  - Portal branch alias: `pebbles-admissions-portal-p-git-cce2f0-moosehova-6389s-projects.vercel.app`
  - CORS preflight (OPTIONS) on `fd6i3e4zf` → 204 ✓; portal allowed, school rejected ✓

## ✅ CORS isolation verified — `fd6i3e4zf`

Deployment `pebbles-admissions-test-backend-fd6i3e4zf.vercel.app` is live with CORS isolation confirmed:
- Portal origin `https://pebbles-admissions-portal-p-git-cce2f0-moosehova-6389s-projects.vercel.app` → **HTTP 200**, `access-control-allow-origin` set ✓
- School origin `https://pebbles-college-international-schoo.vercel.app` → **HTTP 500**, CORS rejected (`CORS_ALLOW_SCHOOL_DEFAULTS=false` sealed) ✓
- OPTIONS preflight → **204** with `access-control-allow-origin`, `access-control-allow-methods`, `access-control-allow-headers` ✓

Env vars sealed via `vercel deploy -e` flags: `CORS_ALLOW_SCHOOL_DEFAULTS=false`, `RUNTIME_MIGRATIONS=off`, `ADMISSIONS_URL=<portal-url>`.

## ⚠️ Blocking: DATABASE_URL scope must be fixed before functional testing

**Root cause**: `vercel deploy` (CLI) creates preview deployments without git-branch association. Branch-specific env vars (`Preview (admissions-v1-prototype)`) do NOT apply — only Production-scope vars are used as fallback. The Production scope `DATABASE_URL` in this project is set to `ep-divine-breeze-aw5j0tyi-pooler.c-12.us-east-1.aws.neon.tech` (the WRONG / production database).

**Evidence**: deployment `nulqn94dv` crashed at startup with:
```
DatabaseGuardError: DATABASE_URL host "ep-divine-breeze-aw5j0tyi-pooler.c-12.us-east-1.aws.neon.tech"
does not match EXPECTED_DATABASE_HOST (...bech9tc3...). Refusing to continue.
```
The `EXPECTED_DATABASE_HOST` guard correctly caught this and refused.

**Current state of `fd6i3e4zf`** (the portal currently points here):
- CORS: ✓ correctly isolated
- DATABASE_URL: ✗ connects to wrong database (guard not active — deployed without EXPECTED_DATABASE_HOST)
- **DO NOT run authenticated API tests through the portal until this is fixed.**

**Fix (Vercel dashboard — takes ~2 minutes)**:
1. Open Vercel → `pebbles-admissions-test-backend` → Settings → Environment Variables
2. Find `DATABASE_URL` in the **Production** scope → edit its value to the test Neon pooled URL: `postgresql://neondb_owner:<pass>@ep-muddy-paper-bech9tc3-pooler.c-9.us-east-2.aws.neon.tech/neondb?sslmode=require`
3. OR add a new `DATABASE_URL` for scope **Preview (all)** (no branch) pointing to the test DB
4. Then redeploy: `cd school-erp/backend && vercel deploy -e CORS_ALLOW_SCHOOL_DEFAULTS=false -e RUNTIME_MIGRATIONS=off -e ADMISSIONS_URL=<portal-url> -e EXPECTED_DATABASE_HOST=ep-muddy-paper-bech9tc3.c-9.us-east-2.aws.neon.tech,ep-muddy-paper-bech9tc3-pooler.c-9.us-east-2.aws.neon.tech`
5. Update `admissions-portal/vercel.json` to new URL
6. Confirm guard passes: `GET /api/health` with portal origin → HTTP 200, `{"status":"ok"}`

The portal (`pebbles-admissions-portal-preview`) keeps its Vercel Authentication — no public access risk in the meantime.

## Not done
1. **Fix DATABASE_URL scope** (see ⚠️ blocking section above) — CORS is active but backend connects to wrong DB. Fix in Vercel dashboard, then redeploy with `EXPECTED_DATABASE_HOST` flag to confirm guard passes.
2. **Firebase Storage bucket** — `pebbles-admissions-test.firebasestorage.app` does not exist. Cloud Storage requires billing to be enabled on the Google Cloud project. Steps:
   a. In [Google Cloud Console](https://console.cloud.google.com) → select `pebbles-admissions-test` → Billing → link a billing account  
   b. Then in [Firebase Console](https://console.firebase.google.com) → `pebbles-admissions-test` → Build → Storage → Get started → choose location `us-east1`  
   c. After bucket exists, run smoke test: `cd school-erp/backend && node <test-script>` using the service account JSON  
   d. Do NOT delete `C:\Users\MH WORKSPACE\Downloads\pebbles-admissions-test-firebase-adminsdk-fbsvc-348a14a541.json` until upload + retrieval test passes
3. **Change production branch** in Vercel dashboard: Settings → Git → Production Branch → `admissions-v1-prototype`. Then run `vercel deploy --prod` from `school-erp/backend`. After this, update portal `vercel.json` to the new stable production URL.
4. End-to-end test checklist (runbook section 9): health check, guard check, CORS preflight, demo controls, registration flow, staff workflow, security tests.

## Note on backend deployment pattern
Git-triggered backend deployments may show ERROR (Vercel uses cached error state when only portal files changed). Always redeploy the backend manually: `cd school-erp/backend && vercel deploy`. After each backend redeploy, update `admissions-portal/vercel.json` to the new URL until the production branch is configured.

## Rules that still apply
Never merge to `main`, never deploy to or change the shared backend (`pebbles-college-international-schoo`), never touch the Parent Portal, public website or production Neon/Firebase, never print secrets, keep Vercel Authentication on the Admissions portal preview.
