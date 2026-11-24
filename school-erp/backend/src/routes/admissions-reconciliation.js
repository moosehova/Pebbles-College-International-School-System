/**
 * Admissions storage reconciliation — mounted at /api/admissions/reconciliation
 *
 * All routes require admin or super_admin role.
 * All findings are scoped to req.user.school_id — tenant isolation is enforced
 * on every query.
 *
 * Safety guarantees:
 *   - Reconciliation is entirely read-only: no files are deleted, moved, or modified.
 *   - No database records are deleted or rewritten (outside reconciliation tables).
 *   - storage_path is stored in findings for DBA use but NEVER returned by any
 *     endpoint (every SELECT explicitly omits that column).
 *   - Findings for the same issue are not duplicated across runs (ON CONFLICT DO NOTHING
 *     with RETURNING to count only actual inserts).
 *   - Document scan is bounded at MAX_DOCS_PER_RUN; partial scans are recorded in the
 *     run summary with scan_complete: false and skip unreferenced-file detection.
 *   - Storage error details are sanitized before storage; raw provider messages (which
 *     may contain bucket names, paths, or credentials) go to server logs only.
 *   - Finding review update and admission_activity audit are committed atomically.
 *   - Resolving a reconciliation finding does NOT modify the original
 *     admission_storage_orphans row; that sync must be separately authorized.
 *   - Cursor-based continuation: POST /runs accepts an optional 'cursor' (UUID of the
 *     last document inspected in a previous partial scan) to continue where it left off.
 *     Cursor ownership is validated against the caller's school_id before use.
 */

const router = require('express').Router();
const { body, validationResult } = require('express-validator');
const pool    = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
const storage = require('../utils/storage');

const DEFAULT_LIMIT  = 50;
const MAX_LIMIT      = 200;
const RUNS_LIMIT     = 20;
const RUNS_MAX_LIMIT = 100;

// Per-run document limit. Configurable for tests via RECON_MAX_DOCS env var.
// Scans that hit this limit are recorded as partial (scan_complete: false)
// and do not run unreferenced-file detection (which requires a complete doc set).
let MAX_DOCS_PER_RUN = parseInt(process.env.RECON_MAX_DOCS) || 500;

const VALID_FINDING_TYPES   = ['missing_file', 'unreferenced_file', 'orphan_record', 'storage_failure'];
const VALID_REVIEW_STATUSES = ['pending', 'resolved', 'dismissed'];

// All routes require authentication and admin-level role
router.use(authenticate);
router.use(authorize('admin', 'super_admin'));

// UUID regex for safe path extraction from storage paths
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Allowlist of error codes that are safe to include in DB-stored finding details.
// All other codes are mapped to the generic 'STORAGE_ERROR' sentinel.
// - POSIX codes are standardized and contain no provider-specific information.
// - Our own storage.js codes are defined and controlled by us.
const SAFE_ERROR_CODES = new Set([
  'ENOENT', 'EACCES', 'ENOTDIR', 'EPERM', 'ETIMEDOUT', 'ECONNRESET', 'EIO',
  'STORAGE_AREA_UNAVAILABLE', 'STORAGE_LIST_LIMIT_EXCEEDED', 'STORAGE_READ_ERROR',
]);

// Fixed context descriptions for DB-stored details.
// Keys are internal; values are the human-readable string stored in finding.detail.
// No user-controlled data (filenames, paths, admission IDs) is ever included here.
const CONTEXT_DESCRIPTIONS = {
  document_check:  'checking document storage',
  storage_listing: 'listing storage area',
};

// Returns a safe, staff-readable storage error description suitable for DB storage.
// Sensitive provider detail (bucket names, raw paths, credentials, raw error messages)
// is logged server-side only and never included in the returned string.
function safeStorageDetail(contextKey, err) {
  const rawCode = err.code;
  const safeCode = (rawCode && SAFE_ERROR_CODES.has(rawCode)) ? rawCode : 'STORAGE_ERROR';
  const context  = CONTEXT_DESCRIPTIONS[contextKey] || 'storage operation';
  console.error(`[reconciliation][storage] context="${contextKey}" rawCode=${rawCode}:`, err.message);
  return `Storage check failed (${safeCode}) during ${context}. See server logs for diagnostic detail.`;
}

// ─── POST /runs — start a read-only reconciliation scan ──────────────────────
// Accepts an optional JSON body:
//   { cursor?: string }  — UUID of the last document inspected in a previous partial
//                          scan.  When present, the scan continues from that point.
//                          The cursor must belong to the caller's school (tenant isolation).

router.post('/runs', [
  body('cursor').optional().isUUID().withMessage('cursor must be a valid UUID'),
], async (req, res) => {
  const valErrors = validationResult(req);
  if (!valErrors.isEmpty()) return res.status(400).json({ errors: valErrors.array() });

  const schoolId = req.user.school_id;
  const cursor   = req.body?.cursor || null;

  // Validate cursor ownership before creating the run record — a cursor from
  // another school must be rejected to preserve tenant isolation.
  if (cursor) {
    try {
      const cursorCheck = await pool.query(
        'SELECT id FROM admission_documents WHERE id = $1 AND school_id = $2',
        [cursor, schoolId]
      );
      if (cursorCheck.rowCount === 0) {
        return res.status(400).json({ error: 'Invalid cursor: document not found in this school' });
      }
    } catch (err) {
      console.error('[reconciliation POST /runs cursor-check]', err);
      return res.status(500).json({ error: 'Failed to validate cursor' });
    }
  }

  let runId;
  try {
    const runRow = await pool.query(
      `INSERT INTO admission_reconciliation_runs (school_id, run_by)
       VALUES ($1, $2) RETURNING id`,
      [schoolId, req.user.id]
    );
    runId = runRow.rows[0].id;
  } catch (err) {
    console.error('[reconciliation POST /runs create]', err);
    return res.status(500).json({ error: 'Failed to start reconciliation run' });
  }

  const summary = {
    missing_file:      0,
    unreferenced_file: 0,
    orphan_record:     0,
    storage_failure:   0,
    scan_complete:     true,
    docs_inspected:    0,
    docs_total:        0,
    cursor_next:       null,
  };

  try {
    // ── 1. Load a bounded, consistent snapshot of documents ──────────────────
    // A single query obtains both the total count and the page of documents,
    // preventing the race condition where a document could be inserted or deleted
    // between a separate COUNT query and the page SELECT.
    //
    // COUNT(*) OVER () is a window function evaluated before LIMIT — it always
    // reflects the full set matching the WHERE clause, not just the returned page.
    //
    // When a cursor is supplied, only documents with id > cursor are included;
    // docs_total then reflects the remaining count after the cursor position.
    let docsQuery, docsParams;
    if (cursor) {
      docsQuery = `
        SELECT id, admission_id, storage_path, original_filename, doc_type,
               COUNT(*) OVER () AS docs_total
        FROM admission_documents
        WHERE school_id = $1 AND id > $2
        ORDER BY id
        LIMIT $3`;
      docsParams = [schoolId, cursor, MAX_DOCS_PER_RUN];
    } else {
      docsQuery = `
        SELECT id, admission_id, storage_path, original_filename, doc_type,
               COUNT(*) OVER () AS docs_total
        FROM admission_documents
        WHERE school_id = $1
        ORDER BY id
        LIMIT $2`;
      docsParams = [schoolId, MAX_DOCS_PER_RUN];
    }

    const docsResult = await pool.query(docsQuery, docsParams);
    const docs = docsResult.rows;
    const docsTotal = docs.length > 0 ? parseInt(docs[0].docs_total) : 0;

    summary.docs_total     = docsTotal;
    summary.docs_inspected = docs.length;
    summary.scan_complete  = docs.length >= docsTotal;
    // Provide a resumption cursor when the scan is partial so callers can
    // continue from the last inspected document in a subsequent run.
    summary.cursor_next    = summary.scan_complete
      ? null
      : (docs.length > 0 ? docs[docs.length - 1].id : null);

    // ── 2. Check each document record for a missing / inaccessible file ──────
    for (const doc of docs) {
      let storageCheckErr = null;
      try {
        const exists = await storage.fileExists(doc.storage_path);
        if (!exists) {
          try {
            const ins = await pool.query(
              `INSERT INTO admission_reconciliation_findings
                 (school_id, run_id, finding_type, document_id, admission_id,
                  storage_path, detail)
               VALUES ($1, $2, 'missing_file', $3, $4, $5, $6)
               ON CONFLICT (document_id)
                 WHERE finding_type = 'missing_file'
                   AND review_status = 'pending'
                   AND document_id IS NOT NULL
               DO NOTHING
               RETURNING id`,
              [
                schoolId, runId, doc.id, doc.admission_id, doc.storage_path,
                `Document record (${doc.doc_type}) has no corresponding file in storage.`,
              ]
            );
            if (ins.rowCount > 0) summary.missing_file++;
          } catch (insertErr) {
            if (insertErr.code === '23503') {
              // Document deleted between our SELECT and this INSERT — expected race.
              // Skip gracefully; do not abort the entire reconciliation run.
              console.error(`[reconciliation] skipping stale document ${doc.id} (FK violation on missing_file insert)`);
            } else {
              // Unexpected database error (outage, malformed query, etc.) — rethrow
              // so the run correctly fails rather than silently hiding the problem.
              throw insertErr;
            }
          }
        }
      } catch (err) {
        storageCheckErr = err;
      }

      if (storageCheckErr) {
        // fileExists threw — genuine storage error (permissions, network, etc.)
        // Record a storage_failure finding; do NOT create a missing_file finding.
        try {
          const ins = await pool.query(
            `INSERT INTO admission_reconciliation_findings
               (school_id, run_id, finding_type, document_id, admission_id,
                storage_path, detail)
             VALUES ($1, $2, 'storage_failure', $3, $4, $5, $6)
             RETURNING id`,
            [
              schoolId, runId, doc.id, doc.admission_id, doc.storage_path,
              safeStorageDetail('document_check', storageCheckErr),
            ]
          );
          if (ins.rowCount > 0) summary.storage_failure++;
        } catch (insertErr) {
          if (insertErr.code === '23503') {
            // Document deleted between our SELECT and this INSERT — expected race.
            console.error(`[reconciliation] skipping stale document ${doc.id} (FK violation on storage_failure insert)`);
          } else {
            throw insertErr;
          }
        }
      }
    }

    // ── 3. Unreferenced-file detection (complete, cursor-less scans only) ────
    // Skip when this is a cursor-continuation run (we lack the full doc set)
    // or when the page was truncated (dbPathSet would be incomplete, causing
    // false unreferenced-file findings for documents we never loaded).
    if (!cursor && summary.scan_complete) {
      try {
        const allStoragePaths = await storage.listPrivateAdmissionFiles();
        const dbPathSet = new Set(docs.map(d => d.storage_path));

        const admResult = await pool.query(
          'SELECT id FROM admissions WHERE school_id = $1',
          [schoolId]
        );
        const schoolAdmissionIds = new Set(admResult.rows.map(r => r.id));

        for (const storagePath of allStoragePaths) {
          if (dbPathSet.has(storagePath)) continue;

          // Extract admission_id from canonical path: private-admissions/{adm_id}/{file}
          const parts         = storagePath.split('/');
          const admIdFromPath = parts.length >= 3 ? parts[1] : null;

          if (!admIdFromPath || !UUID_RE.test(admIdFromPath)) continue;
          if (!schoolAdmissionIds.has(admIdFromPath)) continue;

          const ins = await pool.query(
            `INSERT INTO admission_reconciliation_findings
               (school_id, run_id, finding_type, admission_id,
                storage_path, detail)
             VALUES ($1, $2, 'unreferenced_file', $3, $4, $5)
             ON CONFLICT (school_id, storage_path)
               WHERE finding_type = 'unreferenced_file'
                 AND review_status = 'pending'
                 AND storage_path IS NOT NULL
             DO NOTHING
             RETURNING id`,
            [
              schoolId, runId, admIdFromPath, storagePath,
              `File in storage has no matching document record (admission: ${admIdFromPath}).`,
            ]
          );
          if (ins.rowCount > 0) summary.unreferenced_file++;
        }
      } catch (listErr) {
        // Storage listing failed — record as storage_failure and mark scan incomplete.
        const ins = await pool.query(
          `INSERT INTO admission_reconciliation_findings
             (school_id, run_id, finding_type, detail)
           VALUES ($1, $2, 'storage_failure', $3)
           RETURNING id`,
          [schoolId, runId, safeStorageDetail('storage_listing', listErr)]
        );
        if (ins.rowCount > 0) summary.storage_failure++;
        summary.scan_complete = false;
      }
    }

    // ── 4. Report unreviewed storage orphans ──────────────────────────────────
    const orphans = await pool.query(
      `SELECT id, admission_id, original_filename, error_detail
       FROM admission_storage_orphans
       WHERE school_id = $1 AND reviewed = false`,
      [schoolId]
    );

    for (const orphan of orphans.rows) {
      const ins = await pool.query(
        `INSERT INTO admission_reconciliation_findings
           (school_id, run_id, finding_type, admission_id, orphan_id, detail)
         VALUES ($1, $2, 'orphan_record', $3, $4, $5)
         ON CONFLICT (orphan_id)
           WHERE finding_type = 'orphan_record'
             AND review_status = 'pending'
             AND orphan_id IS NOT NULL
         DO NOTHING
         RETURNING id`,
        [
          schoolId, runId, orphan.admission_id, orphan.id,
          `Unreviewed storage orphan: "${orphan.original_filename || 'unknown'}" — ${orphan.error_detail || 'no detail'}.`,
        ]
      );
      if (ins.rowCount > 0) summary.orphan_record++;
    }

    // ── Complete the run ──────────────────────────────────────────────────────
    await pool.query(
      `UPDATE admission_reconciliation_runs
       SET status = 'completed', completed_at = now(), summary = $1
       WHERE id = $2`,
      [summary, runId]
    );

    res.status(201).json({ run_id: runId, status: 'completed', summary });

  } catch (err) {
    await pool.query(
      `UPDATE admission_reconciliation_runs
       SET status = 'failed', completed_at = now(), error_detail = $1
       WHERE id = $2`,
      [err.message, runId]
    ).catch(() => {});
    console.error('[reconciliation POST /runs]', err);
    res.status(500).json({ error: 'Reconciliation failed' });
  }
});

// ─── GET /runs — list reconciliation runs for this school ────────────────────
// error_detail is intentionally excluded from SELECT (may contain internal info).

router.get('/runs', async (req, res) => {
  try {
    const lim = Math.min(Math.max(parseInt(req.query.limit) || RUNS_LIMIT, 1), RUNS_MAX_LIMIT);
    const off = Math.max(parseInt(req.query.offset) || 0, 0);

    const r = await pool.query(
      `SELECT id, run_by, started_at, completed_at, status, summary
       FROM admission_reconciliation_runs
       WHERE school_id = $1
       ORDER BY started_at DESC
       LIMIT $2 OFFSET $3`,
      [req.user.school_id, lim, off]
    );

    const countRow = await pool.query(
      'SELECT COUNT(*) FROM admission_reconciliation_runs WHERE school_id = $1',
      [req.user.school_id]
    );

    res.json({ runs: r.rows, total: parseInt(countRow.rows[0].count), limit: lim, offset: off });
  } catch (err) {
    console.error('[reconciliation GET /runs]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─── GET /findings — list findings with filtering and pagination ──────────────
// storage_path is intentionally excluded from every SELECT in this endpoint.

router.get('/findings', async (req, res) => {
  try {
    const lim = Math.min(Math.max(parseInt(req.query.limit) || DEFAULT_LIMIT, 1), MAX_LIMIT);
    const off = Math.max(parseInt(req.query.offset) || 0, 0);

    const params = [req.user.school_id];
    let where = 'school_id = $1';

    if (req.query.finding_type && VALID_FINDING_TYPES.includes(req.query.finding_type)) {
      params.push(req.query.finding_type);
      where += ` AND finding_type = $${params.length}`;
    }
    if (req.query.review_status && VALID_REVIEW_STATUSES.includes(req.query.review_status)) {
      params.push(req.query.review_status);
      where += ` AND review_status = $${params.length}`;
    }
    if (req.query.run_id) {
      params.push(req.query.run_id);
      where += ` AND run_id = $${params.length}`;
    }

    const countParams = [...params];
    params.push(lim, off);

    const r = await pool.query(
      // storage_path is deliberately excluded
      `SELECT id, run_id, finding_type, document_id, admission_id, orphan_id,
              detail, review_status, reviewed_by, reviewed_at, review_note, created_at
       FROM admission_reconciliation_findings
       WHERE ${where}
       ORDER BY created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    const countRow = await pool.query(
      `SELECT COUNT(*) FROM admission_reconciliation_findings WHERE ${where}`,
      countParams
    );

    res.json({ findings: r.rows, total: parseInt(countRow.rows[0].count), limit: lim, offset: off });
  } catch (err) {
    console.error('[reconciliation GET /findings]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─── PATCH /findings/:id — record manual review status ───────────────────────
// The finding update and the admission_activity audit record are committed in a
// single transaction so the audit never silently fails.
//
// IMPORTANT: resolving an orphan_record finding does NOT touch the original
// admission_storage_orphans row. Any synchronization with that table must be
// separately specified and authorized.

router.patch('/findings/:id', [
  body('review_status').isIn(['resolved', 'dismissed'])
    .withMessage('review_status must be "resolved" or "dismissed"'),
  body('review_note').optional().trim(),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const { review_status, review_note } = req.body;

  // pool.connect() is inside the try so a connection acquisition failure is
  // handled gracefully and returns a controlled 500 response.
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');

    // 1. Update the finding — must be pending and belong to this school.
    const r = await client.query(
      // storage_path is deliberately excluded from RETURNING
      `UPDATE admission_reconciliation_findings
       SET review_status = $1,
           reviewed_by   = $2,
           reviewed_at   = now(),
           review_note   = $3
       WHERE id = $4
         AND school_id = $5
         AND review_status = 'pending'
       RETURNING id, run_id, finding_type, document_id, admission_id, orphan_id,
                 detail, review_status, reviewed_by, reviewed_at, review_note, created_at`,
      [review_status, req.user.id, review_note || null, req.params.id, req.user.school_id]
    );

    if (!r.rows[0]) {
      await client.query('ROLLBACK');
      // Distinguish 404 (not found / wrong school) from 409 (already reviewed)
      const check = await pool.query(
        'SELECT review_status FROM admission_reconciliation_findings WHERE id=$1 AND school_id=$2',
        [req.params.id, req.user.school_id]
      );
      if (!check.rows[0]) return res.status(404).json({ error: 'Finding not found' });
      return res.status(409).json({ error: 'Finding has already been reviewed' });
    }

    const finding = r.rows[0];

    // 2. Insert audit record — required when finding has an admission.
    //    This runs inside the same transaction; a failure rolls back the update too.
    if (finding.admission_id) {
      await client.query(
        `INSERT INTO admission_activity
           (school_id, admission_id, action, actor_id, actor_role, note)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          req.user.school_id, finding.admission_id,
          `reconciliation_finding_${review_status}`,
          req.user.id, req.user.role,
          review_note || `Reconciliation finding ${review_status}: ${finding.finding_type}`,
        ]
      );
    }

    await client.query('COMMIT');
    res.json(finding);

  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('[reconciliation PATCH /findings/:id]', err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    if (client) client.release();
  }
});

module.exports = router;
// Test-only helpers — allow setting a smaller MAX_DOCS_PER_RUN in a test suite
// without reloading the module. These are intentionally not documented as part
// of the public API.
module.exports._setMaxDocsForTest = (n) => { MAX_DOCS_PER_RUN = n; };
module.exports._resetMaxDocs      = ()  => { MAX_DOCS_PER_RUN = parseInt(process.env.RECON_MAX_DOCS) || 500; };
