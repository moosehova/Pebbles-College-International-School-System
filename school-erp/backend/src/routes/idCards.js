const router  = require('express').Router();
const crypto  = require('crypto');
const fs      = require('fs');
const path    = require('path');
const PDFDocument = require('pdfkit');
const QRCode  = require('qrcode');
const pool    = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate, authorize('admin', 'super_admin', 'admin_officer'));

// ── Brand colours ──────────────────────────────────────────────────────────
const NAVY   = '#192C46';
const GOLD   = '#D9B86C';
const WHITE  = '#FFFFFF';
const LGRAY  = '#F1F5F9';  // placeholder / divider
const MGRAY  = '#64748B';  // labels
const DGRAY  = '#1E293B';  // values
const BORDER = '#E2E8F0';

// ── School logo + fonts (bundled in backend/src/assets) ───────────────────
const ASSETS = path.join(__dirname, '../assets');
const LOGO_PATH  = path.join(ASSETS, 'logo.png');
const FONT_REG   = path.join(ASSETS, 'fonts/Inter-Regular.woff2');
const FONT_BOLD  = path.join(ASSETS, 'fonts/Inter-Bold.woff2');

let _logoBuf = null;
function getLogoBuf() {
  if (!_logoBuf) {
    try { _logoBuf = fs.readFileSync(LOGO_PATH); } catch (_) {}
  }
  return _logoBuf;
}

function registerFonts(doc) {
  try {
    doc.registerFont('Inter',      FONT_REG);
    doc.registerFont('Inter-Bold', FONT_BOLD);
    return true;
  } catch (_) {
    return false;
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────
function validityDate(issuedAt) {
  const d = issuedAt ? new Date(issuedAt) : new Date();
  d.setFullYear(d.getFullYear() + 3);
  const months = ['January','February','March','April','May','June','July',
                  'August','September','October','November','December'];
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

function academicYear() {
  const now = new Date();
  const y = now.getFullYear();
  return now.getMonth() >= 0 ? `${y}/${y + 1}` : `${y - 1}/${y}`;
}

function photoPlaceholder(doc, x, y, w, h) {
  doc.save();
  doc.roundedRect(x, y, w, h, 6).clip();
  doc.rect(x, y, w, h).fill(LGRAY);
  const cx = x + w / 2;
  doc.circle(cx, y + h * 0.33, h * 0.14).fill('#B0BEC5');
  doc.roundedRect(cx - w * 0.22, y + h * 0.52, w * 0.44, h * 0.48, h * 0.04).fill('#B0BEC5');
  doc.restore();
}

function infoRow(doc, x, y, maxW, label, value, reg, bold) {
  doc.fillColor(MGRAY).font(reg).fontSize(5.5)
     .text(label.toUpperCase(), x, y, { width: maxW, lineBreak: false });
  doc.fillColor(DGRAY).font(bold).fontSize(7.5)
     .text(value || '—', x, y + 7, { width: maxW, lineBreak: false });
}

// ── Draw one premium ID card on the current page ───────────────────────────
async function drawCard(doc, person, publicApiUrl, hasCustomFonts) {
  const REG  = hasCustomFonts ? 'Inter'      : 'Helvetica';
  const BOLD = hasCustomFonts ? 'Inter-Bold' : 'Helvetica-Bold';
  const W = 153, H = 243;

  // White card background + fine border
  doc.roundedRect(0, 0, W, H, 8).fill(WHITE);
  doc.roundedRect(0.5, 0.5, W - 1, H - 1, 7.5).lineWidth(0.4).stroke(BORDER);

  // ── Navy header (rounded top corners, straight bottom) ─────────────────
  const hdrH = 88;
  doc.moveTo(8, 0)
     .lineTo(W - 8, 0).quadraticCurveTo(W, 0, W, 8)
     .lineTo(W, hdrH)
     .lineTo(0, hdrH)
     .lineTo(0, 8).quadraticCurveTo(0, 0, 8, 0)
     .closePath().fill(NAVY);

  // ── Gold wave accent at header bottom ──────────────────────────────────
  doc.moveTo(0, hdrH - 3)
     .bezierCurveTo(W * 0.3, hdrH + 9, W * 0.7, hdrH - 9, W, hdrH - 3)
     .lineTo(W, hdrH + 3)
     .bezierCurveTo(W * 0.7, hdrH - 3, W * 0.3, hdrH + 15, 0, hdrH + 3)
     .closePath().fill(GOLD);

  // ── School logo + name ────────────────────────────────────────────────
  const logo = getLogoBuf();
  if (logo) {
    const lw = 30, lh = 30;
    const lx = (W - lw) / 2;
    doc.image(logo, lx, 7, { width: lw, height: lh });
    doc.fillColor(WHITE).font(BOLD).fontSize(8.5)
       .text('PEBBLES COLLEGE', 0, 41, { width: W, align: 'center', lineBreak: false });
    doc.fillColor('rgba(255,255,255,0.75)').font(REG).fontSize(6)
       .text('INTERNATIONAL SCHOOL', 0, 53, { width: W, align: 'center', lineBreak: false });
  } else {
    doc.fillColor(WHITE).font(BOLD).fontSize(10)
       .text('PEBBLES COLLEGE', 0, 24, { width: W, align: 'center', lineBreak: false });
    doc.fillColor('rgba(255,255,255,0.75)').font(REG).fontSize(7)
       .text('INTERNATIONAL SCHOOL', 0, 38, { width: W, align: 'center', lineBreak: false });
  }

  // ── Photo (overlaps header) ───────────────────────────────────────────
  const photoW = 72, photoH = 80;
  const photoX = (W - photoW) / 2;
  const photoY = hdrH - 18;

  // Gold border frame
  doc.roundedRect(photoX - 3, photoY - 3, photoW + 6, photoH + 6, 9).fill(GOLD);

  // Photo or placeholder
  let photoBuf = null;
  if (person.photo_url) {
    try {
      const url = /^https?:\/\//i.test(person.photo_url)
        ? person.photo_url
        : `${publicApiUrl}/${String(person.photo_url).replace(/^\/+/, '')}`;
      const resp = await fetch(url);
      if (resp.ok) photoBuf = Buffer.from(await resp.arrayBuffer());
    } catch (_) {}
  }

  if (photoBuf) {
    doc.save();
    doc.roundedRect(photoX, photoY, photoW, photoH, 6).clip();
    doc.image(photoBuf, photoX, photoY, { width: photoW, height: photoH });
    doc.restore();
  } else {
    photoPlaceholder(doc, photoX, photoY, photoW, photoH);
  }

  // ── Person name ───────────────────────────────────────────────────────
  const nameY = photoY + photoH + 10;
  const fullName = `${person.first_name || ''} ${person.last_name || ''}`.trim();
  doc.fillColor(DGRAY).font(BOLD).fontSize(10)
     .text(fullName, 8, nameY, { width: W - 16, align: 'center', lineBreak: false });

  // ── Type badge ────────────────────────────────────────────────────────
  const badgeLabel = person.entity_type === 'student'
    ? 'STUDENT IDENTITY CARD'
    : 'STAFF IDENTITY CARD';
  const bW = 112, bH = 14;
  const bX = (W - bW) / 2;
  const bY = nameY + 14;
  doc.roundedRect(bX, bY, bW, bH, 7).fill(GOLD);
  doc.fillColor(NAVY).font(BOLD).fontSize(6.5)
     .text(badgeLabel, bX, bY + 3.5, { width: bW, align: 'center', lineBreak: false });

  // ── Divider ───────────────────────────────────────────────────────────
  const div1Y = bY + bH + 9;
  doc.moveTo(10, div1Y).lineTo(W - 10, div1Y).lineWidth(0.4).strokeColor(BORDER).stroke();

  // ── Info section + QR ─────────────────────────────────────────────────
  const qrSz   = 42;
  const qrX    = W - 10 - qrSz;
  const qrY    = div1Y + 5;
  const infoW  = qrX - 14;
  const info1Y = div1Y + 7;
  const info2Y = info1Y + 20;

  // Row 1: ID number
  const numLabel = person.entity_type === 'student' ? 'Student Number' : 'Staff Number';
  infoRow(doc, 10, info1Y, infoW, numLabel, person.card_number, REG, BOLD);

  // Row 2: Position / Class
  const detailLabel = person.entity_type === 'student' ? 'Class' : 'Position';
  infoRow(doc, 10, info2Y, infoW, detailLabel, person.detail, REG, BOLD);

  // Row 3 (staff dept / student academic year) — optional
  const info3Y = info2Y + 20;
  if (person.entity_type === 'staff' && person.department) {
    infoRow(doc, 10, info3Y, infoW, 'Department', person.department, REG, BOLD);
  } else if (person.entity_type === 'student') {
    infoRow(doc, 10, info3Y, infoW, 'Academic Year', academicYear(), REG, BOLD);
  }

  // QR code
  if (person.token) {
    try {
      const qrUrl     = `${publicApiUrl}/api/public/id-card/${person.token}`;
      const qrDataUrl = await QRCode.toDataURL(qrUrl, {
        margin: 1, width: 200,
        color: { dark: NAVY, light: WHITE },
      });
      const qrBuf = Buffer.from(qrDataUrl.split(',')[1], 'base64');
      doc.image(qrBuf, qrX, qrY, { width: qrSz, height: qrSz });
    } catch (_) {
      doc.rect(qrX, qrY, qrSz, qrSz).fill(LGRAY);
    }
  } else {
    doc.rect(qrX, qrY, qrSz, qrSz).fill(LGRAY);
  }
  doc.fillColor(MGRAY).font(REG).fontSize(5)
     .text('SCAN TO VERIFY', qrX, qrY + qrSz + 2, { width: qrSz, align: 'center', lineBreak: false });

  // ── Footer divider + validity ─────────────────────────────────────────
  const div2Y = H - 17;
  doc.moveTo(10, div2Y).lineTo(W - 10, div2Y).lineWidth(0.4).strokeColor(BORDER).stroke();
  doc.fillColor(MGRAY).font(REG).fontSize(6)
     .text(`Valid Until: ${validityDate(person.issued_at)}`, 0, div2Y + 4,
           { width: W, align: 'center', lineBreak: false });
}

// ── Database helpers ───────────────────────────────────────────────────────
async function queryPeople(schoolId, type, search = '') {
  const pattern = `%${search}%`;
  if (type === 'student') {
    const r = await pool.query(`
      SELECT s.id, s.student_number AS card_number,
             s.first_name, s.last_name, s.photo_url, s.is_active,
             c.name AS detail, 'student' AS entity_type,
             i.status AS card_status, i.issued_at
      FROM students s
      LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN LATERAL (
        SELECT status, issued_at
        FROM id_card_issuances
        WHERE school_id = s.school_id AND entity_type = 'student' AND entity_id = s.id
        ORDER BY issued_at DESC LIMIT 1
      ) i ON true
      WHERE s.school_id = $1
        AND (s.first_name ILIKE $2 OR s.last_name ILIKE $2 OR s.student_number ILIKE $2)
      ORDER BY s.last_name, s.first_name LIMIT 500
    `, [schoolId, pattern]);
    return r.rows;
  }
  const r = await pool.query(`
    SELECT s.id, s.staff_number AS card_number,
           s.first_name, s.last_name, s.photo_url, s.is_active,
           s.position AS detail, s.department, 'staff' AS entity_type,
           i.status AS card_status, i.issued_at
    FROM staff s
    LEFT JOIN LATERAL (
      SELECT status, issued_at
      FROM id_card_issuances
      WHERE school_id = s.school_id AND entity_type = 'staff' AND entity_id = s.id
      ORDER BY issued_at DESC LIMIT 1
    ) i ON true
    WHERE s.school_id = $1
      AND (s.first_name ILIKE $2 OR s.last_name ILIKE $2 OR s.staff_number ILIKE $2)
    ORDER BY s.last_name, s.first_name LIMIT 500
  `, [schoolId, pattern]);
  return r.rows;
}

async function issueCard(client, schoolId, entityType, entityId, userId) {
  const table = entityType === 'student' ? 'students' : 'staff';
  const col   = entityType === 'student' ? 'student_number' : 'staff_number';
  const extra = entityType === 'staff' ? ',employment_status' : '';
  const p = await client.query(
    `SELECT id, ${col} AS card_number, is_active${extra} FROM ${table} WHERE id = $1 AND school_id = $2`,
    [entityId, schoolId]
  );
  const rec = p.rows[0];
  if (!rec || rec.is_active === false) return null;
  if (entityType === 'staff' && String(rec.employment_status || '').toUpperCase() === 'SEPARATED') return null;

  await client.query(
    `UPDATE id_card_issuances SET status='revoked', revoked_at=NOW()
     WHERE school_id=$1 AND entity_type=$2 AND entity_id=$3 AND status='active'`,
    [schoolId, entityType, entityId]
  );
  const token = crypto.randomBytes(32).toString('hex');
  const ins = await client.query(
    `INSERT INTO id_card_issuances(school_id, entity_type, entity_id, card_number, token, issued_by)
     VALUES($1,$2,$3,$4,$5,$6) RETURNING id, token, status, issued_at`,
    [schoolId, entityType, entityId, rec.card_number, token, userId]
  );
  return { person: rec, issuance: ins.rows[0] };
}

// ── Routes ─────────────────────────────────────────────────────────────────

router.get('/', async (req, res) => {
  try {
    const type = ['student','staff'].includes(req.query.type) ? req.query.type : 'student';
    const search = String(req.query.search || '').slice(0, 100);
    res.json({ people: await queryPeople(req.user.school_id, type, search) });
  } catch (e) {
    console.error('[id-cards list]', e);
    res.status(500).json({ error: 'Could not load ID card records.' });
  }
});

router.post('/issue', async (req, res) => {
  const { entity_type, entity_id } = req.body || {};
  if (!['student','staff'].includes(entity_type) || !entity_id)
    return res.status(400).json({ error: 'Select a valid person.' });
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const x = await issueCard(c, req.user.school_id, entity_type, entity_id, req.user.id);
    if (!x) { await c.query('ROLLBACK'); return res.status(404).json({ error: 'Record not found or not eligible.' }); }
    await c.query('COMMIT');
    res.status(201).json(x.issuance);
  } catch (e) {
    await c.query('ROLLBACK');
    console.error('[id-cards issue]', e);
    res.status(500).json({ error: 'Could not issue ID card.' });
  } finally {
    c.release();
  }
});

router.post('/bulk-issue', async (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (!items.length || items.length > 300)
    return res.status(400).json({ error: 'Select between 1 and 300 records.' });
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    let count = 0;
    for (const x of items) {
      if (['student','staff'].includes(x.entity_type) && x.entity_id) {
        if (await issueCard(c, req.user.school_id, x.entity_type, x.entity_id, req.user.id)) count++;
      }
    }
    await c.query('COMMIT');
    res.status(201).json({ issued: count });
  } catch (e) {
    await c.query('ROLLBACK');
    console.error('[id-cards bulk-issue]', e);
    res.status(500).json({ error: 'Could not issue selected cards.' });
  } finally {
    c.release();
  }
});

router.post('/revoke', async (req, res) => {
  const { entity_type, entity_id } = req.body || {};
  if (!['student','staff'].includes(entity_type) || !entity_id)
    return res.status(400).json({ error: 'Invalid card record.' });
  try {
    const r = await pool.query(
      `UPDATE id_card_issuances SET status='revoked', revoked_at=NOW()
       WHERE school_id=$1 AND entity_type=$2 AND entity_id=$3 AND status='active' RETURNING id`,
      [req.user.school_id, entity_type, entity_id]
    );
    res.json({ revoked: r.rowCount });
  } catch (e) {
    console.error('[id-cards revoke]', e);
    res.status(500).json({ error: 'Could not revoke card.' });
  }
});

router.get('/print.pdf', async (req, res) => {
  const publicApiUrl = process.env.PUBLIC_API_URL || 'https://api.pebbleseducation.com.au';
  try {
    const keys = String(req.query.ids || '').split(',').filter(Boolean).slice(0, 300);
    if (!keys.length) return res.status(400).json({ error: 'Select records to print.' });

    // Load each person's data and their active issuance token
    const people = [];
    for (const key of keys) {
      const [entityType, entityId] = key.split(':');
      if (!['student','staff'].includes(entityType) || !entityId) continue;

      const table = entityType === 'student' ? 'students' : 'staff';
      const col   = entityType === 'student' ? 'student_number' : 'staff_number';
      const extra = entityType === 'student'
        ? `LEFT JOIN enrollments e ON e.student_id = p.id AND e.status = 'active'
           LEFT JOIN classes c ON c.id = e.class_id`
        : '';
      const detailCol = entityType === 'student' ? 'c.name' : 'p.position';
      const deptCol   = entityType === 'staff'   ? ', p.department' : '';

      const pRow = await pool.query(
        `SELECT p.id, p.${col} AS card_number, p.first_name, p.last_name, p.photo_url,
                '${entityType}' AS entity_type, ${detailCol} AS detail${deptCol}
         FROM ${table} p ${extra}
         WHERE p.id = $1 AND p.school_id = $2`,
        [entityId, req.user.school_id]
      );
      if (!pRow.rows[0]) continue;

      const iRow = await pool.query(
        `SELECT token, issued_at FROM id_card_issuances
         WHERE school_id=$1 AND entity_type=$2 AND entity_id=$3 AND status='active'
         ORDER BY issued_at DESC LIMIT 1`,
        [req.user.school_id, entityType, entityId]
      );
      if (!iRow.rows[0]) continue; // must be issued to print

      people.push({ ...pRow.rows[0], token: iRow.rows[0].token, issued_at: iRow.rows[0].issued_at });
    }

    if (!people.length)
      return res.status(400).json({ error: 'No active cards to print. Issue cards first.' });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="pebbles-id-cards.pdf"');
    res.setHeader('Cache-Control', 'private, no-store');

    const doc = new PDFDocument({ size: [153, 243], margin: 0, autoFirstPage: false });
    const hasFonts = registerFonts(doc);
    doc.pipe(res);

    for (const person of people) {
      doc.addPage({ size: [153, 243], margin: 0 });
      await drawCard(doc, person, publicApiUrl, hasFonts);
    }

    doc.end();
  } catch (e) {
    console.error('[id-cards pdf]', e);
    if (!res.headersSent) res.status(500).json({ error: 'Could not generate ID card PDF.' });
  }
});

module.exports = router;
