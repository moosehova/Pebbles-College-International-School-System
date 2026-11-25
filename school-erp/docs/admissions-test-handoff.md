# Admissions isolated test environment — handoff

Branch: `admissions-v1-prototype`. Full procedure: `admissions-test-environment.md` (this file is only the current state).
No secrets belong in this file.

## Done
- Safeguards implemented and tested (CORS flag, `EXPECTED_DATABASE_HOST`, `RUNTIME_MIGRATIONS=off`, `npm run migrate:test-db`, connection-path inventory test). Backend suite: 21 suites, 398 tests passing.
- Neon project `pebbles-admissions-test`, ID `divine-dust-37572522`, region `aws-us-east-2`, database `neondb`, role `neondb_owner`. Claimed into owner's account. Endpoint verified separate from production.
  - Direct host: `ep-muddy-paper-bech9tc3.c-9.us-east-2.aws.neon.tech`
  - Pooled host: `ep-muddy-paper-bech9tc3-pooler.c-9.us-east-2.aws.neon.tech`
- **Migrations applied: 16/16.** Dry run confirmed 16 pending, then `--apply --confirm-host=…` ran. Final `migrate:test-db` dry run shows 16 applied, 0 pending.
- Vercel project `pebbles-admissions-test-backend` created in `moosehova-6389s-projects`. GitHub repo `moosehova/Pebbles-College-International-School-System` connected. Project linked to `school-erp/backend` root.
  - Env vars set (Production + Preview/admissions-v1-prototype): `JWT_SECRET`, `EXPECTED_DATABASE_HOST`, `RUNTIME_MIGRATIONS=off`, `CORS_ALLOW_SCHOOL_DEFAULTS=false`, `NODE_ENV=production`.
  - **NOT yet set:** `DATABASE_URL` (must wait for demo-admin rotation), `ADMISSIONS_URL`, `FIREBASE_*`.
  - **Production branch** still set to `main` (Vercel default). Change it to `admissions-v1-prototype` in the Vercel dashboard: Settings → Git → Production Branch.

## Not done
1. **Demo-admin rotation** (runbook section 4) — must run before DATABASE_URL is added to Vercel. Auto-mode blocked the script; run it manually (see command below).
2. **Add DATABASE_URL** to the Vercel project (Production + Preview/admissions-v1-prototype) only after the demo-admin rotation confirms `admin@pebblescollege.edu.zm` is inactive.
3. **Change production branch** in Vercel dashboard: Settings → Git → Production Branch → `admissions-v1-prototype`.
4. **Firebase test project** + private bucket (`FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_STORAGE_BUCKET`). Uploads blocked until this exists.
5. **`ADMISSIONS_URL`** — set in Vercel once the admissions portal is deployed pointing at the test backend. Use the exact origin, no trailing slash.
6. **`school-erp/admissions-portal/vercel.json`** still rewrites `/api/*` to the shared production backend. Change it to the test backend URL only after that backend is deployed and verified.
7. End-to-end test checklist (runbook section 9).

## Demo-admin rotation (run manually from `school-erp/backend`)
```bash
# Set DATABASE_URL to the DIRECT (non-pooler) Neon test URL first
# EXPECTED_DATABASE_HOST must also be set to protect against accidents
export EXPECTED_DATABASE_HOST=ep-muddy-paper-bech9tc3.c-9.us-east-2.aws.neon.tech
# Get a fresh connection string from the Neon console (direct, not pooler):
read -rs -p "DATABASE_URL: " DATABASE_URL; export DATABASE_URL; echo

node -e "
const {Client}=require('pg'),b=require('bcryptjs'),c=require('crypto');
(async()=>{const p=c.randomBytes(18).toString('base64url');
const cl=new Client({connectionString:process.env.DATABASE_URL});await cl.connect();
console.log('target host/db:',new URL(process.env.DATABASE_URL).hostname,(await cl.query('select current_database() d')).rows[0].d);
await cl.query('BEGIN');
const r=await cl.query(\"UPDATE users SET is_active=false, password_hash='!disabled-demo-account' WHERE LOWER(email) LIKE '%@pebblescollege.edu.zm'\");
await cl.query(\"INSERT INTO users (school_id,email,password_hash,role,is_active,first_name,last_name) SELECT id,'admissions-test-staff@test.internal',\$1,'admin',true,'Test','Staff' FROM schools LIMIT 1\",[b.hashSync(p,10)]);
await cl.query('COMMIT');console.log('demo accounts disabled:',r.rowCount);console.log('staff password (shown once, store in a password manager):',p);await cl.end()})()
"

unset DATABASE_URL EXPECTED_DATABASE_HOST
```
**Verify:** target host shown is `ep-muddy-paper-bech9tc3…` and database is `neondb`. Note the `staff password` output — it's shown once only. Then add DATABASE_URL to Vercel.

## Add DATABASE_URL to Vercel (after rotation)
```bash
cd school-erp/backend
# Production environment:
vercel env add DATABASE_URL production --value "postgresql://neondb_owner:<pass>@ep-muddy-paper-bech9tc3-pooler.c-9.us-east-2.aws.neon.tech/neondb?sslmode=require" --yes
# Preview (admissions-v1-prototype branch):
vercel env add DATABASE_URL preview admissions-v1-prototype --value "postgresql://neondb_owner:<pass>@ep-muddy-paper-bech9tc3-pooler.c-9.us-east-2.aws.neon.tech/neondb?sslmode=require" --yes
```
Use the **pooled** URL for the app (direct is only for migrations). Get a fresh password from the Neon console each time.

## Rules that still apply
Never merge to `main`, never deploy to or change the shared backend (`pebbles-college-international-schoo`), never touch the Parent Portal, public website or production Neon/Firebase, never print secrets, keep Vercel Authentication on the Admissions preview.
