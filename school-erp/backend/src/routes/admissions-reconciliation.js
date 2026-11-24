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
 *
 * Scan sessions (cursor-based continuation):
 *   - POST /runs with no cursor starts a new session and returns a session_id.
 *   - POST /runs with cursor + session_id continues a prior partial scan.
 *   - The cursor is validated against the last run's cursor_next for that session;
 *     arbitrary document UUIDs not issued as cursor_next are rejected.
 *   - Unreferenced-file detection runs on the final page of any complete scan
 *     (single-page or multi-page). The comparison queries the full school document
 *     set in the DB in batches — no unlimited in-memory load.
 *   - Storage listing errors are caught separately; unexpected DB errors in the
 *     comparison propagate so the run fails rather than silently misfiling them.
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
// and do not run unreferenced-file detection.
let MAX_DOCS_PER_RUN = parseInt(process.env.RECON_MAX_DOCS) || 500;

// Batch size for the unreferenced-file DB comparison.
// Each batch queries admission_documents with a NOT EXISTS subquery — bounded
// by storage file count (max FIREBASE_LIST_MAX = 10 000), not document count.
const UNREF_BATCH_SIZE = 500;

const VALID_FINDING_TYPES   = ['missing_file', 'unreferenced_file', 'orphan_record', 'storage_failure'];
const VALID_REVIEW_STATUSES = ['pending', 'resolved', 'dismissed'];

// All routes require authentication and admin-level role
router.use(authenticate);
router.use(authorize('admin', 'super_admin'));

// UUID regex for safe path extraction from storage paths
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Allowlist of error codes that are safe to include in DB-stored finding details.
// All other codes are mapped to the generic 'STORAGE_ERROR' sentinel.
const SAFE_ERROR_CODES = new Set([
  'ENOENT', 'EACCES', 'ENOTDIR', 'EPERM', 'ETIMEDOUT', 'ECONNRESET', 'EIO',
  'STORAGE_AREA_UNAVAILABLE', 'STORAGE_LIST_LIMIT_EXCEEDED', 'STORAGE_READ_ERROR',
]);

// Fixed context descriptions for DB-stored details.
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

// ─── POST /runs — start or continue a read-only reconciliation scan ──────────
//
// First run (no cursor): generates a new session_id and starts from the first
//   document. Returns session_id in the response body.
//
// Continuation run (cursor + session_id): validates that cursor was issued as
//   cursor_next by any completed partial run in the same session for this school.
//   Cursor replay is intentionally supported: re-sending a prior cursor re-scans
//   the same document range (WHERE id > cursor ORDER BY id), so it cannot skip
//   uninspected documents. Resumes from the document after cursor.
//
// Unreferenced-file detection: runs on the final page of any complete scan
//   (scan_complete = true), whether single-page or the last page of a session.
//   The DB comparison queries admission_documents in batches — not from the
//   current page docs — so multi-page sessions see the full document set.
//
// Error isolation: storage listing failures are caught and recorded as
//   storage_failure findings (marking scan incomplete). Unexpected DB errors
//   in the comparison propagate so the run correctly fails.

router.post('/runs', [
  body('cursor').optional().matches(UUID_RE).withMessage('cursor must be a valid UUID'),
  body('session_id').optional().matches(UUID_RE).withMessage('session_id must be a valid UUID'),
], async (req, res) => {
  const valErrors = validationResult(req);
  if (!valErrors.isEmpty()) return res.status(400).json({ errors: valErrors.array() });

  const schoolId  = req.user.school_id;
  const cursor    = req.body?.cursor     || null;
  const sessionId = req.body?.session_id || null;

  // cursor requires session_id — without it we cannot validate provenance.
  if (cursor && !sessionId) {
    return res.status(400).json({ error: 'session_id is required when cursor is provided' });
  }

  // Validate cursor provenance: accept any completed run in this session that
  // issued this cursor as cursor_next.  Cursor replay is intentionally supported —
  // re-sending a prior cursor uses WHERE id > cursor ORDER BY id so it re-scans
  // the same range and cannot skip uninspected documents.  What is enforced: the
  // cursor must have been genuinely issued by the server for this school+session,
  // preventing arbitrary document UUIDs from being used as cursors.
  if (cursor && sessionId) {
    try {
      const priorRun = await pool.query(
        `SELECT id FROM admission_reconciliation_runs
         WHERE school_id  = $1
           AND session_id = $2
           AND status     = 'completed'
           AND summary->>'cursor_next' = $3
         LIMIT 1`,
        [schoolId, sessionId, cursor]
      );
      if (priorRun.rowCount === 0) {
        return res.status(400).json({
          error: 'Invalid cursor: not issued by a prior partial scan for this session',
        });
      }
    } catch (err) {
      console.error('[reconciliation POST /runs cursor-check]', err);
      return res.status(500).json({ error: 'Failed to validate cursor' });
    }
  }

  // Create the run record.
  //   First run:        session_id generated by DB (gen_random_uuid()).
  //   Continuation run: client-supplied session_id forwarded.
  let runId;
  let activeSessionId;
  try {
    const runRow = await pool.query(
      cursor
        ? `INSERT INTO admission_reconciliation_runs (school_id, run_by, session_id)
           VALUES ($1, $2, $3) RETURNING id, session_id`
        : `INSERT INTO admission_reconciliation_runs (school_id, run_by, session_id)
           VALUES ($1, $2, gen_random_uuid()) RETURNING id, session_id`,
      cursor ? [schoolId, req.user.id, sessionId] : [schoolId, req.user.id]
    );
    runId          = runRow.rows[0].id;
    activeSessionId = runRow.rows[0].session_id;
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
    session_id:        activeSessionId,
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
    // For cursor runs, docs_total reflects the remaining count after the cursor.
    // scan_complete = (docs returned >= docs_total) covers both single-page and
    // the final page of a multi-page session.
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
              console.error(`[reconciliation] skipping stale document ${doc.id} (FK violation on missing_file insert)`);
            } else {
              throw insertErr;
            }
          }
        }
      } catch (err) {
        storageCheckErr = err;
      }

      if (storageCheckErr) {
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
            console.error(`[reconciliation] skipping stale document ${doc.id} (FK violation on storage_failure insert)`);
          } else {
            throw insertErr;
          }
        }
      }
    }

    // ── 3. Unreferenced-file detection ────────────────────────────────────────
    // Runs whenever the document scan is complete (scan_complete = true).
    // This covers both single-page scans and the final page of a multi-page
    // session — the trigger is completion, not the absence of a cursor.
    //
    // The DB comparison queries admission_documents in batches using NOT EXISTS
    // subqueries. This correctly reflects the full school document set regardless
    // of which page was just scanned, and avoids loading all document paths into
    // Node.js memory.
    //
    // Error isolation:
    //   - Storage listing errors → storage_failure finding + scan_complete = false.
    //     The listing is a storage operation; its failure is a storage event.
    //   - Unexpected DB errors in the comparison (admissions query, finding INSERT,
    //     NOT EXISTS batch query) are NOT caught here — they propagate to the outer
    //     try/catch so the run is recorded as failed rather than completing with a
    //     misleadingly successful summary.
    if (summary.scan_complete) {
      // ── 3a. Storage listing — isolate storage errors ─────────────────────
      let allStoragePaths = null;
      try {
        allStoragePaths = await storage.listPrivateAdmissionFiles();
      } catch (listErr) {
        const ins = await pool.query(
          `INSERT INTO admission_reconciliation_findings
             (school_id, run_id, finding_type, detail)
           VALUES ($1, $2, 'storage_failure', $3)
           RETURNING id`,
          [schoolId, runId, safeStorageDetail('storage_listing', listErr)]
        );
        if (ins.rowCount > 0) summary.storage_failure++;
        summary.scan_complete = false;
        // allStoragePaths remains null — skip the comparison
      }

      // ── 3b. DB comparison — let unexpected errors propagate ───────────────
      if (allStoragePaths !== null) {
        // All admission IDs for this school — used to scope unreferenced paths
        // to this tenant only.
        const admResult = await pool.query(
          'SELECT id FROM admissions WHERE school_id = $1',
          [schoolId]
        );
        const schoolAdmissionIds = new Set(admResult.rows.map(r => r.id));

        // Process storage paths in bounded batches. For each batch, a single
        // NOT EXISTS query identifies paths absent from admission_documents
        // across the ENTIRE school document set (not just the current page).
        for (let i = 0; i < allStoragePaths.length; i += UNREF_BATCH_SIZE) {
          const batch = allStoragePaths.slice(i, i + UNREF_BATCH_SIZE);

          const unrefResult = await pool.query(
            `SELECT sp FROM unnest($1::text[]) AS sp
             WHERE NOT EXISTS (
               SELECT 1 FROM admission_documents
               WHERE school_id = $2 AND storage_path = sp
             )`,
            [batch, schoolId]
          );

          for (const { sp: storagePath } of unrefResult.rows) {
            const parts         = storagePath.split('/');
            const admIdFromPath = parts.length >= 3 ? parts[1] : null;

            if (!admIdFromPath || !UUID_RE.test(admIdFromPath)) continue;
            if (!schoolAdmissionIds.has(admIdFromPath)) continue;

            // Any error here (DB outage, constraint violation, etc.) propagates
            // to the outer handler — not silently recorded as a storage_failure.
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
        }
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

    res.status(201).json({
      run_id:     runId,
      session_id: activeSessionId,
      status:     'completed',
      summary,
    });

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
// without reloading the module.
module.exports._setMaxDocsForTest = (n) => { MAX_DOCS_PER_RUN = n; };
module.exports._resetMaxDocs      = ()  => { MAX_DOCS_PER_RUN = parseInt(process.env.RECON_MAX_DOCS) || 500; };
