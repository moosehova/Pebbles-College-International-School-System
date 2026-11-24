# Admissions isolated test environment — runbook (Phase 2.6)

Code under test: branch `admissions-v1-prototype`. Pin the exact commit when deploying and record it.
Nothing here touches the shared school backend, its database, `main`, the Parent Portal or the public website.

**Status:** documentation only. No project, database, deployment or migration has been created or run.

## 0. Open approval items (must be decided before infrastructure is created)

| # | Item | Why | Default if not approved |
|---|------|-----|--------------------------|
| A1 | Add env flag `CORS_ALLOW_SCHOOL_DEFAULTS` (default `true` = unchanged behaviour) | Lets the test backend drop the school-wide Vercel wildcard and the hard-coded production origins (section 3) | Test backend keeps trusting every origin the wildcard matches |
| A2 | Add env guards `EXPECTED_DATABASE_HOST` and `RUNTIME_MIGRATIONS=off` (defaults unchanged) | Makes "first request cannot migrate the wrong database" enforced by code, not only by procedure (section 5) | Procedure-only guarantee (section 5.2) |

Both are small, backward-compatible code changes to shared backend files. They are **not** made yet.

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

**Recommendation**
1. Test backend (needs approval A1): set `CORS_ALLOW_SCHOOL_DEFAULTS=false`. Then only `FRONTEND_URL`, `ADMISSIONS_URL` and `ADMISSIONS_PREVIEW_ORIGINS` are allowed — no wildcard, no hard-coded production domains. Default stays `true`, so the shared backend and every existing school origin behave exactly as today.
2. Until A1 is approved the test backend inherits the wildcard. If proceeding anyway, accept it explicitly: the test database holds only fake data and credentials are separate, but treat the test backend URL as not hardened.
3. Test CORS with the checklist in section 9 either way.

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

## 5. Migration startup behaviour — guaranteeing the first request cannot migrate the wrong database

Facts (verified in `src/index.js`, `src/utils/runMigrations.js`, `scripts/deploy-setup.js`):
- On a serverless cold start, `index.js` calls `startMigrations()` and `seedHolidays()` **unconditionally** against whatever `DATABASE_URL` is set. `startMigrations` applies every unapplied file in `MIGRATION_FILES` (16 files). `seedHolidays` also writes (idempotent calendar rows).
- There is **no environment, host or flag gate** in the code today.
- If `DATABASE_URL` is unset, `pg` falls back to `localhost:5432`, which does not exist on Vercel — the backend simply cannot reach any database.
- When all 16 files are already in `schema_migrations`, the migration runner applies nothing (observed: second run is a no-op).
- Build step: `VERCEL_ENV=production` ⇒ read-only check that fails the build if any migration is pending; `preview` ⇒ skips all DB work; anything else fails closed.

### 5.1 Procedure (works with today's code; mandatory regardless of A2)
1. Create the Vercel project with **no `DATABASE_URL`** (and no other database variable). Set the project's **Production Branch** to `admissions-v1-prototype` so builds run in Production scope and execute the read-only pending-migration check.
2. Create the database; record host and database name. Confirm the host differs from the production host (the production endpoint host is the `NEON_EXPECTED_HOST` value configured for the production migration workflow; ask the owner for it and compare — never guess).
3. From a trusted machine with `DATABASE_URL` set to the test database only, run `node scripts/migrate.js`, then `node scripts/run-migrations.js`, then the section 4 rotation. Confirm `SELECT count(*) FROM schema_migrations` = **16** and `VERCEL_ENV=production node scripts/deploy-setup.js` prints "All migrations are applied".
4. Only now add `DATABASE_URL` to the Vercel project — scoped to the **single environment** used by the branch deployment, and **not** to any other project. Never copy it to another project or use "shared environment variables".
5. Deploy the pinned commit. The Production-scope build re-checks 16/16 read-only; the first request then finds nothing pending.
6. Prove it: `SELECT count(*), max(applied_at) FROM schema_migrations` before the first request and after — identical.

### 5.2 Why this is a guarantee, and its limits
The runtime can only reach the database named in the project's `DATABASE_URL`; by steps 1–4 that value is set only after the database is verified and fully migrated, so a cold start has nothing to apply. The limit is that this is **procedural**: a later mistaken edit of `DATABASE_URL` would let cold-start migrations run on that database.

### 5.3 Code-enforced hardening (needs approval A2; not made)
Backward-compatible, off by default: `EXPECTED_DATABASE_HOST` (refuse to create the connection pool if the `DATABASE_URL` host differs) and `RUNTIME_MIGRATIONS=off` (skip cold-start migrations; `seedHolidays` skipped too). The test project would set both. Add a unit test for each.

## 6. Backend environment variables (names only; set on the NEW project only)
Required: `DATABASE_URL`, `JWT_SECRET` (new, ≥48 random bytes), `NODE_ENV=production`, `ADMISSIONS_URL`.
Conditionally: `FRONTEND_URL` (only if a test ERP frontend exists), `ADMISSIONS_PREVIEW_ORIGINS`, `JWT_EXPIRES_IN`, `MAIL_FROM`.
Storage (all four, from a TEST Firebase project): `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_STORAGE_BUCKET`. Without them uploads use the local filesystem, which is read-only on Vercel, so document uploads fail with 500.
After approvals: `CORS_ALLOW_SCHOOL_DEFAULTS=false`, `EXPECTED_DATABASE_HOST`, `RUNTIME_MIGRATIONS=off`.
Leave UNSET: `DEMO_MODE`, `TRUNCATE_DEMO`, `PARENT_PORTAL_URL`, `RESEND_API_KEY`, `SMTP_*`, `LENCO_*`, `TWILIO_*`, `META_WHATSAPP_*`.
Not used by the code: `CSRF_SECRET` — CSRF is a random double-submit cookie token; there is no secret.

## 7. Email inspection
With no provider configured the mailer logs the message, including the verification link, to the test backend's Vercel runtime logs. Use only `@test.internal` addresses. The runtime logs therefore contain live test tokens — fine for fake accounts; do not reuse this setup with real addresses.

## 8. Frontend
The Admissions `vercel.json` rewrites `/api/*` to a backend URL. Point it at the TEST backend URL (one-line change) only once that URL exists, and never at the shared backend. Keep Vercel Authentication enabled on the preview. `VITE_API_URL` stays unset.

## 9. Verification checklist
- `GET /health`; DB connectivity; `schema_migrations` = 16 before and after first request.
- CORS preflight: allowed for the exact Admissions origin(s); refused for any other origin, a look-alike, an `http` downgrade, and (once A1 applies) a school-pattern hostname; no-Origin requests still work.
- Demo controls: old admin password → 401; `demo-login` → 404.
- Register → inactive in DB → link in logs → set password → login → refresh → logout/login.
- Application draft/save/refresh/submit; upload (private storage path, signed URL only).
- Staff: review, document request, assessment, approval → student + enrolment + parent link.
- Security: cross-school, ownership, parent/staff separation, duplicate registration, expired/reused/invalid tokens.
