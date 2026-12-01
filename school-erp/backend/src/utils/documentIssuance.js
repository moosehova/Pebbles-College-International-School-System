/**
 * Document Issuance Service
 *
 * Provides stable QR-backed identity for school-issued documents.
 * Each document (invoice, receipt, payslip) gets a cryptographically random
 * token on first download. Subsequent downloads of the same document reuse
 * the same token and therefore the same QR URL.
 *
 * Historical documents (downloaded before this feature was deployed) never
 * contained a QR — they simply cannot be verified. New downloads of those
 * same source records will create an issuance record and get a live QR
 * going forward. There is no back-fill of old PDFs.
 *
 * Token storage: the raw 64-hex-character token is stored in the database.
 * The table is never directly exposed to the public. The QR URL embeds the
 * raw token (bearer link). The verification endpoint looks up by token.
 * Rate limiting on the verification endpoint mitigates enumeration attempts.
 *
 * VERSION INTEGRITY NOTE: PDFs are rendered from the stored snapshot for
 * immutable financial figures (salary lines, payment amount). Identity and
 * administrative fields (name, school name, bank details) still come from the
 * live row so that corrections propagate to future downloads. The verification
 * page shows only document_number and issued_at (never amounts).
 */

const crypto = require('crypto');

/**
 * Returns the public verification base URL (first entry in FRONTEND_URL).
 * Falls back to localhost:5173 for local development.
 */
function getVerifyBase() {
  const raw = process.env.FRONTEND_URL || 'http://localhost:5173';
  return raw.split(',')[0].trim().replace(/\/$/, '');
}

/**
 * Returns the full verification URL for a raw token.
 * @param {string} token — 64-char hex token
 */
function getVerificationUrl(token) {
  return `${getVerifyBase()}/verify/${token}`;
}

/**
 * Finds an existing active issuance for the given source document, or creates
 * a new one. Returns { issuance, token } where token is the raw hex string
 * embedded in the QR URL.
 *
 * @param {import('pg').Pool} pool
 * @param {{
 *   schoolId: string,
 *   documentType: 'invoice'|'receipt'|'payslip'|'payment_voucher',
 *   sourceId: string,   — UUID of the invoice/payment/payroll_item row
 *   documentNumber: string,  — human-readable number e.g. "INV-2026-A1B2C3"
 *   issuedBy: string|null,   — user UUID
 *   snapshot: object         — immutable field values at issuance time
 * }}
 */
async function getOrCreateIssuance(pool, { schoolId, documentType, sourceId, documentNumber, issuedBy, snapshot }) {
  // Look for any existing issuance (including revoked/superseded) — we must
  // detect those explicitly rather than falling through to a new INSERT that
  // will conflict on UNIQUE(school_id, document_type, source_id, version).
  const existing = await pool.query(
    `SELECT * FROM document_issuances
     WHERE school_id = $1 AND document_type = $2 AND source_id = $3
     ORDER BY version DESC LIMIT 1`,
    [schoolId, documentType, sourceId]
  );

  if (existing.rows[0]) {
    if (existing.rows[0].status === 'active') {
      return { issuance: existing.rows[0], token: existing.rows[0].token };
    }
    const notActiveErr = new Error(`Document issuance is ${existing.rows[0].status}`);
    notActiveErr.code = 'ISSUANCE_NOT_ACTIVE';
    notActiveErr.issuanceStatus = existing.rows[0].status;
    throw notActiveErr;
  }

  // Create a new issuance with a fresh random token.
  const token = crypto.randomBytes(32).toString('hex'); // 64 hex chars

  const result = await pool.query(
    `INSERT INTO document_issuances
       (school_id, document_type, source_id, document_number, version, issued_by, token, snapshot)
     VALUES ($1, $2, $3, $4, 1, $5, $6, $7)
     ON CONFLICT (school_id, document_type, source_id, version) DO NOTHING
     RETURNING *`,
    [schoolId, documentType, sourceId, documentNumber, issuedBy || null, token, JSON.stringify(snapshot)]
  );

  if (result.rows[0]) {
    return { issuance: result.rows[0], token };
  }

  // Race: another request created it between our SELECT and INSERT.
  // Re-check without status filter so a concurrent revocation is caught.
  const retry = await pool.query(
    `SELECT * FROM document_issuances
     WHERE school_id = $1 AND document_type = $2 AND source_id = $3
     ORDER BY version DESC LIMIT 1`,
    [schoolId, documentType, sourceId]
  );
  if (!retry.rows[0]) {
    throw new Error('Document issuance race condition: record vanished after INSERT conflict');
  }
  if (retry.rows[0].status !== 'active') {
    const retryErr = new Error(`Document issuance is ${retry.rows[0].status}`);
    retryErr.code = 'ISSUANCE_NOT_ACTIVE';
    retryErr.issuanceStatus = retry.rows[0].status;
    throw retryErr;
  }
  return { issuance: retry.rows[0], token: retry.rows[0].token };
}

module.exports = { getOrCreateIssuance, getVerificationUrl };
