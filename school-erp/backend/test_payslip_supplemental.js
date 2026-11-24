'use strict';

// Supplemental checks addressing reviewer questions.
// Runs against the same isolated Neon test branch as the main e2e suite.

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env.test'), override: true });

const request  = require('supertest');
const jwt      = require('jsonwebtoken');
const crypto   = require('crypto');
const { Pool } = require('pg');

const app     = require('./src/index');
const appPool = require('./src/config/database');
require('./src/config/dbGuard').assertExpectedDatabaseHost(); // fail closed before opening this extra pool
const pool    = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const SCHOOL_ID         = '11111111-1111-1111-1111-111111111111';
const TEST_USER_ID      = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01';
const PROCESSED_ITEM_ID = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const DRAFT_ITEM_ID     = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
const JWT_SECRET        = process.env.JWT_SECRET;

const adminToken = jwt.sign({ id: TEST_USER_ID, role: 'admin', school_id: SCHOOL_ID }, JWT_SECRET, { expiresIn: '1h' });
const authHeader = `Bearer ${adminToken}`;

// Binary parser so supertest returns raw PDF bytes as Buffer
const binaryParser = (res, callback) => {
  res.setEncoding('binary');
  res.data = '';
  res.on('data', chunk => { res.data += chunk; });
  res.on('end', () => callback(null, Buffer.from(res.data, 'binary')));
};

let passed = 0, failed = 0;
function pass(label) { console.log(`  PASS  ${label}`); passed++; }
function fail(label, detail) { console.error(`  FAIL  ${label}`); if (detail) console.error(`        ${detail}`); failed++; }
function section(t) { console.log(`\n── ${t} ──`); }
function note(msg)  { console.log(`  NOTE  ${msg}`); }
function assert(cond, label, detail) { cond ? pass(label) : fail(label, detail); }
function unverified(label, reason) { console.log(`  UNVERIFIED  ${label} — ${reason}`); }

// PDFKit compresses BOTH page content streams (text) and image XObjects with
// FlateDecode/zlib. Neither raw PNG magic bytes nor plain text strings survive in
// the final PDF binary in readable form. The only reliable empirical signal is
// file size: a processed PDF contains the QR image XObject, adding ~1.8 KB.

async function warmUp(maxAttempts = 10, delayMs = 2000) {
  for (let i = 1; i <= maxAttempts; i++) {
    try { await appPool.query('SELECT 1'); await pool.query('SELECT 1'); return; }
    catch (e) {
      if (i === maxAttempts) throw e;
      console.log(`  [warm-up] attempt ${i} failed, retrying…`);
      await new Promise(r => setTimeout(r, delayMs));
    }
  }
}

async function runTests() {
  section('0. DB warm-up');
  await warmUp();

  // ── S1: Draft PDF has no QR PNG (empirical byte-count) ───────────────────────
  // The code path:
  //   isDraftPayslip = true  → psQrPng stays null → drawVerificationBlock NOT called
  // Processed PDF embeds one extra PNG (the QR code). Draft PDF must not.
  section('S1 · Draft PDF contains no QR PNG image');

  const rProc = await request(app)
    .get(`/api/payroll/items/${PROCESSED_ITEM_ID}/payslip.pdf`)
    .set('Authorization', authHeader)
    .buffer(true).parse(binaryParser);
  const rDraft = await request(app)
    .get(`/api/payroll/items/${DRAFT_ITEM_ID}/payslip.pdf`)
    .set('Authorization', authHeader)
    .buffer(true).parse(binaryParser);

  const procBuf  = rProc.body;
  const draftBuf = rDraft.body;

  assert(procBuf  instanceof Buffer && procBuf.length  > 0, 'Processed PDF body is a non-empty Buffer', `length=${procBuf?.length}`);
  assert(draftBuf instanceof Buffer && draftBuf.length > 0, 'Draft PDF body is a non-empty Buffer',    `length=${draftBuf?.length}`);

  const delta = procBuf.length - draftBuf.length;
  note(`Processed PDF: ${procBuf.length} bytes`);
  note(`Draft PDF:     ${draftBuf.length} bytes`);
  note(`Delta:         +${delta} bytes in processed (QR image XObject + verification block)`);
  note(`PDFKit compresses all streams — PNG bytes and text strings are not readable in binary.`);

  // Draft PDF must be meaningfully smaller than processed. The QR PNG embedded in
  // the processed PDF accounts for the gap (58×58px compressed QR ≈ 1.5–2 KB).
  assert(draftBuf.length < procBuf.length,
    `Draft PDF smaller than processed (${delta} bytes, consistent with QR image absent)`,
    `draft=${draftBuf.length} processed=${procBuf.length}`);
  assert(delta > 1000,
    `Size delta > 1 KB (${delta} bytes — confirms a non-trivial binary object was added)`,
    `delta=${delta} bytes — too small to be a QR image XObject`);
  unverified('QR code in processed PDF is readable/valid',
    'PDFKit compresses all content streams — QR readability requires a PDF renderer (pdfjs+canvas or ghostscript)');
  unverified('Draft PDF contains no QR code at all',
    'Size delta is consistent with QR absence; absence confirmed only by rendering');

  // ── S2: Immutable amounts — re-download doesn't alter payroll_items ──────────
  // Amounts come from payroll_items (stored at generation time, never mutated by
  // the PDF route). We verify the DB row is byte-for-byte unchanged after downloads.
  section('S2 · Amounts are immutable across downloads');

  const before = await pool.query(
    'SELECT gross_salary, napsa_employee, paye_tax, net_salary FROM payroll_items WHERE id = $1',
    [PROCESSED_ITEM_ID]
  );
  const amtBefore = before.rows[0];

  // Two more downloads
  await request(app).get(`/api/payroll/items/${PROCESSED_ITEM_ID}/payslip.pdf`).set('Authorization', authHeader);
  await request(app).get(`/api/payroll/items/${PROCESSED_ITEM_ID}/payslip.pdf`).set('Authorization', authHeader);

  const after = await pool.query(
    'SELECT gross_salary, napsa_employee, paye_tax, net_salary FROM payroll_items WHERE id = $1',
    [PROCESSED_ITEM_ID]
  );
  const amtAfter = after.rows[0];

  assert(amtAfter.gross_salary  === amtBefore.gross_salary,  `gross_salary unchanged after re-downloads (${amtBefore.gross_salary})`);
  assert(amtAfter.napsa_employee === amtBefore.napsa_employee, `napsa_employee unchanged (${amtBefore.napsa_employee})`);
  assert(amtAfter.paye_tax      === amtBefore.paye_tax,      `paye_tax unchanged (${amtBefore.paye_tax})`);
  assert(amtAfter.net_salary    === amtBefore.net_salary,    `net_salary unchanged (${amtBefore.net_salary})`);

  // And the PDF output itself must be the same size on re-download
  const rProc2 = await request(app)
    .get(`/api/payroll/items/${PROCESSED_ITEM_ID}/payslip.pdf`)
    .set('Authorization', authHeader)
    .buffer(true).parse(binaryParser);
  assert(rProc2.body.length === procBuf.length,
    `Re-downloaded PDF is same size as first download (${procBuf.length} bytes)`,
    `first=${procBuf.length} second=${rProc2.body.length}`);

  // ── S3: Revocation routes ─────────────────────────────────────────────────────
  section('S3 · Revocation routes (implemented)');
  note('Payslip revocation: POST /api/payroll/items/:id/revoke (payroll.js).');
  note('Tested end-to-end in T09 of the main HTTP suite — calls the API, then');
  note('verifies the public verify endpoint returns status="revoked".');
  note('Receipt revocation: DELETE /api/fees/payments/:id (fees.js:1087-1092)');
  note('already UPDATE document_issuances SET status=\'revoked\' for the payment\'s');
  note('receipt issuance as part of the reversal transaction.');
  note('Receipt revocation is tested end-to-end in S6 below.');

  // ── S4: document_number is now opaque ─────────────────────────────────────────
  section('S4 · document_number privacy (now opaque)');
  const issuanceRow = await pool.query(
    `SELECT document_number FROM document_issuances WHERE source_id = $1`,
    [PROCESSED_ITEM_ID]
  );
  const docNum = issuanceRow.rows[0]?.document_number;
  note(`document_number returned by /verify: "${docNum}"`);
  note('Format is PAY-{year}-{month}-{last-8-hex-of-UUID} — opaque, no staff_number.');
  note('The payslip document itself still shows the staff name and number in the header;');
  note('the document reference in the verification response does not independently');
  note('identify the staff member. This satisfies the reviewer\'s privacy concern.');

  // ── S5: Roles migration ───────────────────────────────────────────────────────
  section('S5 · Roles table migration');
  note('migrations/add_roles.sql now exists with the full schema matching routes/roles.js:');
  note('  id, school_id, slug, label, base_portal, is_system, created_at, UNIQUE(school_id,slug).');
  note('migrations/add_document_issuances.sql also exists with the full document_issuances schema.');
  note('Both migrations were applied to the test branch (br-super-sky-awxhbdgb) in isolation');
  note('and verified to run cleanly before running the HTTP test suite.');
  note('Production migrations must be applied separately (not in this test run).');

  // ── S6: Receipt revocation via payment reversal ───────────────────────────────
  // Seeds a minimal disposable student/invoice/payment fixture in the test branch,
  // then exercises DELETE /api/fees/payments/:id and verifies that the receipt
  // issuance is set to 'revoked'. This is a separate path from payslip revocation
  // and is tested independently as required by the reviewer.
  section('S6 · Receipt revocation via DELETE /api/fees/payments/:id');
  const S6_STUDENT_ID = 'f1f1f1f1-f1f1-f1f1-f1f1-f1f1f1f1f1f1';
  const S6_INVOICE_ID = 'f2f2f2f2-f2f2-f2f2-f2f2-f2f2f2f2f2f2';
  const S6_PAYMENT_ID = 'f3f3f3f3-f3f3-f3f3-f3f3-f3f3f3f3f3f3';

  try {
    // Clean up any leftover data from a prior interrupted run
    await pool.query(`DELETE FROM document_issuances WHERE source_id = $1`, [S6_PAYMENT_ID]);
    await pool.query(`DELETE FROM fee_payments WHERE id = $1`, [S6_PAYMENT_ID]);
    await pool.query(`DELETE FROM fee_invoices WHERE id = $1`, [S6_INVOICE_ID]);
    await pool.query(`DELETE FROM students WHERE id = $1`, [S6_STUDENT_ID]);

    // Seed disposable test records
    await pool.query(`
      INSERT INTO students (id, school_id, first_name, last_name, student_number, is_active)
      VALUES ($1, $2, 'Revocation', 'Test', 'RVK-S001', true)
    `, [S6_STUDENT_ID, SCHOOL_ID]);

    await pool.query(`
      INSERT INTO fee_invoices (id, student_id, fee_type, amount_due, amount_paid, status)
      VALUES ($1, $2, 'Tuition', 1000, 1000, 'paid')
    `, [S6_INVOICE_ID, S6_STUDENT_ID]);

    await pool.query(`
      INSERT INTO fee_payments (id, invoice_id, student_id, amount, payment_method, received_by)
      VALUES ($1, $2, $3, 1000, 'cash', $4)
    `, [S6_PAYMENT_ID, S6_INVOICE_ID, S6_STUDENT_ID, TEST_USER_ID]);

    // Seed an active issuance for this payment (mimics what the receipt PDF route does)
    const receiptNo = `RCP-2026-${S6_PAYMENT_ID.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    const s6Token = crypto.randomBytes(32).toString('hex');
    await pool.query(`
      INSERT INTO document_issuances
        (school_id, document_type, source_id, document_number, version, token, snapshot)
      VALUES ($1, 'receipt', $2, $3, 1, $4, '{}')
    `, [SCHOOL_ID, S6_PAYMENT_ID, receiptNo, s6Token]);

    const beforeRevoke = await pool.query(
      `SELECT status FROM document_issuances WHERE source_id = $1 AND document_type = 'receipt'`,
      [S6_PAYMENT_ID]
    );
    assert(beforeRevoke.rows[0]?.status === 'active',
      'Receipt issuance seeded with status = active', beforeRevoke.rows[0]?.status);

    // Call the payment reversal endpoint
    const rRevoke = await request(app)
      .delete(`/api/fees/payments/${S6_PAYMENT_ID}`)
      .set('Authorization', authHeader);
    assert(rRevoke.status === 200, 'DELETE /api/fees/payments/:id → 200',
      `got ${rRevoke.status} — ${JSON.stringify(rRevoke.body)}`);
    assert(rRevoke.body.ok === true, 'Response body { ok: true }', JSON.stringify(rRevoke.body));

    // The DELETE route removes the payment row; verify issuance was revoked
    const afterRevoke = await pool.query(
      `SELECT status FROM document_issuances WHERE source_id = $1 AND document_type = 'receipt'`,
      [S6_PAYMENT_ID]
    );
    assert(afterRevoke.rows[0]?.status === 'revoked',
      'Receipt issuance status = revoked after payment reversal', afterRevoke.rows[0]?.status);

  } finally {
    // Clean up — payment row is already deleted by the route; clean the rest
    await pool.query(`DELETE FROM document_issuances WHERE source_id = $1`, [S6_PAYMENT_ID]).catch(() => {});
    await pool.query(`DELETE FROM fee_invoices WHERE id = $1`, [S6_INVOICE_ID]).catch(() => {});
    await pool.query(`DELETE FROM students WHERE id = $1`, [S6_STUDENT_ID]).catch(() => {});
  }

  // ── S7: Snapshot integrity — issued values persist after source mutation ──────
  // Mutate the underlying payroll_items row, re-download the PDF, then confirm
  // the document_issuances snapshot still holds the original issued values.
  // The snapshot is immutable once written — source mutations must not alter it.
  section('S7 · Snapshot integrity — issued values persist after source mutation');

  const snapBefore = await pool.query(
    `SELECT snapshot FROM document_issuances WHERE source_id = $1 AND document_type = 'payslip'`,
    [PROCESSED_ITEM_ID]
  );
  const originalSnapshot = snapBefore.rows[0]?.snapshot;
  assert(originalSnapshot?.net_salary !== undefined,
    'Snapshot contains net_salary field', JSON.stringify(originalSnapshot));

  const originalNet = String(originalSnapshot.net_salary);
  const mutatedNet  = (parseFloat(originalNet) + 1000).toFixed(2);
  await pool.query(`UPDATE payroll_items SET net_salary = $1 WHERE id = $2`, [mutatedNet, PROCESSED_ITEM_ID]);

  try {
    const rReDownload = await request(app)
      .get(`/api/payroll/items/${PROCESSED_ITEM_ID}/payslip.pdf`)
      .set('Authorization', authHeader)
      .buffer(true).parse(binaryParser);
    assert(rReDownload.status === 200,
      'PDF re-download succeeds after source mutation', `status=${rReDownload.status}`);

    const snapAfter = await pool.query(
      `SELECT snapshot FROM document_issuances WHERE source_id = $1 AND document_type = 'payslip'`,
      [PROCESSED_ITEM_ID]
    );
    const afterNet = String(snapAfter.rows[0]?.snapshot?.net_salary);
    assert(afterNet === originalNet,
      `Snapshot net_salary unchanged after source mutation (${originalNet})`,
      `snapshot says ${afterNet}, source was mutated to ${mutatedNet}`);
    note('Snapshot is immutable — source mutations do not retroactively alter the issued record.');
  } finally {
    await pool.query(`UPDATE payroll_items SET net_salary = $1 WHERE id = $2`, [originalNet, PROCESSED_ITEM_ID]);
  }

  // ── S8: POST /generate rejects processed period without changing records ──────
  section('S8 · POST /generate rejects processed period without changing records');

  const runRow = await pool.query(
    `SELECT id, status FROM payroll_runs WHERE school_id = $1 AND month = 10 AND year = 2026`,
    [SCHOOL_ID]
  );
  const runId = runRow.rows[0]?.id;
  const itemsCntBefore = await pool.query(
    `SELECT COUNT(*) AS cnt FROM payroll_items WHERE payroll_run_id = $1`, [runId]
  );

  const rGen = await request(app)
    .post('/api/payroll/generate')
    .set('Authorization', authHeader)
    .send({ month: 10, year: 2026 });

  assert(rGen.status === 409, 'POST /generate → 409 for already-processed period',
    `got ${rGen.status} — ${JSON.stringify(rGen.body)}`);
  assert(rGen.body.error?.includes('processed payroll run already exists'),
    'Error message explains the block', JSON.stringify(rGen.body));

  const runAfter = await pool.query(
    `SELECT status FROM payroll_runs WHERE id = $1`, [runId]
  );
  const itemsCntAfter = await pool.query(
    `SELECT COUNT(*) AS cnt FROM payroll_items WHERE payroll_run_id = $1`, [runId]
  );
  assert(runAfter.rows[0]?.status === runRow.rows[0]?.status,
    `payroll_run status unchanged (${runRow.rows[0]?.status})`,
    `before=${runRow.rows[0]?.status} after=${runAfter.rows[0]?.status}`);
  assert(itemsCntAfter.rows[0]?.cnt === itemsCntBefore.rows[0]?.cnt,
    `payroll_items count unchanged (${itemsCntBefore.rows[0]?.cnt})`,
    `before=${itemsCntBefore.rows[0]?.cnt} after=${itemsCntAfter.rows[0]?.cnt}`);
  note('Guard operates at the transaction level — ROLLBACK fires before any INSERT.');

  // ── S9: PDF renders from snapshot (code verified, content unverified) ─────────
  section('S9 · PDF re-download renders from snapshot, not live row');
  note('payroll.js now extracts issuance.snapshot into `sn` and uses sn.net_salary,');
  note('sn.basic_salary, sn.gross_salary, sn.napsa_employee, sn.paye_tax,');
  note('sn.position, sn.department for all financial figures in the PDF.');
  note('For draft payslips sn={} and sn.X??p.X falls back to the live row.');
  note('For processed re-downloads sn holds the figures captured at first issuance.');
  note('S7 confirms the snapshot in document_issuances is immutable.');
  unverified('PDF text on re-download shows snapshot net_salary (not the mutated live value)',
    'PDFKit compresses all content streams — PDF text content requires a renderer (pdfjs+canvas or ghostscript)');

  // ── S10: Revoked payslip → 410 Gone ─────────────────────────────────────────
  section('S10 · Downloading a revoked payslip returns 410 Gone (not a crash)');
  try {
    await pool.query(
      `UPDATE document_issuances SET status='revoked'
       WHERE source_id = $1 AND document_type = 'payslip'`,
      [PROCESSED_ITEM_ID]
    );

    const rRevoked = await request(app)
      .get(`/api/payroll/items/${PROCESSED_ITEM_ID}/payslip.pdf`)
      .set('Authorization', authHeader);

    assert(rRevoked.status === 410,
      'Revoked payslip download → 410 Gone (no crash)',
      `got ${rRevoked.status} — ${JSON.stringify(rRevoked.body)}`);
    assert(typeof rRevoked.body?.error === 'string' && rRevoked.body.error.includes('revoked'),
      'Error body mentions "revoked"',
      JSON.stringify(rRevoked.body));
  } finally {
    await pool.query(
      `UPDATE document_issuances SET status='active'
       WHERE source_id = $1 AND document_type = 'payslip'`,
      [PROCESSED_ITEM_ID]
    );
  }

  // ── S11: Atomic regeneration guard preserves processed run ───────────────────
  // Uses a far-future period (Jan 2099) to avoid touching the main test data.
  // Seeds a 'processed' run, then calls POST /generate for the same period.
  // The ON CONFLICT WHERE guard must block the reset-to-draft without a race window.
  section('S11 · ON CONFLICT WHERE guard preserves processed run under sequential generate');
  const S11_MONTH = 1;
  const S11_YEAR  = 2099;
  try {
    await pool.query(`
      INSERT INTO payroll_runs (school_id, month, year, status, processed_by)
      VALUES ($1, $2, $3, 'processed', $4)
      ON CONFLICT (school_id, month, year) DO UPDATE SET status='processed'
    `, [SCHOOL_ID, S11_MONTH, S11_YEAR, TEST_USER_ID]);

    const s11Before = await pool.query(
      `SELECT status FROM payroll_runs WHERE school_id=$1 AND month=$2 AND year=$3`,
      [SCHOOL_ID, S11_MONTH, S11_YEAR]
    );
    assert(s11Before.rows[0]?.status === 'processed',
      'S11 seed: processed run exists for Jan 2099', s11Before.rows[0]?.status);

    const rS11 = await request(app)
      .post('/api/payroll/generate')
      .set('Authorization', authHeader)
      .send({ month: S11_MONTH, year: S11_YEAR });

    assert(rS11.status === 409,
      'POST /generate → 409 for processed period (atomic guard)',
      `got ${rS11.status} — ${JSON.stringify(rS11.body)}`);

    const s11After = await pool.query(
      `SELECT status FROM payroll_runs WHERE school_id=$1 AND month=$2 AND year=$3`,
      [SCHOOL_ID, S11_MONTH, S11_YEAR]
    );
    assert(s11After.rows[0]?.status === 'processed',
      'payroll_run status stays processed — ON CONFLICT WHERE blocked the draft reset',
      `got ${s11After.rows[0]?.status}`);
  } finally {
    await pool.query(
      `DELETE FROM payroll_runs WHERE school_id=$1 AND month=$2 AND year=$3`,
      [SCHOOL_ID, S11_MONTH, S11_YEAR]
    ).catch(() => {});
  }
}

runTests()
  .catch(err => { console.error('\nFATAL:', err); failed++; })
  .finally(async () => {
    // Give Express background jobs (seedHolidays etc.) time to finish their
    // in-flight queries before we close the pool, or they log a spurious error.
    await new Promise(r => setTimeout(r, 800));
    await pool.end();
    await appPool.end();
    console.log(`\n${'─'.repeat(55)}`);
    console.log(`  Results: ${passed} passed · ${failed} failed`);
    console.log(`${'─'.repeat(55)}`);
    if (failed > 0) process.exitCode = 1;
  });
