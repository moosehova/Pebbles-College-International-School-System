const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
const multer = require('multer');
const path = require('path');
const { savePrivateFile, readPrivateFile } = require('../utils/storage');

router.use(authenticate);
router.use(authorize('admin', 'super_admin', 'admin_officer', 'receptionist'));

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
const staffUploadCounts = new Map();
function safeFilename(value) {
  return path.basename(String(value || 'attachment').replace(/\\/g, '/')).replace(/[\r\n"]/g, '_').slice(0, 180) || 'attachment';
}
function sendPrivateAttachment(res, buffer, filename, contentType) {
  const safe = safeFilename(filename);
  res.set({
    'Cache-Control': 'private, no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    'Content-Type': contentType || 'application/octet-stream',
    'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(safe),
  });
  return res.send(buffer);
}


router.get('/enquiries', async (req, res) => {
  try {
    const status = ['new', 'in_progress', 'resolved'].includes(req.query.status) ? req.query.status : null;
    const params = [req.user.school_id];
    let where = 'WHERE school_id=$1';
    if (status) { params.push(status); where += ' AND status=$' + params.length; }
    const result = await pool.query(
      'SELECT id,full_name,email,phone,topic,message,status,created_at,updated_at FROM website_enquiries ' +
      where + " ORDER BY CASE status WHEN 'new' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END, created_at DESC LIMIT 200",
      params
    );
    res.set({ 'Cache-Control': 'private, no-store, no-cache, max-age=0, must-revalidate', Pragma: 'no-cache', Expires: '0' });
    res.json(result.rows);
  } catch (err) {
    console.error('[website inbox enquiries]', err.message);
    res.status(500).json({ error: 'Could not load website enquiries.' });
  }
});

router.patch('/enquiries/:id', async (req, res) => {
  const status = req.body?.status;
  if (!['new', 'in_progress', 'resolved'].includes(status)) return res.status(400).json({ error: 'Invalid enquiry status.' });
  try {
    const result = await pool.query(
      'UPDATE website_enquiries SET status=$1,handled_by=$2,updated_at=NOW() WHERE id=$3 AND school_id=$4 RETURNING id,status,updated_at',
      [status, req.user.id, req.params.id, req.user.school_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Enquiry not found.' });
    res.json(result.rows[0]);
  } catch (err) {
    console.error('[website inbox enquiry update]', err.message);
    res.status(500).json({ error: 'Could not update enquiry.' });
  }
});

router.get('/chats', async (req, res) => {
  try {
    const status = req.query.status === 'closed' ? 'closed' : req.query.status === 'all' ? null : 'open';
    const params = [req.user.school_id];
    let where = 'WHERE c.school_id=$1';
    if (status) { params.push(status); where += ' AND c.status=$' + params.length; }
    const result = await pool.query(
      "SELECT c.id,c.visitor_name,c.visitor_email,c.status,c.last_message_at,c.created_at," +
      "(SELECT body FROM website_chat_messages m WHERE m.conversation_id=c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message," +
      "(SELECT COUNT(*)::int FROM website_chat_messages m WHERE m.conversation_id=c.id AND m.sender_type='visitor' AND m.read_at IS NULL) AS unread " +
      'FROM website_chat_conversations c ' + where + ' ORDER BY c.last_message_at DESC LIMIT 200',
      params
    );
    res.set({ 'Cache-Control': 'private, no-store, no-cache, max-age=0, must-revalidate', Pragma: 'no-cache', Expires: '0' });
    res.json(result.rows);
  } catch (err) {
    console.error('[website inbox chats]', err.message);
    res.status(500).json({ error: 'Could not load website chats.' });
  }
});

router.get('/chats/:id/messages', async (req, res) => {
  try {
    const owner = await pool.query('SELECT id FROM website_chat_conversations WHERE id=$1 AND school_id=$2', [req.params.id, req.user.school_id]);
    if (!owner.rows[0]) return res.status(404).json({ error: 'Conversation not found.' });
    const result = await pool.query(
      'SELECT id,sender_type,sender_user_id,sender_name,body,attachment_url,attachment_name,attachment_type,attachment_size,read_at,created_at FROM website_chat_messages WHERE conversation_id=$1 ORDER BY created_at ASC LIMIT 200',
      [req.params.id]
    );
    await pool.query("UPDATE website_chat_messages SET read_at=NOW() WHERE conversation_id=$1 AND sender_type='visitor' AND read_at IS NULL", [req.params.id]);
    res.set({
      'Cache-Control': 'private, no-store, no-cache, max-age=0, must-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    });
    const messages = result.rows.map(message => ({
      ...message,
      attachment_url: message.attachment_url
        ? '/website-inbox/chats/' + req.params.id + '/attachments/' + message.id
        : null,
    }));
    res.json({ messages });
  } catch (err) {
    console.error('[website inbox chat messages]', err.message);
    res.status(500).json({ error: 'Could not load chat conversation.' });
  }
});

// Staff uploads are private and scoped to their own school's website chat.
router.post('/chats/:id/attachments', (req, res) => {
  chatUpload.single('file')(req, res, async uploadError => {
    if (uploadError) return res.status(400).json({ error: uploadError.message || 'Upload failed.' });
    if (!req.file) return res.status(400).json({ error: 'Choose a JPG, PNG, WEBP, GIF or PDF file.' });
    const key = req.user.id;
    const now = Date.now();
    const current = staffUploadCounts.get(key) || { count: 0, reset: now + 10 * 60_000 };
    if (now > current.reset) { current.count = 0; current.reset = now + 10 * 60_000; }
    current.count += 1;
    staffUploadCounts.set(key, current);
    if (current.count > 12) return res.status(429).json({ error: 'Please wait before uploading another file.' });

    try {
      const owner = await pool.query(
        'SELECT id,status FROM website_chat_conversations WHERE id=$1 AND school_id=$2',
        [req.params.id, req.user.school_id]
      );
      const conversation = owner.rows[0];
      if (!conversation) return res.status(404).json({ error: 'Conversation not found.' });
      if (conversation.status === 'closed') return res.status(409).json({ error: 'Reopen this chat before sending an attachment.' });
      const storageKey = await savePrivateFile(req.file, 'website-chat/' + conversation.id);
      const filename = safeFilename(req.file.originalname);
      const senderName = [req.user.first_name, req.user.last_name].filter(Boolean).join(' ') || 'Pebbles College';
      const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 2000) || null : null;
      const result = await pool.query(
        "INSERT INTO website_chat_messages (conversation_id,sender_type,sender_user_id,sender_name,body,attachment_url,attachment_name,attachment_type,attachment_size) VALUES ($1,'staff',$2,$3,$4,$5,$6,$7,$8) RETURNING id,sender_type,sender_user_id,sender_name,body,attachment_name,attachment_type,attachment_size,created_at",
        [conversation.id, req.user.id, senderName, body, storageKey, filename, req.file.mimetype, req.file.size]
      );
      await pool.query('UPDATE website_chat_conversations SET last_message_at=NOW(),updated_at=NOW(),assigned_to=$1 WHERE id=$2', [req.user.id, conversation.id]);
      res.set('Cache-Control', 'no-store');
      res.status(201).json({
        ...result.rows[0],
        attachment_url: '/website-inbox/chats/' + conversation.id + '/attachments/' + result.rows[0].id,
      });
    } catch (err) {
      console.error('[website inbox attachment POST]', err.message);
      res.status(500).json({ error: 'We could not upload that file. Please try again.' });
    }
  });
});

// Protected staff download. Ownership is checked before reading private storage.
router.get('/chats/:id/attachments/:messageId', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT m.attachment_url,m.attachment_name,m.attachment_type
       FROM website_chat_messages m
       JOIN website_chat_conversations c ON c.id=m.conversation_id
       WHERE c.id=$1 AND c.school_id=$2 AND m.id=$3 AND m.attachment_url IS NOT NULL`,
      [req.params.id, req.user.school_id, req.params.messageId]
    );
    const row = result.rows[0];
    if (!row) return res.status(404).json({ error: 'Attachment not found.' });
    const file = await readPrivateFile(row.attachment_url);
    return sendPrivateAttachment(res, file.buffer, row.attachment_name, row.attachment_type || file.contentType);
  } catch (err) {
    console.error('[website inbox attachment GET]', err.message);
    res.status(404).json({ error: 'Attachment is no longer available.' });
  }
});

router.post('/chats/:id/replies', async (req, res) => {
  const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 2000) : '';
  if (!body) return res.status(400).json({ error: 'Reply cannot be empty.' });
  try {
    const owner = await pool.query('SELECT id,status FROM website_chat_conversations WHERE id=$1 AND school_id=$2', [req.params.id, req.user.school_id]);
    if (!owner.rows[0]) return res.status(404).json({ error: 'Conversation not found.' });
    if (owner.rows[0].status === 'closed') return res.status(409).json({ error: 'This conversation is closed.' });
    const displayName = [req.user.first_name, req.user.last_name].filter(Boolean).join(' ') || 'Pebbles College';
    const result = await pool.query(
      "INSERT INTO website_chat_messages (conversation_id,sender_type,sender_user_id,sender_name,body) VALUES ($1,'staff',$2,$3,$4) RETURNING id,sender_type,sender_name,body,created_at",
      [req.params.id, req.user.id, displayName, body]
    );
    await pool.query('UPDATE website_chat_conversations SET last_message_at=NOW(),updated_at=NOW(),assigned_to=$1 WHERE id=$2', [req.user.id, req.params.id]);
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[website inbox chat reply]', err.message);
    res.status(500).json({ error: 'Could not send reply.' });
  }
});

router.patch('/chats/:id/status', async (req, res) => {
  const status = req.body?.status;
  if (!['open', 'closed'].includes(status)) return res.status(400).json({ error: 'Invalid chat status.' });
  try {
    const result = await pool.query('UPDATE website_chat_conversations SET status=$1,updated_at=NOW() WHERE id=$2 AND school_id=$3 RETURNING id,status', [status, req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Conversation not found.' });
    res.json(result.rows[0]);
  } catch (err) {
    console.error('[website inbox chat status]', err.message);
    res.status(500).json({ error: 'Could not update chat status.' });
  }
});

module.exports = router;
