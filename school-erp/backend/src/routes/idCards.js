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
  const REG = hasCustomFonts ? 'Inter' : 'Helvetica';
  const BOLD = hasCustomFonts ? 'Inter-Bold' : 'Helvetica-Bold';
  const W = 153, H = 243;

  // Keep every element inside this single 54 x 86 mm page.
  doc.save();
  doc.roundedRect(0, 0, W, H, 8).clip();
  doc.rect(0, 0, W, H).fill(WHITE);

  // Navy school header with a clean gold wave. No floral decoration.
  const headerBottom = 63;
  doc.moveTo(8, 0).lineTo(W - 8, 0).quadraticCurveTo(W, 0, W, 8)
    .lineTo(W, headerBottom - 4)
    .bezierCurveTo(W * 0.72, headerBottom + 5, W * 0.30, headerBottom - 7, 0, headerBottom - 1)
    .lineTo(0, 8).quadraticCurveTo(0, 0, 8, 0).closePath().fill(NAVY);
  doc.moveTo(0, headerBottom - 1)
    .bezierCurveTo(W * 0.30, headerBottom - 7, W * 0.72, headerBottom + 5, W, headerBottom - 4)
    .lineTo(W, headerBottom + 1)
    .bezierCurveTo(W * 0.72, headerBottom + 10, W * 0.30, headerBottom - 2, 0, headerBottom + 5)
    .closePath().fill(GOLD);

  // Use the real school logo bundled with the ERP.
  const logo = getLogoBuf();
  if (logo) {
    doc.image(logo, (W - 19) / 2, 5, { width: 19, height: 19 });
    doc.fillColor(WHITE).font(BOLD).fontSize(8.2)
      .text('PEBBLES COLLEGE', 0, 27, { width: W, align: 'center', lineBreak: false });
    doc.fillColor('#E7ECF3').font(REG).fontSize(5.6)
      .text('INTERNATIONAL SCHOOL', 0, 38, { width: W, align: 'center', lineBreak: false });
  } else {
    doc.fillColor(WHITE).font(BOLD).fontSize(9)
      .text('PEBBLES COLLEGE', 0, 16, { width: W, align: 'center', lineBreak: false });
    doc.fillColor('#E7ECF3').font(REG).fontSize(6)
      .text('INTERNATIONAL SCHOOL', 0, 28, { width: W, align: 'center', lineBreak: false });
  }

  // Portrait frame, deliberately overlapping the header curve.
  const photoW = 62, photoH = 68;
  const photoX = (W - photoW) / 2;
  const photoY = 55;
  doc.roundedRect(photoX - 2.5, photoY - 2.5, photoW + 5, photoH + 5, 8).fill(GOLD);

  let photoBuf = null;
  if (person.photo_url) {
    try {
      const raw = String(person.photo_url).trim();
      const url = /^https?:\/\//i.test(raw)
        ? raw
        : `${publicApiUrl.replace(/\/$/, '')}/${raw.replace(/^\/+/, '')}`;
      const resp = await fetch(url);
      if (resp.ok) {
        const contentType = resp.headers.get('content-type') || '';
        if (contentType.startsWith('image/')) photoBuf = Buffer.from(await resp.arrayBuffer());
      }
    } catch (err) {
      console.warn('[id-cards photo] Could not load photo for record', person.id, err.message);
    }
  }

  if (photoBuf) {
    doc.save();
    doc.roundedRect(photoX, photoY, photoW, photoH, 5).clip();
    doc.image(photoBuf, photoX, photoY, { fit: [photoW, photoH], align: 'center', valign: 'center' });
    doc.restore();
  } else {
    photoPlaceholder(doc, photoX, photoY, photoW, photoH);
  }

  // Name: shrink gently for long names instead of wrapping or pushing content.
  const fullName = `${person.first_name || ''} ${person.last_name || ''}`.trim();
  let nameSize = 10;
  while (nameSize > 7 && doc.widthOfString(fullName, { font: BOLD, size: nameSize }) > W - 16) nameSize -= 0.5;
  doc.fillColor(DGRAY).font(BOLD).fontSize(nameSize)
    .text(fullName || '—', 8, 127, { width: W - 16, align: 'center', lineBreak: false });

  const badgeLabel = person.entity_type === 'student' ? 'STUDENT IDENTITY CARD' : 'STAFF IDENTITY CARD';
  const badgeW = 112, badgeH = 13, badgeX = (W - badgeW) / 2, badgeY = 141;
  doc.roundedRect(badgeX, badgeY, badgeW, badgeH, 6.5).fill(GOLD);
  doc.fillColor(NAVY).font(BOLD).fontSize(6.2)
    .text(badgeLabel, badgeX, badgeY + 3.2, { width: badgeW, align: 'center', lineBreak: false });

  // Compact information panel. Three rows fit above the footer.
  doc.moveTo(9, 162).lineTo(W - 9, 162).lineWidth(0.45).strokeColor(BORDER).stroke();
  const infoW = 84;
  const numLabel = person.entity_type === 'student' ? 'STUDENT NUMBER' : 'STAFF NUMBER';
  const detailLabel = person.entity_type === 'student' ? 'CLASS' : 'POSITION';
  infoRow(doc, 10, 167, infoW, numLabel, person.card_number, REG, BOLD);
  infoRow(doc, 10, 187, infoW, detailLabel, person.detail, REG, BOLD);
  if (person.entity_type === 'staff' && person.department) {
    infoRow(doc, 10, 207, infoW, 'DEPARTMENT', person.department, REG, BOLD);
  } else if (person.entity_type === 'student') {
    infoRow(doc, 10, 207, infoW, 'ACADEMIC YEAR', academicYear(), REG, BOLD);
  }

  // Live QR verification code, aligned in its own right-hand column.
  const qrSz = 37, qrX = 106, qrY = 171;
  if (person.token) {
    try {
      const qrUrl = `${publicApiUrl.replace(/\/$/, '')}/api/public/id-card/${person.token}`;
      const qrDataUrl = await QRCode.toDataURL(qrUrl, {
        margin: 1, width: 240, errorCorrectionLevel: 'M',
        color: { dark: NAVY, light: WHITE },
      });
      doc.image(Buffer.from(qrDataUrl.split(',')[1], 'base64'), qrX, qrY, { width: qrSz, height: qrSz });
    } catch (err) {
      console.error('[id-cards qr] QR generation failed', err);
      doc.rect(qrX, qrY, qrSz, qrSz).fill(LGRAY);
    }
  } else {
    doc.rect(qrX, qrY, qrSz, qrSz).fill(LGRAY);
  }
  doc.fillColor(NAVY).font(BOLD).fontSize(4.8)
    .text('SCAN TO VERIFY', qrX - 2, 210, { width: qrSz + 4, align: 'center', lineBreak: false });

  // Validity footer stays on this page; no text can trigger PDFKit auto-pagination.
  doc.moveTo(9, 226).lineTo(W - 9, 226).lineWidth(0.45).strokeColor(GOLD).stroke();
  doc.fillColor(DGRAY).font(REG).fontSize(5.7)
    .text(`Valid Until: ${validityDate(person.issued_at)}`, 5, 232, {
      width: W - 10, align: 'center', lineBreak: false,
    });

  doc.restore();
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
