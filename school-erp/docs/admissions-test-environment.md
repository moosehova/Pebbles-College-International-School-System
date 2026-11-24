# Admissions isolated test environment — runbook (Phase 2.6)

Code under test: branch `admissions-v1-prototype`, commit `3219577f2d9deab7425110d33a286d2be7afd7d9`.
Nothing here touches the shared school backend, its database, `main`, the Parent Portal or the public website.

## Isolation boundaries (all must hold before anything is deployed)
| Resource | Test environment | Must NOT be |
|---|---|---|
| Vercel project | NEW `pebbles-admissions-test-backend` (root dir `school-erp/backend`) | `pebbles-college-international-schoo` (shared) |
| Database | NEW Postgres project/database with its own credentials, empty | production Neon project/endpoint |
| Storage | NEW Firebase project + bucket | production bucket |
| Email | console-only (no `RESEND_API_KEY`, no `SMTP_*`) | any real mailbox |
| Secrets | freshly generated for this project | copied from production |

## Backend environment variables (names only; set on the NEW project only)
Required: `DATABASE_URL`, `JWT_SECRET` (new, >=48 random bytes), `NODE_ENV=production`,
`ADMISSIONS_URL` (exact origin of the Admissions preview), `FRONTEND_URL` (same origin; the
ERP/staff origin used for CORS + reset links, leave non-production values only).
Optional: `ADMISSIONS_PREVIEW_ORIGINS` (exact https origins only), `JWT_EXPIRES_IN`, `MAIL_FROM`.
Storage (all four, from a TEST Firebase project): `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`,
`FIREBASE_PRIVATE_KEY`, `FIREBASE_STORAGE_BUCKET`.
Leave UNSET: `RESEND_API_KEY`, `SMTP_*`, `LENCO_*`, `TWILIO_*`, `META_WHATSAPP_*`, `DEMO_MODE`, `TRUNCATE_DEMO`.
Not used by the code: `CSRF_SECRET` (CSRF is a random double-submit cookie token; there is no secret to configure).

## Database
1. Create the new database; record host + database name (never the password).
2. Confirm host/db differ from production's `NEON_EXPECTED_HOST`.
3. From a trusted machine with `DATABASE_URL` pointing at the TEST database only:
   `cd school-erp/backend && node scripts/migrate.js && node scripts/run-migrations.js`
   (schema.sql base, then 16 runtime migrations — the 9 Admissions ones are additive; the only
   data-touching statements are a backfill `UPDATE admissions … WHERE stage='pending'` and
   `setval` on two sequences, both no-ops on an empty database).
4. `VERCEL_ENV=production node scripts/deploy-setup.js` must print "All migrations are applied".
5. `schema.sql` seeds a demo admin with a publicly documented password. Rotate it before the
   backend is reachable (or delete it) — the test backend URL is public.

## Email inspection
With no provider configured the mailer logs the message (including the verification link) to the
Vercel runtime logs of the test backend. Use only `@test.internal` addresses.

## Frontend
Admissions preview `vercel.json` rewrites `/api/*` to the backend URL. Point it at the TEST backend
URL (one-line change in `school-erp/admissions-portal/vercel.json`) only once that URL exists.
Keep Vercel Authentication enabled on the preview.

## Verification checklist
Health `GET /health`; CORS preflight allowed for the exact preview origin and refused for others;
register → inactive in DB → link in logs → set password → login → refresh → logout/login;
application draft/save/refresh/submit; upload (private path, signed URL only); staff review,
document request, assessment, approval → student + enrolment + parent link;
cross-school, ownership, role separation, duplicate/expired/reused token checks.
