const router      = require('express').Router();
const crypto      = require('crypto');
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

    const doc = new PDFDocument({ size: [153, 243], margin: 0, autoFirstPage: false });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="pebbles-id-cards.pdf"');
    res.setHeader('Cache-Control', 'private, no-store');
    doc.pipe(res);

    for (const p of people) {
      doc.addPage({ size: [153, 243], margin: 0 });

      // Card border
      doc.roundedRect(4, 4, 145, 235, 8).lineWidth(1).strokeColor('#D8E0EA').stroke();

      // Navy header
      doc.rect(4, 4, 145, 54).fill('#192C46');

      // School name in header
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(10)
        .text('PEBBLES COLLEGE', 10, 14, { width: 133, align: 'center' });
      doc.font('Helvetica').fontSize(7)
        .text('INTERNATIONAL SCHOOL', 10, 29, { width: 133, align: 'center' });

      // Card type badge
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#D9B86C')
        .text(p.entity_type === 'student' ? 'STUDENT IDENTITY CARD' : 'STAFF IDENTITY CARD', 10, 43, { width: 133, align: 'center' });

      // Photo (if available)
      if (p.photo_url) {
        try {
          const photoUrl = /^https?:\/\//i.test(p.photo_url)
            ? p.photo_url
            : PUBLIC_API + '/' + String(p.photo_url).replace(/^\/+/, '');
          const img = await fetch(photoUrl);
          if (img.ok) {
            const buf = Buffer.from(await img.arrayBuffer());
            doc.image(buf, 54, 66, { fit: [45, 52] });
          }
        } catch (_) {}
      }

      // Name
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#192C46')
        .text((p.first_name + ' ' + p.last_name).toUpperCase(), 9, 125, { width: 135, align: 'center', lineBreak: false });

      // ID number label + value
      doc.font('Helvetica').fontSize(7).fillColor('#64748B')
        .text(p.entity_type === 'student' ? 'STUDENT NUMBER' : 'STAFF NUMBER', 9, 142, { width: 135, align: 'center' });
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#192C46')
        .text(p.card_number || '—', 9, 153, { width: 135, align: 'center' });

      // Position / class
      doc.font('Helvetica').fontSize(7).fillColor('#334155')
        .text(p.detail || '—', 9, 168, { width: 135, align: 'center' });

      // QR code
      const qrDataUrl = await QRCode.toDataURL(
        `${PUBLIC_API}/api/public/id-card/${p.token}`,
        { margin: 1, width: 150 }
      );
      doc.image(Buffer.from(qrDataUrl.split(',')[1], 'base64'), 55, 181, { width: 42, height: 42 });

      // Scan label
      doc.font('Helvetica').fontSize(5.5).fillColor('#64748B')
        .text('SCAN TO VERIFY', 9, 227, { width: 135, align: 'center' });
    }

    doc.end();
  } catch (e) {
    console.error('[id-card pdf]', e);
    if (!res.headersSent) res.status(500).json({ error: 'Could not generate ID card PDF.' });
  }
});

module.exports = router;
