const pool = require('../config/database');

// Fire-and-forget audit trail write. Never throws — a logging failure must
// never break the business operation it's recording. Call after the real
// mutation has committed.
async function logAudit(req, { action, entityType, entityId, entityLabel, before, after }) {
  try {
    await pool.query(`
      INSERT INTO audit_logs (school_id, user_id, user_email, action, entity_type, entity_id, entity_label, before_data, after_data, ip_address)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
    `, [
      req.user?.school_id || null,
      req.user?.id || null,
      req.user?.email || null,
      action,
      entityType,
      entityId || null,
      entityLabel || null,
      before ? JSON.stringify(before) : null,
      after ? JSON.stringify(after) : null,
      req.ip || null,
    ]);
  } catch (err) {
    console.error('Audit log write failed:', err.message);
  }
}

module.exports = { logAudit };
