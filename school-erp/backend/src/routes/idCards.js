const router      = require('express').Router();
const crypto      = require('crypto');
const fs          = require('fs');
const path        = require('path');
const PDFDocument = require('pdfkit');
const QRCode      = require('qrcode');
const pool        = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate, authorize('admin', 'super_admin', 'admin_officer'));

// ── Helpers ──────────────────────────────────────────────────────────────────

async function queryPeople(school, type, search = '') {
  const pattern = '%' + search + '%';
  if (type === 'student') {
    const r = await pool.query(`
      SELECT s.id, s.student_number AS card_number, s.first_name, s.last_name,
             s.photo_url, s.is_active, c.name AS detail, 'student' AS entity_type,
             i.status AS card_status, i.issued_at
      FROM students s
      LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN LATERAL (
        SELECT status, issued_at FROM id_card_issuances
        WHERE school_id = s.school_id AND entity_type = 'student' AND entity_id = s.id
        ORDER BY issued_at DESC LIMIT 1
      ) i ON true
      WHERE s.school_id = $1
        AND (s.first_name ILIKE $2 OR s.last_name ILIKE $2 OR s.student_number ILIKE $2)
      ORDER BY s.last_name, s.first_name
      LIMIT 500
    `, [school, pattern]);
    return r.rows;
  }
  const r = await pool.query(`
    SELECT s.id, s.staff_number AS card_number, s.first_name, s.last_name,
           s.photo_url, s.is_active, s.position AS detail, 'staff' AS entity_type,
           i.status AS card_status, i.issued_at
    FROM staff s
    LEFT JOIN LATERAL (
      SELECT status, issued_at FROM id_card_issuances
      WHERE school_id = s.school_id AND entity_type = 'staff' AND entity_id = s.id
      ORDER BY issued_at DESC LIMIT 1
    ) i ON true
    WHERE s.school_id = $1
      AND (s.first_name ILIKE $2 OR s.last_name ILIKE $2 OR s.staff_number ILIKE $2)
    ORDER BY s.last_name, s.first_name
    LIMIT 500
  `, [school, pattern]);
  return r.rows;
}

async function issueCard(client, school, type, id, userId) {
  const table = type === 'student' ? 'students' : 'staff';
  const col   = type === 'student' ? 'student_number' : 'staff_number';
  const statusCol = type === 'staff' ? ',employment_status' : '';

  const p = await client.query(
    `SELECT id, ${col} AS card_number, is_active${statusCol} FROM ${table} WHERE id=$1 AND school_id=$2`,
    [id, school]
  );
  if (!p.rows[0]) return null;
  if (p.rows[0].is_active === false) return null;
  if (String(p.rows[0].employment_status || '').toUpperCase() === 'SEPARATED') return null;

  await client.query(
    "UPDATE id_card_issuances SET status='revoked', revoked_at=NOW() WHERE school_id=$1 AND entity_type=$2 AND entity_id=$3 AND status='active'",
    [school, type, id]
  );

  const token = crypto.randomBytes(32).toString('hex');
  const i = await client.query(
    "INSERT INTO id_card_issuances(school_id,entity_type,entity_id,card_number,token,issued_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,token,status,issued_at",
    [school, type, id, p.rows[0].card_number, token, userId]
  );
  return { person: p.rows[0], issuance: i.rows[0] };
}

// ── Routes ───────────────────────────────────────────────────────────────────

router.get('/', async (req, res) => {
  try {
    const type = ['student', 'staff'].includes(req.query.type) ? req.query.type : 'student';
    res.json({ people: await queryPeople(req.user.school_id, type, String(req.query.search || '').slice(0, 100)) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Could not load ID card records.' });
  }
});

router.post('/issue', async (req, res) => {
  const { entity_type, entity_id } = req.body || {};
  if (!['student', 'staff'].includes(entity_type) || !entity_id)
    return res.status(400).json({ error: 'Select a valid person.' });

  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const x = await issueCard(c, req.user.school_id, entity_type, entity_id, req.user.id);
    if (!x) { await c.query('ROLLBACK'); return res.status(404).json({ error: 'Record not found.' }); }
    await c.query('COMMIT');
    res.status(201).json(x.issuance);
  } catch (e) {
    await c.query('ROLLBACK');
    console.error(e);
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
      if (['student', 'staff'].includes(x.entity_type) && x.entity_id) {
        if (await issueCard(c, req.user.school_id, x.entity_type, x.entity_id, req.user.id)) count++;
      }
    }
    await c.query('COMMIT');
    res.status(201).json({ issued: count });
  } catch (e) {
    await c.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error: 'Could not issue selected cards.' });
  } finally {
    c.release();
  }
});

router.post('/revoke', async (req, res) => {
  const { entity_type, entity_id } = req.body || {};
  if (!['student', 'staff'].includes(entity_type) || !entity_id)
    return res.status(400).json({ error: 'Invalid card record.' });
  try {
    const r = await pool.query(
      "UPDATE id_card_issuances SET status='revoked', revoked_at=NOW() WHERE school_id=$1 AND entity_type=$2 AND entity_id=$3 AND status='active' RETURNING id",
      [req.user.school_id, entity_type, entity_id]
    );
    res.json({ revoked: r.rowCount });
  } catch (e) {
    res.status(500).json({ error: 'Could not revoke card.' });
  }
});

// ── PDF generation ───────────────────────────────────────────────────────────

const ASSETS_DIR = path.join(__dirname, '../assets');
const MONTHS_EN  = ['January','February','March','April','May','June',
                    'July','August','September','October','November','December'];

function formatValidUntil() {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 3);
  return `${d.getDate()} ${MONTHS_EN[d.getMonth()]} ${d.getFullYear()}`;
}

function drawPhotoPlaceholder(doc, x, y, w, h, r) {
  doc.save();
  doc.roundedRect(x, y, w, h, r).clip();
  doc.rect(x, y, w, h).fill('#e2e8f0');
  const cx = x + w / 2;
  doc.circle(cx, y + h * 0.32, h * 0.15).fill('#94a3b8');
  doc.roundedRect(cx - w * 0.22, y + h * 0.53, w * 0.44, h * 0.47, h * 0.06).fill('#94a3b8');
  doc.restore();
}

router.get('/print.pdf', async (req, res) => {
  try {
    const keys = String(req.query.ids || '').split(',').slice(0, 300);
    if (!keys.length || !keys[0]) return res.status(400).json({ error: 'Select records to print.' });

    const PUBLIC_API = process.env.PUBLIC_API_URL || 'https://api.pebbleseducation.com.au';

    // Collect people with active issuance tokens
    const people = [];
    for (const key of keys) {
      const [type, id] = key.split(':');
      if (!['student', 'staff'].includes(type) || !id) continue;

      const table = type === 'student' ? 'students' : 'staff';
      const col   = type === 'student' ? 'student_number' : 'staff_number';
      const joinClause = type === 'student'
        ? "LEFT JOIN enrollments e ON e.student_id=p.id AND e.status='active' LEFT JOIN classes c ON c.id=e.class_id"
        : '';
      const detailCol = type === 'student' ? 'c.name' : 'p.position';

      const p = await pool.query(
        `SELECT p.id, p.${col} AS card_number, p.first_name, p.last_name, p.photo_url,
                ${detailCol} AS detail, '${type}' AS entity_type
         FROM ${table} p ${joinClause}
         WHERE p.id=$1 AND p.school_id=$2`,
        [id, req.user.school_id]
      );
      if (!p.rows[0]) continue;

      const i = await pool.query(
        "SELECT token FROM id_card_issuances WHERE school_id=$1 AND entity_type=$2 AND entity_id=$3 AND status='active' ORDER BY issued_at DESC LIMIT 1",
        [req.user.school_id, type, id]
      );
      if (i.rows[0]) people.push({ ...p.rows[0], token: i.rows[0].token });
    }

    if (!people.length) return res.status(400).json({ error: 'No active cards selected. Issue cards first.' });

    // ── Design constants (54×86mm = 153×243pt) ───────────────────────────────
    const W = 153, H = 243;
    const NAVY  = '#10294b';
    const G1    = '#b88b2f';   // dark gold
    const G2    = '#f0ce72';   // mid gold
    const G3    = '#c99e42';   // warm gold
    const LGRAY = '#788394';   // field label grey
    const DNAVY = '#1c293b';   // field value dark navy

    // Section Y positions
    const Y_RULE   = 49;   // gold rule starts here
    const Y_NAVY   = 52;   // navy section starts
    const Y_DETAIL = 172;  // white details section starts
    const Y_FOOTER = 230;  // footer gold line

    // Load school logo once per batch
    let logoBuf = null;
    try { logoBuf = fs.readFileSync(path.join(ASSETS_DIR, 'logo.png')); } catch (_) {}

    const doc = new PDFDocument({ size: [W, H], margin: 0, autoFirstPage: false });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="pebbles-id-cards.pdf"');
    res.setHeader('Cache-Control', 'private, no-store');
    doc.pipe(res);

    for (const p of people) {
      doc.addPage({ size: [W, H], margin: 0 });

      // ── 1. White base ───────────────────────────────────────────────────────
      doc.rect(0, 0, W, H).fill('#FFFFFF');

      // ── 2. Logo zone (white background) ────────────────────────────────────
      if (logoBuf) {
        const lSz = 22;
        doc.image(logoBuf, (W - lSz) / 2, 5, { width: lSz, height: lSz });
        doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(8)
          .text('PEBBLES COLLEGE', 0, 31, { width: W, align: 'center', lineBreak: false });
        doc.fillColor(LGRAY).font('Helvetica').fontSize(6)
          .text('INTERNATIONAL SCHOOL', 0, 41, { width: W, align: 'center', lineBreak: false });
      } else {
        doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(10)
          .text('PEBBLES COLLEGE', 0, 14, { width: W, align: 'center', lineBreak: false });
        doc.fillColor(LGRAY).font('Helvetica').fontSize(7)
          .text('INTERNATIONAL SCHOOL', 0, 29, { width: W, align: 'center', lineBreak: false });
      }

      // ── 3. Gold gradient rule ───────────────────────────────────────────────
      const rGrad = doc.linearGradient(0, Y_RULE, W, Y_RULE);
      rGrad.stop(0, G1).stop(0.5, G2).stop(1, G3);
      doc.rect(0, Y_RULE, W, Y_NAVY - Y_RULE).fill(rGrad);

      // ── 4. Navy middle section ──────────────────────────────────────────────
      doc.rect(0, Y_NAVY, W, Y_DETAIL - Y_NAVY).fill(NAVY);

      // ── 5. White curved transition (half-ellipse at navy/detail boundary) ──
      // Ellipse centred at Y_DETAIL with ry=8.5 creates the half-moon curve
      doc.ellipse(W / 2, Y_DETAIL, W / 2 + 10, 8.5).fill('#FFFFFF');

      // ── 6. Portrait ─────────────────────────────────────────────────────────
      const pW = 62, pH = 71, brd = 2.8, rad = 11;
      const pX = (W - pW) / 2;   // 45.5
      const pY = Y_NAVY + 8;     // 60

      // Gold border ring
      doc.roundedRect(pX - brd, pY - brd, pW + brd * 2, pH + brd * 2, rad + brd).fill(G2);

      if (p.photo_url) {
        try {
          const photoUrl = /^https?:\/\//i.test(p.photo_url)
            ? p.photo_url
            : PUBLIC_API + '/' + String(p.photo_url).replace(/^\/+/, '');
          const img = await fetch(photoUrl);
          if (img.ok) {
            const buf = Buffer.from(await img.arrayBuffer());
            doc.save();
            doc.roundedRect(pX, pY, pW, pH, rad).clip();
            doc.image(buf, pX, pY, { width: pW, height: pH });
            doc.restore();
          } else {
            drawPhotoPlaceholder(doc, pX, pY, pW, pH, rad);
          }
        } catch (_) { drawPhotoPlaceholder(doc, pX, pY, pW, pH, rad); }
      } else {
        drawPhotoPlaceholder(doc, pX, pY, pW, pH, rad);
      }

      // ── 7. Person name ──────────────────────────────────────────────────────
      const nameY = pY + pH + 7;   // 138
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(11)
        .text(`${p.first_name} ${p.last_name}`, 8, nameY, { width: W - 16, align: 'center', lineBreak: false });

      // ── 8. Identity card badge ──────────────────────────────────────────────
      const bLabel = p.entity_type === 'student' ? 'STUDENT IDENTITY CARD' : 'STAFF IDENTITY CARD';
      const bW = 110, bH = 15, bX = (W - 110) / 2, bY = nameY + 14;   // bY ≈ 152
      const bGrad = doc.linearGradient(bX, bY, bX + bW, bY);
      bGrad.stop(0, G2).stop(1, '#d6ad4f');
      doc.roundedRect(bX, bY, bW, bH, 7.5).fill(bGrad);
      doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(6.5)
        .text(bLabel, bX, bY + 4.5, { width: bW, align: 'center', lineBreak: false });

      // ── 9. Detail fields (left) + QR code (right) ──────────────────────────
      const dPX = 10, dPY = Y_DETAIL + 9;   // 181
      const qSz = 34, qX = W - dPX - qSz;    // 109
      const fW  = qX - dPX - 7;              // 82

      // Gold vertical rule between fields and QR
      doc.moveTo(qX - 4, Y_DETAIL + 7).lineTo(qX - 4, Y_DETAIL + 55)
        .lineWidth(0.7).strokeColor(G2).stroke();

      // Helper: label (grey, 5pt) + value (dark navy bold, 8pt)
      const field = (label, value, fy) => {
        doc.fillColor(LGRAY).font('Helvetica').fontSize(5)
          .text(label.toUpperCase(), dPX, fy, { width: fW, lineBreak: false });
        doc.fillColor(DNAVY).font('Helvetica-Bold').fontSize(8)
          .text(value || '—', dPX, fy + 7, { width: fW, lineBreak: false });
      };

      field(p.entity_type === 'student' ? 'Student Number' : 'Staff Number', p.card_number, dPY);
      field(p.entity_type === 'student' ? 'Class' : 'Position', p.detail, dPY + 17);
      if (p.entity_type === 'student') {
        const yr = new Date().getFullYear();
        field('Academic Year', `${yr}/${yr + 1}`, dPY + 34);
      }

      // QR code
      const qrDataUrl = await QRCode.toDataURL(
        `${PUBLIC_API}/api/public/id-card/${p.token}`,
        { margin: 1, width: 150, color: { dark: NAVY, light: '#FFFFFF' } }
      );
      doc.image(Buffer.from(qrDataUrl.split(',')[1], 'base64'), qX, Y_DETAIL + 8, { width: qSz, height: qSz });
      doc.fillColor(LGRAY).font('Helvetica').fontSize(4.5)
        .text('SCAN TO VERIFY', qX, Y_DETAIL + 8 + qSz + 2, { width: qSz, align: 'center', lineBreak: false });

      // ── 10. Footer ───────────────────────────────────────────────────────────
      const fGrad = doc.linearGradient(0, Y_FOOTER, W, Y_FOOTER);
      fGrad.stop(0, G1).stop(0.5, G2).stop(1, G1);
      doc.rect(0, Y_FOOTER, W, 2).fill(fGrad);
      doc.fillColor(DNAVY).font('Helvetica-Bold').fontSize(5.3)
        .text(`VALID UNTIL: ${formatValidUntil()}`, 0, Y_FOOTER + 4, { width: W, align: 'center', lineBreak: false });
    }

    doc.end();
  } catch (e) {
    console.error('[id-card pdf]', e);
    if (!res.headersSent) res.status(500).json({ error: 'Could not generate ID card PDF.' });
  }
});

module.exports = router;
