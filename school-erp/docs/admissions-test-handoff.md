# Admissions isolated test environment — handoff

Branch: `admissions-v1-prototype`. Full procedure: `admissions-test-environment.md` (this file is only the current state).
No secrets belong in this file.

## Done
- Safeguards implemented and tested (CORS flag, `EXPECTED_DATABASE_HOST`, `RUNTIME_MIGRATIONS=off`, `npm run migrate:test-db`, connection-path inventory test). Backend suite: 21 suites, 398 tests passing.
- Neon project `pebbles-admissions-test`, ID `divine-dust-37572522`, region `aws-us-east-2`, database `neondb`, role `neondb_owner`. Created as an account-less claimable project, then **claimed into the owner's Neon account**. It is separate from the school's production Neon project (owner should still compare the endpoint against production once in the Neon console).
  - Direct host: `ep-muddy-paper-bech9tc3.c-9.us-east-2.aws.neon.tech`
  - Pooled host: `ep-muddy-paper-bech9tc3-pooler.c-9.us-east-2.aws.neon.tech`
- Database is empty. **Migrations have NOT been run.** The password saved at creation stopped working after the claim; take a fresh direct (unpooled) connection string from the Neon console.
- Vercel CLI signed in as `moosehova-6389` (team `moosehova-6389s-projects`) in the cloud session only.

## Not done
1. Vercel project `pebbles-admissions-test-backend` (repo `moosehova/Pebbles-College-International-School-System`, branch `admissions-v1-prototype`, root `school-erp/backend`, Production Branch = that branch, no domain). Not created.
2. Firebase test project + private bucket (`FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_STORAGE_BUCKET`). Not created. Uploads stay blocked until it exists.
3. Migrations, demo-admin disablement, test staff account.
4. Backend env vars (set in this order, before any database URL): `JWT_SECRET` (fresh), `EXPECTED_DATABASE_HOST`, `RUNTIME_MIGRATIONS=off`, `CORS_ALLOW_SCHOOL_DEFAULTS=false`, `ADMISSIONS_URL`; then `DATABASE_URL`, then `FIREBASE_*`.
5. `school-erp/admissions-portal/vercel.json` still rewrites `/api/*` to the SHARED production backend. Change it to the test backend URL only after that backend is deployed and verified. Run no registration test before that.
6. End-to-end test checklist (runbook section 9).

## Next commands (run locally, from `school-erp/backend`)
```bash
npm ci
export EXPECTED_DATABASE_HOST=ep-muddy-paper-bech9tc3.c-9.us-east-2.aws.neon.tech
read -rs -p "DATABASE_URL (direct, no -pooler): " DATABASE_URL; export DATABASE_URL; echo
npm run migrate:test-db                                   # dry run: expect 0 applied, 16 pending
npm run migrate:test-db -- --apply --confirm-host=$EXPECTED_DATABASE_HOST
npm run migrate:test-db                                   # expect 16 applied, 0 pending
```
Then run the demo-admin rotation from runbook section 4, and `unset DATABASE_URL EXPECTED_DATABASE_HOST`.

## Rules that still apply
Never merge to `main`, never deploy to or change the shared backend (`pebbles-college-international-schoo`), never touch the Parent Portal, public website or production Neon/Firebase, never print secrets, keep Vercel Authentication on the Admissions preview.
