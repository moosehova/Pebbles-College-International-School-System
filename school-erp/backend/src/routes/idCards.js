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

  // Exact 54 x 86 mm V3 geometry: complete logo, gold rule, navy centre,
  // portrait/name/badge, then a clean white data panel.
  doc.save();
  doc.roundedRect(0, 0, W, H, 7).clip();
  doc.rect(0, 0, W, H).fill(WHITE);

  const logo = getLogoBuf();
  if (logo) {
    doc.image(logo, 5, 3, { fit: [W - 10, 58], align: 'center', valign: 'center' });
  }

  doc.rect(0, 64, W, 3).fill(GOLD);
  doc.rect(0, 67, W, 105).fill(NAVY);

  const photoW = 61, photoH = 65;
  const photoX = (W - photoW) / 2;
  const photoY = 67;
  doc.roundedRect(photoX - 2.5, photoY - 2.5, photoW + 5, photoH + 5, 7).fill('#F4CE58');

  let photoBuf = null;
  if (person.photo_url) {
    try {
      const raw = String(person.photo_url).trim();
      const url = /^https?:\/\//i.test(raw)
        ? raw
        : `${publicApiUrl.replace(/\/$/, '')}/${raw.replace(/^\/+/, '')}`;
      const resp = await fetch(url);
      if (resp.ok && (resp.headers.get('content-type') || '').startsWith('image/')) {
        photoBuf = Buffer.from(await resp.arrayBuffer());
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

  const fullName = `${person.first_name || ''} ${person.last_name || ''}`.trim() || '—';
  let nameSize = 10;
  while (nameSize > 7 && doc.widthOfString(fullName, { font: BOLD, size: nameSize }) > W - 16) nameSize -= 0.5;
  doc.fillColor(WHITE).font(BOLD).fontSize(nameSize)
    .text(fullName, 8, 141, { width: W - 16, align: 'center', lineBreak: false });

  const badgeLabel = person.entity_type === 'student' ? 'STUDENT IDENTITY CARD' : 'STAFF IDENTITY CARD';
  const badgeW = 96, badgeH = 13, badgeX = (W - badgeW) / 2, badgeY = 159;
  doc.roundedRect(badgeX, badgeY, badgeW, badgeH, 6.5).fill('#F4CE58');
  doc.fillColor(NAVY).font(BOLD).fontSize(6.0)
    .text(badgeLabel, badgeX, badgeY + 3.4, { width: badgeW, align: 'center', lineBreak: false });

  // White panel begins below the identity badge. No curve or footer line crosses data.
  doc.rect(0, 172, W, H - 172).fill(WHITE);
  doc.moveTo(0, 172).bezierCurveTo(38, 167, 112, 167, W, 172)
    .lineWidth(0.7).strokeColor(BORDER).stroke();

  const drawInfo = (y, label, value) => {
    doc.fillColor(MGRAY).font(REG).fontSize(5.1)
      .text(String(label).toUpperCase(), 10, y, { width: 82, lineBreak: false });
    const text = String(value || '—');
    let size = 7.2;
    while (size > 5.3 && doc.widthOfString(text, { font: BOLD, size }) > 82) size -= 0.3;
    doc.fillColor(DGRAY).font(BOLD).fontSize(size)
      .text(text, 10, y + 7, { width: 82, lineBreak: false });
  };

  const numLabel = person.entity_type === 'student' ? 'Student Number' : 'Staff Number';
  const detailLabel = person.entity_type === 'student' ? 'Class' : 'Position';
  drawInfo(180, numLabel, person.card_number);
  drawInfo(196, detailLabel, person.detail);
  if (person.entity_type === 'staff' && person.department) {
    drawInfo(212, 'Department', person.department);
  } else if (person.entity_type === 'student') {
    drawInfo(212, 'Academic Year', academicYear());
  }

  const qrSz = 34, qrX = 111, qrY = 187;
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
  doc.fillColor(NAVY).font(BOLD).fontSize(4.6)
    .text('SCAN TO VERIFY', qrX - 2, 224, { width: qrSz + 4, align: 'center', lineBreak: false });

  doc.fillColor(NAVY).font(BOLD).fontSize(5.0)
    .text(`VALID UNTIL: ${validityDate(person.issued_at).toUpperCase()}`, 5, 234, {
      width: W - 10, align: 'center', lineBreak: false,
    });

  doc.rect(0, 241, W, 2).fill(GOLD);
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
             i.status AS card_status, i.issued_at, i.token
      FROM students s
      LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN LATERAL (
        SELECT status, issued_at, token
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
           i.status AS card_status, i.issued_at, i.token
    FROM staff s
    LEFT JOIN LATERAL (
      SELECT status, issued_at, token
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
    const people = await queryPeople(req.user.school_id, type, search);
    const publicApiUrl = (process.env.PUBLIC_API_URL || 'https://api.pebbleseducation.com.au').replace(/\/$/, '');
    await Promise.all(people.map(async person => {
      if (person.card_status === 'active' && person.token) {
        try {
          person.qr_data_url = await QRCode.toDataURL(
            `${publicApiUrl}/api/public/id-card/${person.token}`,
            { margin: 1, width: 180, errorCorrectionLevel: 'M', color: { dark: NAVY, light: WHITE } }
          );
        } catch (qrError) {
          console.error('[id-cards preview qr]', qrError);
          person.qr_data_url = null;
        }
      }
      // Do not return the raw verification token to the browser.
      delete person.token;
    }));
    res.json({ people });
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
