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
 * VERSION INTEGRITY NOTE: PDFs are rendered from live database rows, not from
 * the stored snapshot. The snapshot field captures key figures at issuance time
 * for audit purposes, but is not currently used when re-generating the PDF.
 * Consequently, if an invoice or receipt is edited after first download, a
 * subsequent download will show updated figures under the same QR code. The
 * verification page shows only document_number and issued_at (never amounts),
 * so the QR cannot be used to assert that a specific dollar figure is correct.
 * Rendering from snapshot on re-download is a planned future improvement.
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
 *   documentType: 'invoice'|'receipt'|'payslip',
 *   sourceId: string,   — UUID of the invoice/payment/payroll_item row
 *   documentNumber: string,  — human-readable number e.g. "INV-2026-A1B2C3"
 *   issuedBy: string|null,   — user UUID
 *   snapshot: object         — immutable field values at issuance time
 * }}
 */
async function getOrCreateIssuance(pool, { schoolId, documentType, sourceId, documentNumber, issuedBy, snapshot }) {
  // Look for an existing active issuance for this source record.
  const existing = await pool.query(
    `SELECT * FROM document_issuances
     WHERE school_id = $1 AND document_type = $2 AND source_id = $3 AND status = 'active'
     ORDER BY version ASC LIMIT 1`,
    [schoolId, documentType, sourceId]
  );

  if (existing.rows[0]) {
    return { issuance: existing.rows[0], token: existing.rows[0].token };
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

  // Race condition: another request created it between our SELECT and INSERT.
  const retry = await pool.query(
    `SELECT * FROM document_issuances
     WHERE school_id = $1 AND document_type = $2 AND source_id = $3 AND status = 'active'
     ORDER BY version ASC LIMIT 1`,
    [schoolId, documentType, sourceId]
  );
  return { issuance: retry.rows[0], token: retry.rows[0].token };
}

module.exports = { getOrCreateIssuance, getVerificationUrl };
