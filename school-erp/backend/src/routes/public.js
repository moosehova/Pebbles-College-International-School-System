const router = require('express').Router();
const pool = require('../config/database');
const { sendMail } = require('../utils/mailer');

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
      'SELECT id,sender_type,sender_name,body,created_at FROM website_chat_messages WHERE conversation_id=$1 ORDER BY created_at ASC LIMIT 100',
      [conversation.rows[0].id]
    );
    res.set('Cache-Control', 'no-store');
    res.json({ status: conversation.rows[0].status, messages: result.rows });
  } catch (err) {
    console.error('[website chat GET]', err.message);
    res.status(500).json({ error: 'Could not load chat messages.' });
  }
});

// POST /api/public/chat/conversations/:token/messages — visitor reply.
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
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[website chat message POST]', err.message);
    res.status(500).json({ error: 'Could not send your message.' });
  }
});

module.exports = router;
