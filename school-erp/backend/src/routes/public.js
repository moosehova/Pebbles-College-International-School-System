const router = require('express').Router();
const pool = require('../config/database');
const { sendMail } = require('../utils/mailer');
const multer = require('multer');
const path = require('path');
const { savePrivateFile, readPrivateFile } = require('../utils/storage');

// Public visitor endpoints. They expose no school records or staff-only data.
const verifyRateMap = new Map();
function checkRate(map, key, limit, windowMs = 60_000) {
  const now = Date.now();
  const current = map.get(key) || { count: 0, reset: now + windowMs };
  if (now > current.reset) { current.count = 0; current.reset = now + windowMs; }
  current.count += 1;
  map.set(key, current);
  return current.count <= limit;
}
const enquiryRates = new Map();
const chatRates = new Map();
const chatUploadRates = new Map();

const CHAT_FILE_TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
};
const chatUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const extension = path.extname(file.originalname || '').toLowerCase();
    if (!CHAT_FILE_TYPES[extension] || file.mimetype !== CHAT_FILE_TYPES[extension]) {
      return cb(new Error('Upload a JPG, PNG, WEBP, GIF or PDF file.'));
    }
    cb(null, true);
  },
});

function safeFilename(value) {
  return path.basename(String(value || 'attachment').replace(/\\/g, '/')).replace(/[\r\n"]/g, '_').slice(0, 180) || 'attachment';
}
function sendPrivateAttachment(res, file, filename, contentType) {
  const safe = safeFilename(filename);
  res.set({
    'Cache-Control': 'private, no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    'Content-Type': contentType || 'application/octet-stream',
    'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(safe),
  });
  return res.send(file);
}

function requestIp(req) { return req.ip || req.socket?.remoteAddress || 'unknown'; }
function text(value, max = 4000) { return typeof value === 'string' ? value.trim().slice(0, max) : ''; }
function validEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 255; }
function validToken(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value || '');
}
function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch]);
}
async function getDefaultSchool() {
  const result = await pool.query('SELECT id FROM schools ORDER BY created_at ASC LIMIT 1');
  return result.rows[0] || null;
}

// GET /api/public/events?count=6 — upcoming public calendar events for the admissions portal
router.get('/events', async (req, res) => {
  try {
    const school = await getDefaultSchool();
    if (!school) return res.json([]);
    const count = Math.min(parseInt(req.query.count) || 6, 20);
    const today = new Date().toISOString().split('T')[0];
    const r = await pool.query(`
      SELECT id, title, description, event_date, end_date, type
      FROM calendar_events
      WHERE school_id = $1
        AND audience = 'all'
        AND COALESCE(end_date, event_date) >= $2
      ORDER BY event_date, title
      LIMIT $3
    `, [school.id, today, count]);
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.json(r.rows);
  } catch (err) {
    console.error('[public events]', err.message);
    res.status(500).json({ error: 'Could not load events' });
  }
});

// POST /api/public/apply — online admission form submission
router.post('/apply', async (req, res) => {
  try {
    const school = await getDefaultSchool();
    if (!school) return res.status(500).json({ error: 'School not configured' });
    const { first_name, last_name, date_of_birth, gender, grade_applied, parent_name, parent_phone, parent_email, previous_school } = req.body;
    if (!text(first_name) || !text(last_name) || !text(parent_name) || !text(parent_phone)) {
      return res.status(400).json({ error: 'Student name, parent name, and parent phone are required.' });
    }
    const r = await pool.query(`
      INSERT INTO admissions (school_id, first_name, last_name, date_of_birth, gender, grade_applied, parent_name, parent_phone, parent_email, previous_school)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      RETURNING id, applied_at
    `, [
      school.id,
      text(first_name), text(last_name),
      date_of_birth || null,
      gender || null,
      grade_applied || null,
      text(parent_name), text(parent_phone),
      text(parent_email).toLowerCase() || null,
      text(previous_school) || null,
    ]);
    res.status(201).json({ success: true, id: r.rows[0].id });
  } catch (err) {
    console.error('[public apply]', err.message);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/public/id-card/:token — QR verification for student/staff identity cards.

router.get('/id-card/:token', async (req,res)=>{
  res.set('X-Robots-Tag','noindex');
  const token=String(req.params.token||'');
  if(!/^[0-9a-f]{64}$/.test(token)) return res.status(400).json({status:'not_found'});
  try {
    const r=await pool.query(`
      SELECT i.status,i.card_number,i.issued_at,i.entity_type,s.name AS school_name,
             CASE WHEN i.entity_type='student' THEN st.first_name ELSE sf.first_name END AS first_name,
             CASE WHEN i.entity_type='student' THEN st.last_name ELSE sf.last_name END AS last_name
      FROM id_card_issuances i JOIN schools s ON s.id=i.school_id
      LEFT JOIN students st ON i.entity_type='student' AND st.id=i.entity_id
      LEFT JOIN staff sf ON i.entity_type='staff' AND sf.id=i.entity_id
      WHERE i.token=$1 ORDER BY i.issued_at DESC LIMIT 1
    `,[token]);
    if(!r.rows[0]) return res.json({status:'not_found'});
    const x=r.rows[0];
    if(x.status!=='active') return res.json({status:x.status});
    return res.json({status:'verified',card_type:x.entity_type,card_number:x.card_number,
      holder:`${x.first_name||''} ${x.last_name||''}`.trim(),school_name:x.school_name,issued_at:x.issued_at});
  } catch(err){console.error('[public id-card verify]',err);res.status(500).json({status:'error'});}
});

// GET /api/public/verify/:token — document verification (rate-limited, no auth)
router.get('/verify/:token', async (req, res) => {
  res.set('X-Robots-Tag', 'noindex');
  const ip = requestIp(req);
  if (!checkRate(verifyRateMap, ip, 10)) return res.status(429).json({ error: 'Too many requests' });
  const { token } = req.params;
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return res.status(400).json({ status: 'not_found' });
  try {
    const r = await pool.query(
      `SELECT di.id, di.document_type, di.document_number, di.issued_at, di.status,
              di.version, sc.name as school_name
       FROM document_issuances di
       JOIN schools sc ON sc.id = di.school_id
       WHERE di.token = $1`,
      [token]
    );
    const row = r.rows[0];
    if (!row) return res.json({ status: 'not_found' });
    if (row.status === 'revoked') return res.json({ status: 'revoked', school_name: row.school_name });
    if (row.status === 'superseded') return res.json({ status: 'superseded', school_name: row.school_name });
    return res.json({
      status: 'verified',
      document_type: row.document_type,
      document_number: row.document_number,
      issued_at: row.issued_at,
      school_name: row.school_name,
    });
  } catch (err) {
    console.error('[public verify]', err.message);
    res.status(500).json({ status: 'error' });
  }
});

// POST /api/public/enquiries — store the enquiry in the CRM, then notify the office.
router.post('/enquiries', async (req, res) => {
  const ip = requestIp(req);
  if (!checkRate(enquiryRates, ip, 5)) {
    return res.status(429).json({ error: 'Too many enquiries. Please try again in a little while.' });
  }
  // Quiet honeypot: bots tend to fill every field; genuine visitors never see this.
  if (text(req.body?.website, 200)) return res.status(201).json({ success: true });

  const fullName = text(req.body?.full_name, 140);
  const email = text(req.body?.email, 255).toLowerCase();
  const phone = text(req.body?.phone, 40);
  const topic = text(req.body?.topic, 100) || 'General enquiry';
  const message = text(req.body?.message, 4000);

  if (fullName.length < 2 || !validEmail(email) || message.length < 8) {
    return res.status(400).json({ error: 'Please provide your name, a valid email address and a little more detail.' });
  }

  try {
    const school = await getDefaultSchool();
    if (!school) return res.status(503).json({ error: 'The school enquiry service is unavailable.' });

    const result = await pool.query(
      'INSERT INTO website_enquiries (school_id,full_name,email,phone,topic,message) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id,created_at',
      [school.id, fullName, email, phone || null, topic, message]
    );
    const enquiry = result.rows[0];

    try {
      await sendMail({
        to: process.env.SCHOOL_ENQUIRY_TO || 'Office.pebblescollege@gmail.com',
        subject: 'Website enquiry: ' + topic,
        text: 'A new Pebbles College website enquiry was submitted.\n\nName: ' + fullName +
          '\nEmail: ' + email + '\nPhone: ' + (phone || 'Not provided') +
          '\nTopic: ' + topic + '\n\nMessage:\n' + message + '\n\nReference: ' + enquiry.id,
        html: '<h2>New Pebbles College website enquiry</h2>' +
          '<p><b>Name:</b> ' + escapeHtml(fullName) + '</p>' +
          '<p><b>Email:</b> ' + escapeHtml(email) + '</p>' +
          '<p><b>Phone:</b> ' + escapeHtml(phone || 'Not provided') + '</p>' +
          '<p><b>Topic:</b> ' + escapeHtml(topic) + '</p>' +
          '<p><b>Message:</b></p><p>' + escapeHtml(message).replace(/\n/g, '<br>') + '</p>' +
          '<p><small>Reference: ' + escapeHtml(enquiry.id) + '</small></p>',
      });
    } catch (mailError) {
      // The CRM record is authoritative; mail delivery must not discard it.
      console.error('[website enquiry notification]', mailError.message);
    }

    res.status(201).json({ success: true, reference: enquiry.id, created_at: enquiry.created_at });
  } catch (err) {
    console.error('[website enquiry POST]', err.message);
    res.status(500).json({ error: 'We could not submit your enquiry. Please try again.' });
  }
});

// POST /api/public/chat/conversations — start a visitor chat.
router.post('/chat/conversations', async (req, res) => {
  const ip = requestIp(req);
  if (!checkRate(chatRates, ip, 10)) {
    return res.status(429).json({ error: 'Please wait before starting another chat.' });
  }
  if (text(req.body?.website, 200)) return res.status(201).json({ success: true });

  const visitorName = text(req.body?.visitor_name, 140);
  const visitorEmail = text(req.body?.visitor_email, 255).toLowerCase();
  const body = text(req.body?.body, 2000);
  if (visitorName.length < 2 || !validEmail(visitorEmail) || body.length < 2) {
    return res.status(400).json({ error: 'Please enter your name, email and message to start the chat.' });
  }

  try {
    const school = await getDefaultSchool();
    if (!school) return res.status(503).json({ error: 'Live chat is temporarily unavailable.' });
    const result = await pool.query(
      'INSERT INTO website_chat_conversations (school_id,visitor_name,visitor_email) VALUES ($1,$2,$3) RETURNING id,visitor_token,status',
      [school.id, visitorName, visitorEmail]
    );
    const conversation = result.rows[0];
    await pool.query(
      "INSERT INTO website_chat_messages (conversation_id,sender_type,sender_name,body) VALUES ($1,'visitor',$2,$3)",
      [conversation.id, visitorName, body]
    );
    try {
      await sendMail({
        to: process.env.SCHOOL_ENQUIRY_TO || 'Office.pebblescollege@gmail.com',
        subject: 'New website live chat from ' + visitorName,
        text: 'A visitor started a live chat on the Pebbles College website.\n\nName: ' + visitorName +
          '\nEmail: ' + visitorEmail + '\nMessage: ' + body + '\n\nOpen the CRM Website Inbox to reply.',
        html: '<h2>New Pebbles College website chat</h2><p><b>Name:</b> ' + escapeHtml(visitorName) +
          '</p><p><b>Email:</b> ' + escapeHtml(visitorEmail) + '</p><p>' + escapeHtml(body) +
          '</p><p>Open the CRM Website Inbox to reply.</p>',
      });
    } catch (mailError) {
      console.error('[website chat notification]', mailError.message);
    }
    res.set('Cache-Control', 'no-store');
    res.status(201).json({
      success: true,
      conversation_id: conversation.id,
      visitor_token: conversation.visitor_token,
      status: conversation.status,
    });
  } catch (err) {
    console.error('[website chat start]', err.message);
    res.status(500).json({ error: 'We could not start the chat. Please try again.' });
  }
});

// GET /api/public/chat/conversations/:token/messages — the token only grants access to one visitor thread.
router.get('/chat/conversations/:token/messages', async (req, res) => {
  const token = req.params.token;
  if (!validToken(token)) return res.status(404).json({ error: 'Conversation not found.' });
  try {
    const conversation = await pool.query(
      'SELECT id,status FROM website_chat_conversations WHERE visitor_token=$1',
      [token]
    );
    if (!conversation.rows[0]) return res.status(404).json({ error: 'Conversation not found.' });
    const result = await pool.query(
      'SELECT id,sender_type,sender_name,body,attachment_url,attachment_name,attachment_type,attachment_size,created_at FROM website_chat_messages WHERE conversation_id=$1 ORDER BY created_at ASC LIMIT 100',
      [conversation.rows[0].id]
    );
    res.set({
      'Cache-Control': 'private, no-store, no-cache, max-age=0, must-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    });
    const messages = result.rows.map(message => ({
      ...message,
      attachment_url: message.attachment_url
        ? '/api/public/chat/conversations/' + encodeURIComponent(token) + '/attachments/' + message.id
        : null,
    }));
    res.json({ status: conversation.rows[0].status, messages });
  } catch (err) {
    console.error('[website chat GET]', err.message);
    res.status(500).json({ error: 'Could not load chat messages.' });
  }
});

// POST /api/public/chat/conversations/:token/messages — visitor reply.
// POST /api/public/chat/conversations/:token/attachments — private visitor upload.
router.post('/chat/conversations/:token/attachments', (req, res) => {
  chatUpload.single('file')(req, res, async uploadError => {
    if (uploadError) return res.status(400).json({ error: uploadError.message || 'Upload failed.' });
    const token = req.params.token;
    if (!validToken(token)) return res.status(404).json({ error: 'Conversation not found.' });
    if (!checkRate(chatUploadRates, requestIp(req), 6, 10 * 60_000)) {
      return res.status(429).json({ error: 'Please wait before uploading another file.' });
    }
    if (!req.file) return res.status(400).json({ error: 'Choose a JPG, PNG, WEBP, GIF or PDF file.' });
    try {
      const conversation = await pool.query(
        'SELECT id,visitor_name,status FROM website_chat_conversations WHERE visitor_token=$1',
        [token]
      );
      const row = conversation.rows[0];
      if (!row || row.status === 'closed') return res.status(410).json({ error: 'This chat is closed.' });
      const storageKey = await savePrivateFile(req.file, 'website-chat/' + row.id);
      const filename = safeFilename(req.file.originalname);
      const body = text(req.body?.body, 2000) || null;
      const result = await pool.query(
        "INSERT INTO website_chat_messages (conversation_id,sender_type,sender_name,body,attachment_url,attachment_name,attachment_type,attachment_size) VALUES ($1,'visitor',$2,$3,$4,$5,$6,$7) RETURNING id,sender_type,sender_name,body,attachment_name,attachment_type,attachment_size,created_at",
        [row.id, row.visitor_name, body, storageKey, filename, req.file.mimetype, req.file.size]
      );
      await pool.query('UPDATE website_chat_conversations SET last_message_at=NOW(),updated_at=NOW() WHERE id=$1', [row.id]);
      res.set('Cache-Control', 'no-store');
      res.status(201).json({
        ...result.rows[0],
        attachment_url: '/api/public/chat/conversations/' + encodeURIComponent(token) + '/attachments/' + result.rows[0].id,
      });
    } catch (err) {
      console.error('[website chat attachment POST]', err.message);
      res.status(500).json({ error: 'We could not upload that file. Please try again.' });
    }
  });
});

// GET /api/public/chat/conversations/:token/attachments/:messageId
router.get('/chat/conversations/:token/attachments/:messageId', async (req, res) => {
  const token = req.params.token;
  if (!validToken(token)) return res.status(404).json({ error: 'Attachment not found.' });
  try {
    const result = await pool.query(
      `SELECT m.attachment_url,m.attachment_name,m.attachment_type,c.id
       FROM website_chat_messages m
       JOIN website_chat_conversations c ON c.id=m.conversation_id
       WHERE c.visitor_token=$1 AND m.id=$2 AND m.attachment_url IS NOT NULL`,
      [token, req.params.messageId]
    );
    const row = result.rows[0];
    if (!row) return res.status(404).json({ error: 'Attachment not found.' });
    const file = await readPrivateFile(row.attachment_url);
    return sendPrivateAttachment(res, file.buffer, row.attachment_name, row.attachment_type || file.contentType);
  } catch (err) {
    console.error('[website chat attachment GET]', err.message);
    res.status(404).json({ error: 'Attachment is no longer available.' });
  }
});

router.post('/chat/conversations/:token/messages', async (req, res) => {
  const token = req.params.token;
  if (!validToken(token)) return res.status(404).json({ error: 'Conversation not found.' });
  if (!checkRate(chatRates, requestIp(req), 25)) return res.status(429).json({ error: 'Please slow down and try again.' });
  const body = text(req.body?.body, 2000);
  if (!body) return res.status(400).json({ error: 'Please enter a message.' });

  try {
    const conversation = await pool.query(
      'SELECT id,visitor_name,status FROM website_chat_conversations WHERE visitor_token=$1',
      [token]
    );
    const row = conversation.rows[0];
    if (!row || row.status === 'closed') return res.status(410).json({ error: 'This chat is closed.' });
    const result = await pool.query(
      "INSERT INTO website_chat_messages (conversation_id,sender_type,sender_name,body) VALUES ($1,'visitor',$2,$3) RETURNING id,sender_type,sender_name,body,created_at",
      [row.id, row.visitor_name, body]
    );
    await pool.query(
      'UPDATE website_chat_conversations SET last_message_at=NOW(),updated_at=NOW() WHERE id=$1',
      [row.id]
    );
    try {
      const details = await pool.query('SELECT visitor_email,visitor_name FROM website_chat_conversations WHERE id=$1', [row.id]);
      const visitor = details.rows[0];
      if (visitor) {
        await sendMail({
          to: process.env.SCHOOL_ENQUIRY_TO || 'Office.pebblescollege@gmail.com',
          subject: 'New message in Pebbles website chat',
          text: visitor.visitor_name + ' (' + visitor.visitor_email + ') sent a new website chat message:\\n\\n' + body + '\\n\\nOpen the CRM Website Inbox to reply.',
          html: '<h2>New website chat message</h2><p><b>' + escapeHtml(visitor.visitor_name) +
            '</b> (' + escapeHtml(visitor.visitor_email) + ')</p><p>' + escapeHtml(body) +
            '</p><p>Open the CRM Website Inbox to reply.</p>',
        });
      }
    } catch (mailError) {
      console.error('[website chat message notification]', mailError.message);
    }
    res.set('Cache-Control', 'no-store');
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[website chat message POST]', err.message);
    res.status(500).json({ error: 'Could not send your message.' });
  }
});

module.exports = router;
