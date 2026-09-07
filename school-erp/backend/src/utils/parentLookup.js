const pool = require('../config/database');

/**
 * Resolve the parent record ID for the logged-in user.
 *
 * The primary lookup is by user_id — the fast path when everything is consistent.
 * If that misses (stale user_id, account recreated, manual import), we fall back
 * to matching parents.email against the user's email, then silently heal the
 * user_id so the fast path works next time.
 *
 * Returns the parent.id, or null if no parent record can be found.
 */
async function findParentId(userId, schoolId) {
  const direct = await pool.query(
    'SELECT id FROM parents WHERE user_id=$1 AND school_id=$2',
    [userId, schoolId]
  );
  if (direct.rows[0]) return direct.rows[0].id;

  const userRes = await pool.query('SELECT email FROM users WHERE id=$1', [userId]);
  if (!userRes.rows[0]) return null;

  const emailRes = await pool.query(
    'SELECT id FROM parents WHERE school_id=$1 AND LOWER(email) = LOWER($2)',
    [schoolId, userRes.rows[0].email]
  );
  if (!emailRes.rows[0]) return null;

  const parentId = emailRes.rows[0].id;
  pool.query('UPDATE parents SET user_id=$1 WHERE id=$2 AND (user_id IS NULL OR user_id != $1)',
    [userId, parentId]).catch(() => {});

  return parentId;
}

module.exports = { findParentId };
