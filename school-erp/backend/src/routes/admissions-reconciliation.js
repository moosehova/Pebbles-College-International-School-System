/**
 * Admissions storage reconciliation — mounted at /api/admissions/reconciliation
 *
 * All routes require admin or super_admin role.
 * All findings are scoped to req.user.school_id — tenant isolation is enforced
 * on every query.
 *
 * Safety guarantees:
 *   - Reconciliation is entirely read-only: no files are deleted, moved, or modified.
 *   - No database records are deleted or rewritten.
 *   - storage_path is stored in findings for DBA use but NEVER returned by any
 *     endpoint (every SELECT explicitly omits that column).
 *   - Findings for the same issue are not duplicated across runs (ON CONFLICT DO NOTHING).
 */

const router = require('express').Router();
const { body, validationResult } = require('express-validator');
const pool   = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
const storage = require('../utils/storage');

const DEFAULT_LIMIT  = 50;
const MAX_LIMIT      = 200;
const RUNS_LIMIT     = 20;
const RUNS_MAX_LIMIT = 100;

const VALID_FINDING_TYPES  = ['missing_file', 'unreferenced_file', 'orphan_record', 'storage_failure'];
const VALID_REVIEW_STATUSES = ['pending', 'resolved', 'dismissed'];

// All routes require authentication and admin-level role
router.use(authenticate);
router.use(authorize('admin', 'super_admin'));

// UUID regex for safe path extraction
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ─── POST /runs — start a read-only reconciliation scan ──────────────────────

router.post('/runs', async (req, res) => {
  const schoolId = req.user.school_id;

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

  const counts = { missing_file: 0, unreferenced_file: 0, orphan_record: 0, storage_failure: 0 };

  try {
    // ── 1. Load all document records for this school ─────────────────────────
    const docsResult = await pool.query(
      `SELECT id, admission_id, storage_path, original_filename, doc_type
       FROM admission_documents WHERE school_id = $1`,
      [schoolId]
    );
    const docs = docsResult.rows;

    // ── 2. Check each document record for a missing file ─────────────────────
    for (const doc of docs) {
      try {
        const exists = await storage.fileExists(doc.storage_path);
        if (!exists) {
          await pool.query(
            `INSERT INTO admission_reconciliation_findings
               (school_id, run_id, finding_type, document_id, admission_id,
                storage_path, detail)
             VALUES ($1, $2, 'missing_file', $3, $4, $5, $6)
             ON CONFLICT (document_id)
               WHERE finding_type = 'missing_file'
                 AND review_status = 'pending'
                 AND document_id IS NOT NULL
             DO NOTHING`,
            [
              schoolId, runId, doc.id, doc.admission_id, doc.storage_path,
              `Document record "${doc.original_filename}" (${doc.doc_type}) has no corresponding file in storage.`,
            ]
          );
          counts.missing_file++;
        }
      } catch (storageErr) {
        await pool.query(
          `INSERT INTO admission_reconciliation_findings
             (school_id, run_id, finding_type, document_id, admission_id,
              storage_path, detail)
           VALUES ($1, $2, 'storage_failure', $3, $4, $5, $6)`,
          [
            schoolId, runId, doc.id, doc.admission_id, doc.storage_path,
            `Storage access failed while checking "${doc.original_filename}": ${storageErr.message}`,
          ]
        );
        counts.storage_failure++;
      }
    }

    // ── 3. Check for unreferenced files in storage ────────────────────────────
    try {
      const allStoragePaths = await storage.listPrivateAdmissionFiles();
      const dbPathSet = new Set(docs.map(d => d.storage_path));

      // Build set of admission IDs that belong to this school (for path attribution)
      const admResult = await pool.query(
        'SELECT id FROM admissions WHERE school_id = $1',
        [schoolId]
      );
      const schoolAdmissionIds = new Set(admResult.rows.map(r => r.id));

      for (const storagePath of allStoragePaths) {
        if (dbPathSet.has(storagePath)) continue; // has a matching DB record

        // Extract admission_id from path: 'private-admissions/{admission_id}/{filename}'
        const parts = storagePath.split('/');
        const admIdFromPath = parts.length >= 3 ? parts[1] : null;

        // Only report files attributable to this school's admissions
        if (!admIdFromPath || !UUID_RE.test(admIdFromPath)) continue;
        if (!schoolAdmissionIds.has(admIdFromPath)) continue;

        await pool.query(
          `INSERT INTO admission_reconciliation_findings
             (school_id, run_id, finding_type, admission_id,
              storage_path, detail)
           VALUES ($1, $2, 'unreferenced_file', $3, $4, $5)
           ON CONFLICT (school_id, storage_path)
             WHERE finding_type = 'unreferenced_file'
               AND review_status = 'pending'
               AND storage_path IS NOT NULL
           DO NOTHING`,
          [
            schoolId, runId, admIdFromPath,
            storagePath,
            `File in storage has no matching document record (admission: ${admIdFromPath}).`,
          ]
        );
        counts.unreferenced_file++;
      }
    } catch (listErr) {
      await pool.query(
        `INSERT INTO admission_reconciliation_findings
           (school_id, run_id, finding_type, detail)
         VALUES ($1, $2, 'storage_failure', $3)`,
        [schoolId, runId, `Failed to list storage files: ${listErr.message}`]
      );
      counts.storage_failure++;
    }

    // ── 4. Report existing unreviewed storage orphans ─────────────────────────
    const orphans = await pool.query(
      `SELECT id, admission_id, original_filename, error_detail
       FROM admission_storage_orphans
       WHERE school_id = $1 AND reviewed = false`,
      [schoolId]
    );

    for (const orphan of orphans.rows) {
      await pool.query(
        `INSERT INTO admission_reconciliation_findings
           (school_id, run_id, finding_type, admission_id, orphan_id, detail)
         VALUES ($1, $2, 'orphan_record', $3, $4, $5)
         ON CONFLICT (orphan_id)
           WHERE finding_type = 'orphan_record'
             AND review_status = 'pending'
             AND orphan_id IS NOT NULL
         DO NOTHING`,
        [
          schoolId, runId, orphan.admission_id, orphan.id,
          `Unreviewed storage orphan: "${orphan.original_filename || 'unknown'}" — ${orphan.error_detail || 'no detail'}.`,
        ]
      );
      counts.orphan_record++;
    }

    // ── Complete the run ──────────────────────────────────────────────────────
    await pool.query(
      `UPDATE admission_reconciliation_runs
       SET status = 'completed', completed_at = now(), summary = $1
       WHERE id = $2`,
      [counts, runId]
    );

    res.status(201).json({ run_id: runId, status: 'completed', summary: counts });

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

router.patch('/findings/:id', [
  body('review_status').isIn(['resolved', 'dismissed'])
    .withMessage('review_status must be "resolved" or "dismissed"'),
  body('review_note').optional().trim(),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const { review_status, review_note } = req.body;

  try {
    const r = await pool.query(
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
      const check = await pool.query(
        'SELECT review_status FROM admission_reconciliation_findings WHERE id=$1 AND school_id=$2',
        [req.params.id, req.user.school_id]
      );
      if (!check.rows[0]) return res.status(404).json({ error: 'Finding not found' });
      return res.status(409).json({ error: 'Finding has already been reviewed' });
    }

    const finding = r.rows[0];

    // If this is an orphan_record finding being resolved, also mark the orphan reviewed
    if (finding.finding_type === 'orphan_record' && finding.orphan_id && review_status === 'resolved') {
      pool.query(
        `UPDATE admission_storage_orphans
         SET reviewed = true, reviewed_at = now(), reviewed_by = $1
         WHERE id = $2 AND reviewed = false`,
        [req.user.id, finding.orphan_id]
      ).catch(err => console.error('[reconciliation PATCH finding orphan sync]', err));
    }

    // Audit trail: log to admission_activity when finding has an admission
    if (finding.admission_id) {
      pool.query(
        `INSERT INTO admission_activity
           (school_id, admission_id, action, actor_id, actor_role, note)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          req.user.school_id, finding.admission_id,
          `reconciliation_finding_${review_status}`,
          req.user.id, req.user.role,
          review_note || `Reconciliation finding ${review_status}: ${finding.finding_type}`,
        ]
      ).catch(err => console.error('[reconciliation PATCH finding activity]', err));
    }

    res.json(finding);
  } catch (err) {
    console.error('[reconciliation PATCH /findings/:id]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
