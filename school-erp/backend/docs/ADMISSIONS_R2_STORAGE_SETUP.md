# Admissions preview: Cloudflare R2 private storage

This configuration is for the isolated Admissions preview only. Production must continue using its existing Firebase configuration until a separately reviewed production storage migration is approved.

## 1. Create a private R2 bucket

1. In Cloudflare, open **Storage & databases → R2 → Overview**.
2. Activate the R2 subscription if Cloudflare prompts you to do so.
3. Create a bucket named **pebbles-admissions-preview**.
4. Keep the bucket private. Do not enable public access or attach a public custom domain.

## 2. Create a bucket-scoped S3 API token

1. Open **Manage R2 API Tokens**.
2. Create an API token with **Object Read & Write** permission.
3. Restrict its scope to the **pebbles-admissions-preview** bucket only.
4. Copy the Access Key ID and Secret Access Key immediately. Cloudflare does not show the secret again.

The Object Read & Write scope is required for private document upload, signed download, existence checks, and listing during storage reconciliation.

## 3. Add preview-only Vercel environment variables

Open the Admissions backend Vercel project, then **Settings → Environment Variables**. Add all variables below with the **Preview** target only. Do not select Production or Development.

| Variable | Value |
| --- | --- |
| STORAGE_PROVIDER | r2 |
| R2_ACCOUNT_ID | Cloudflare account ID |
| R2_ACCESS_KEY_ID | Access Key ID from the R2 token |
| R2_SECRET_ACCESS_KEY | Secret Access Key from the R2 token |
| R2_BUCKET_NAME | pebbles-admissions-preview |

The endpoint is derived from the account ID as https://ACCOUNT_ID.r2.cloudflarestorage.com. No browser-side credentials or public bucket settings are needed.

## 4. Verify

After the variables are saved, redeploy the admissions-deploy preview. Confirm /api/health reports private_storage_ready: true and storage_provider: "r2". Then upload a dummy PDF from the parent portal and verify:

- The upload returns success and creates an admission_documents row.
- The staff portal can open the document through a short-lived signed URL.
- A non-authenticated request cannot list or read the bucket.
- Storage reconciliation can list all private-admissions/ objects.

Do not upload real student records to the preview bucket. Use dummy documents for acceptance testing.

## 5. Production boundary

The application selects R2 only when STORAGE_PROVIDER=r2 is explicitly set. Leave that variable unset in Production. No production Firebase values, production database variables, or production deployment settings should be changed for this preview integration.

R2 has free monthly allowances for standard storage and operations, but it requires an active R2 subscription and usage beyond the free allowance is billable. Review Cloudflare's current R2 pricing before activation.
