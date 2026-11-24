# Admissions isolated test environment — runbook (Phase 2.6)

Code under test: branch `admissions-v1-prototype`. Pin the exact commit when deploying and record it.
Nothing here touches the shared school backend, its database, `main`, the Parent Portal or the public website.

**Status:** safeguards A1/A2 implemented in code and tested locally. No Vercel project, database, Firebase project, deployment or migration has been created or run against any real environment.

## 0. Safeguards (approved and implemented)

| # | Safeguard | Default | Test backend setting |
|---|-----------|---------|----------------------|
| A1 | `CORS_ALLOW_SCHOOL_DEFAULTS` (`src/config/cors.js`) | `true` — behaviour identical to before | `false` |
| A2a | `EXPECTED_DATABASE_HOST` (`src/config/dbGuard.js`) | unset — not enforced (legacy) | the verified test database host |
| A2b | `RUNTIME_MIGRATIONS` (`src/config/runtimeFlags.js`) | unset — runs at startup (legacy) | `off` |
| A2c | `npm run migrate:test-db` (`scripts/migrate-test-database.js`) | n/a | the only way the test database is migrated |

Defaults leave the shared production backend's behaviour unchanged. Tests: `cors-school-defaults*.test.js`, `db-guard.test.js`, `runtime-migrations-off.test.js`, `migrate-test-database.test.js`.

## 1. Isolation boundaries (all must hold before anything is deployed)

| Resource | Test environment | Must NOT be |
|---|---|---|
| Vercel project | NEW `pebbles-admissions-test-backend` (root dir `school-erp/backend`) | `pebbles-college-international-schoo` (shared) |
| Database | NEW Postgres project/database, own credentials, empty | production Neon project/endpoint |
| Storage | NEW Firebase project + bucket | production bucket |
| Email | console-only (no `RESEND_API_KEY`, no `SMTP_*`) | any real mailbox |
| Secrets | freshly generated for this project | copied from production |

## 2. URL variables — exact purpose and correct value (verified against the code)

`FRONTEND_URL`, `ADMISSIONS_URL` and `PARENT_PORTAL_URL` are **different applications' URLs and must not be set to the same value.**

### `ADMISSIONS_URL` — the Admissions Portal (required)
| Use | Location | Effect |
|---|---|---|
| Verification email link | `routes/auth.js` `buildVerifyLink()` | link = `${ADMISSIONS_URL}/verify-email?token=…` (raw string, no normalisation) |
| Password-reset link when the client sends `source:'admissions'` | `routes/auth.js` `RESET_SOURCE_URLS` | the Admissions forgot-password page sends this source |
| CORS | `src/index.js` | its **origin** is added to the exact allowlist |

Correct value: the exact origin of the Admissions test frontend, `https://<host>` — **no trailing slash, no path.** (CORS normalises to the origin, but the email link uses the raw string, so `https://host/` would produce `https://host//verify-email`.) Default if unset: `http://localhost:5175` — emails would then contain a localhost link.

**Stability warning:** hostnames like `pebbles-admissions-portal-preview-<hash>.vercel.app` change on every deployment. Use a stable alias of the Admissions project for `ADMISSIONS_URL`; the browser's page origin is what the backend sees (the `/api` rewrite forwards the `Origin` header), so every host you actually browse from must be listed exactly.

### `ADMISSIONS_PREVIEW_ORIGINS` — extra Admissions origins (optional)
CORS only (`src/index.js`). Comma-separated, **exact `https` origins**; entries that are not https (except localhost) or not valid URLs are silently ignored. Not used to build any link. Use it for a deployment-specific hostname you are testing from in addition to the stable alias. Leave empty otherwise.

### `FRONTEND_URL` — the staff ERP frontend (NOT the Admissions portal)
| Use | Location | Effect |
|---|---|---|
| CORS | `src/index.js` | **every** comma-separated entry is allowlisted |
| Staff-initiated links (first entry only) | `routes/staff.js` (4 places), `routes/payments.js`, `utils/documentIssuance.js`, `routes/fees.js` and `routes/payroll.js` (document verify URLs) | link base |
| Password-reset link for `source:'erp'` | `routes/auth.js` | link base |
| Health display | `routes/health.js` | status only |

Correct value for the test backend: the exact origin of a **test** staff ERP frontend if one is deployed (comma-separate extra ERP origins); otherwise leave it unset (default `http://localhost:5173`, harmless, nothing is served there). **Do not** set it to the Admissions origin: that would make staff-generated links point at the wrong app. Staff-workflow tests that call the API directly (no browser) need no `FRONTEND_URL`.

### `PARENT_PORTAL_URL` — Parent Portal (leave unset)
Reset-link base for `source:'parent-portal'` and for the legacy role-based fallback when a parent/student requests a reset without a `source` (`routes/auth.js`). Not used for CORS. The Admissions portal always sends `source:'admissions'`, so it is unaffected. Unset ⇒ `http://localhost:5174`.

### Hard-coded origins (not configurable today)
Always allowlisted: `https://pebbleseducation.com.au`, `https://www.pebbleseducation.com.au`, `https://admissions.pebbleseducation.com.au`, `https://portal.pebbleseducation.com.au`, `https://crm.pebbleseducation.com.au`, `http://localhost:5174`, `http://localhost:5175`.

## 3. The school Vercel wildcard — `_vercelPreviewPattern`

```
/^https:\/\/pebbles-college-international-schoo[a-z0-9-]*\.vercel\.app$/
```
Permits any `https://<label>.vercel.app` whose label **starts with** `pebbles-college-international-schoo` followed by any letters, digits or hyphens (checked against the code):

| Origin | Matched? |
|---|---|
| `…-schoo.vercel.app` (the shared backend itself) | yes |
| `…-schoo-phi.vercel.app`, `…-schoo-git-main-<team>.vercel.app` (intended school previews) | yes |
| `pebbles-college-international-school-evil.vercel.app` (any project anyone names that way — the prefix ends at "schoo", so "school…" matches) | **yes** |
| `pebbles-admissions-test-backend.vercel.app`, `….vercel.app.evil.com`, `http://…` | no |

**Assessment**
- It is **not needed** by the isolated test backend: no school frontend should ever call it.
- Because CORS is `credentials: true`, any page on a matched hostname can make credentialed calls. `/auth/me` returns the CSRF token in its JSON body, so a malicious matching origin could read it and then perform cookie-authenticated state changes. Vercel project hostnames are first-come, so this is exploitable by anyone who can register a free matching name.
- This is a **pre-existing exposure of the shared backend as well**, independent of this work. It is out of scope to change here; it should be raised separately (replace the pattern with exact origins).

**Resolution (implemented, A1).** `CORS_ALLOW_SCHOOL_DEFAULTS` accepts `true/false/1/0/yes/no/on/off` (case-insensitive); unset or empty means `true`; any other value is a startup error (a security flag is never guessed).
- `true` (default): exactly the previous behaviour — raw `FRONTEND_URL` entries (or `http://localhost:5173`), the hard-coded school origins, the school Vercel pattern, plus the exact Admissions origins. Existing school origins are not affected.
- `false` (test backend): **only** exact origins from `FRONTEND_URL` (https, or http for localhost), `ADMISSIONS_URL` and `ADMISSIONS_PREVIEW_ORIGINS` are accepted. No wildcard, no hard-coded production domains, no localhost defaults. Invalid `FRONTEND_URL` entries are reported in the log, not silently dropped. If nothing is configured every browser origin is refused (logged). Requests with no `Origin` header (server-to-server) are still allowed in both modes.
- The shared backend's wildcard exposure is unchanged and out of scope here; raise it separately.

## 4. Demo / seeded accounts — safe disablement (tested)

Facts (verified):
- `schema.sql` seeds `admin@pebblescollege.edu.zm` (role `admin`) with the **publicly documented** password `Admin@1234` (also in the README and printed by `scripts/migrate.js`). `migrate.js` applies `schema.sql` only when the schema is absent, and never resets that hash.
- `POST /api/auth/demo-login` issues a passwordless session for fixed demo emails but returns **404 unless `DEMO_MODE==='true'`**. `DEMO_MODE` also makes `deploy-setup.js` seed demo data (development scope only).
- Only the one seeded user exists after `migrate.js` + `run-migrations.js`.

Required: **`DEMO_MODE` and `TRUNCATE_DEMO` must never be set** on the test project.

Procedure — run from a trusted machine **after** `migrate.js`/`run-migrations.js` and **before** `DATABASE_URL` is added to the Vercel project (so the backend is never reachable with the public password):
```bash
cd school-erp/backend
# DATABASE_URL = the verified TEST database only
node -e "
const {Client}=require('pg'),b=require('bcryptjs'),c=require('crypto');
(async()=>{const p=c.randomBytes(18).toString('base64url');
const cl=new Client({connectionString:process.env.DATABASE_URL});await cl.connect();
console.log('target host/db:',new URL(process.env.DATABASE_URL).hostname,(await cl.query('select current_database() d')).rows[0].d);
await cl.query('BEGIN');
const r=await cl.query(\"UPDATE users SET is_active=false, password_hash='!disabled-demo-account' WHERE LOWER(email) LIKE '%@pebblescollege.edu.zm'\");
await cl.query(\"INSERT INTO users (school_id,email,password_hash,role,is_active,first_name,last_name) SELECT id,'admissions-test-staff@test.internal',\$1,'admin',true,'Test','Staff' FROM schools LIMIT 1\",[b.hashSync(p,10)]);
await cl.query('COMMIT');console.log('demo accounts disabled:',r.rowCount);console.log('staff password (shown once, store in a password manager):',p);await cl.end()})()"
```
Check the printed host/db is the test database **before** trusting the result. The sentinel is not a bcrypt hash, so nothing can match it; `is_active=false` also blocks login. The new staff account is for the staff-workflow tests only.

Verification (all must hold; all were observed in a local rehearsal): `SELECT email,role,is_active,left(password_hash,4) FROM users` shows the demo admin inactive with `!dis…` and exactly one active test staff user; login with `Admin@1234` → 401 for both accounts; random password → 200 for the staff account; `POST /api/auth/demo-login` → 404.

## 5. Migration startup behaviour and the database guard

### 5.1 What the code now enforces (A2)
- **`EXPECTED_DATABASE_HOST`** — comma-separated exact hostnames (bare hostnames only: a URL, credentials, port or path is rejected without echoing it). When set, the hostname parsed from `DATABASE_URL` must equal one entry (case-insensitive). Otherwise `config/database.js` throws **while loading, before any `pg.Pool` exists**, so the app cannot start, migrate or seed. A missing or unparseable `DATABASE_URL` while the variable is set also fails closed. Every other path that can open a connection is guarded too: scripts that use the shared pool (`run-migrations.js`, the demo seed/reset/fix scripts) inherit it from `config/database.js`; scripts that build their own `pg` client call the guard first (`migrate.js`, `deploy-setup.js` production check, `truncate-all.js`, `migrate-test-database.js`, and the two root `test_payslip_*.js` scripts). `tests/db-connection-inventory.test.js` scans the source tree so a newly added unguarded connection path fails the suite. There is **no bypass flag**. Unset = not enforced, which is only acceptable for the legacy/shared setup — the test project must set it. Pooled (`-pooler`) and direct Neon hostnames differ; list both or set the host of the URL actually in use.
- **`RUNTIME_MIGRATIONS=off`** — `startMigrations()` returns immediately and `seedHolidays()` returns immediately: **no connection, no query** at startup or cold start. Both functions check the flag themselves, so no caller can bypass it. Any other value than on/off is a startup error.
- **Startup-write inventory (reviewed).** The only database writes the app performs on its own at load are (1) the migration runner (`CREATE TABLE IF NOT EXISTS schema_migrations` + each pending file) and (2) `seedHolidays` (`INSERT INTO calendar_events`). Everything else at load is in-memory (a pruning timer in `routes/public.js`, a payment-sandbox timer that only fires when invoked) or non-writing (Firebase client init). Both writers are gated by the flag.

### 5.2 The deliberate migration command
```bash
cd school-erp/backend
# dry run — read-only: verifies the host, reports database name and pending migrations
EXPECTED_DATABASE_HOST=<test-db-host> DATABASE_URL=<test-db-url> npm run migrate:test-db
# apply — requires the flag AND the host typed again
EXPECTED_DATABASE_HOST=<test-db-host> DATABASE_URL=<test-db-url> \
  npm run migrate:test-db -- --apply --confirm-host=<test-db-host>
```
Contract: `EXPECTED_DATABASE_HOST` is **required** (missing ⇒ refuse); mismatch ⇒ exit non-zero **before any connection**; `--apply` without a matching typed `--confirm-host` ⇒ refuse; apply runs `schema.sql` (`scripts/migrate.js`) then every runtime migration (independent of `RUNTIME_MIGRATIONS`, which only governs app startup), then verifies all 16 are recorded; it never seeds demo data, truncates or rotates credentials. Tests prove a mismatch leaves a scratch database with zero tables.

### 5.3 Mandatory procedure
1. Create the Vercel project with **no `DATABASE_URL`**. Set its Production Branch to `admissions-v1-prototype` so builds run the read-only pending-migration check.
2. Create the database; record host and database name. Compare the host with production's (`NEON_EXPECTED_HOST` of the production migration workflow — ask the owner; never guess).
3. From a trusted machine run the dry run, then `--apply --confirm-host=…` (5.2). Confirm `SELECT count(*) FROM schema_migrations` = 16.
4. Run the section 4 demo-admin rotation (still before the backend can reach the database).
5. Only now add to the Vercel project, scoped to the single environment used: `DATABASE_URL`, `EXPECTED_DATABASE_HOST` (same host), `RUNTIME_MIGRATIONS=off`, `CORS_ALLOW_SCHOOL_DEFAULTS=false`. Never add `DATABASE_URL` to any other project or a shared variable group.
6. Deploy the pinned commit. Verify `schema_migrations` count and `max(applied_at)` are unchanged after the first request.

### 5.4 Residual limits (read before relying on the guard)
- **The guard is opt-in.** With `EXPECTED_DATABASE_HOST` unset nothing is enforced (this keeps the shared backend unchanged). A test project that forgets to set it is unprotected: confirm all four isolation variables are present before the first deploy.
- **Demo/destructive scripts** (`truncate-all.js`, `reset-pebbles-demo.js`, `seed-*.js`, `fix-demo-emails.js`, …) are guarded when the variable is set, but must still never be run against the test database; they exist for the school's demo environment.
- **Unauthenticated public routes.** `POST /api/public/apply` (website enquiry form) writes an `admissions` row without authentication and is reachable server-to-server on the test backend's public URL (only the global rate limit applies). Expect junk rows; it contains no credentials. Browser calls from unapproved origins are rejected by the global CORS policy before the route's own `*` header can apply (verified with `CORS_ALLOW_SCHOOL_DEFAULTS=false`).

## 6. Backend environment variables (names only; set on the NEW project only)
Required: `DATABASE_URL`, `EXPECTED_DATABASE_HOST`, `JWT_SECRET` (new, ≥48 random bytes), `NODE_ENV=production`, `ADMISSIONS_URL`, `RUNTIME_MIGRATIONS=off`, `CORS_ALLOW_SCHOOL_DEFAULTS=false`.
Conditionally: `FRONTEND_URL` (only if a test ERP frontend exists), `ADMISSIONS_PREVIEW_ORIGINS`, `JWT_EXPIRES_IN`, `MAIL_FROM`.
Leave UNSET: `DEMO_MODE`, `TRUNCATE_DEMO`, `PARENT_PORTAL_URL`, `RESEND_API_KEY`, `SMTP_*`, `LENCO_*`, `TWILIO_*`, `META_WHATSAPP_*`.
Not used by the code: `CSRF_SECRET` — CSRF is a random double-submit cookie token; there is no secret.

### 6.1 Firebase test storage (separate project — to be provided by the owner)
Four variables, all from a **dedicated Firebase test project** and a **private test bucket** (never the production project, never a bucket in it):

| Variable | Content |
|---|---|
| `FIREBASE_PROJECT_ID` | the TEST project's id |
| `FIREBASE_CLIENT_EMAIL` | a service-account email belonging to the test project |
| `FIREBASE_PRIVATE_KEY` | that service account's private key (literal `\n` escapes) |
| `FIREBASE_STORAGE_BUCKET` | the test bucket name |

Rules: set them directly in the new Vercel project (the values never go through chat or the repo); the service account must have access to the test bucket only; the bucket must not be public (Admissions documents are stored private and served by short-lived signed URL only). Before use, compare the project id and bucket against the production Firebase values with the owner and record the comparison.
**Until the isolated Firebase project exists, document-upload testing stays BLOCKED.** Do not set any `FIREBASE_*` value, and do not try a fallback: with none set the app uses local disk, which is read-only on Vercel, so uploads fail with HTTP 500 — an acceptable "blocked" state. There is no code path that selects production storage unless production credentials are supplied — but there is also **no code check that the supplied project is a test project**; that is a procedural check (compare the project id and bucket with production's, with the owner, and record it). An optional hardening (not implemented) would be an `EXPECTED_FIREBASE_PROJECT_ID` guard analogous to `EXPECTED_DATABASE_HOST`.

## 7. Email inspection
With no provider configured the mailer logs the message, including the verification link, to the test backend's Vercel runtime logs. Use only `@test.internal` addresses. The runtime logs therefore contain live test tokens — fine for fake accounts; do not reuse this setup with real addresses.

## 8. Frontend
**Warning:** `school-erp/admissions-portal/vercel.json` currently rewrites `/api/*` to the **shared production backend** URL. Any registration submitted from an Admissions deployment is therefore sent to the shared backend. Do not run any registration or workflow test until this one line points at the TEST backend URL (it can only be set once that URL exists); never leave it at the shared backend once the shared backend contains these endpoints. Keep Vercel Authentication enabled on the preview. `VITE_API_URL` stays unset.

## 9. Verification checklist
- `GET /health`; DB connectivity; `schema_migrations` = 16 before and after first request; app logs show `RUNTIME_MIGRATIONS=off — skipping`.
- Guard: deploying with a deliberately wrong `EXPECTED_DATABASE_HOST` on a throwaway deployment must fail at load (never test this against a database you care about — the failure happens before any connection).
- CORS preflight: allowed for the exact Admissions origin(s); refused for any other origin, a look-alike, an `http` downgrade, and (with the flag set to `false`) a school-pattern hostname and a hard-coded school domain (with `CORS_ALLOW_SCHOOL_DEFAULTS=false`); no-Origin requests still work.
- Demo controls: old admin password → 401; `demo-login` → 404.
- Register → inactive in DB → link in logs → set password → login → refresh → logout/login.
- Application draft/save/refresh/submit; upload (private storage path, signed URL only).
- Staff: review, document request, assessment, approval → student + enrolment + parent link.
- Security: cross-school, ownership, parent/staff separation, duplicate registration, expired/reused/invalid tokens.
