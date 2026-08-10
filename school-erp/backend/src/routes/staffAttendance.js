const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
const { distanceMeters } = require('../utils/geo');

router.use(authenticate);

const CHECK_IN_CUTOFF = '08:00:00'; // after this time, a check-in is 'late'

async function resolveStaffId(userId) {
  const res = await pool.query('SELECT id FROM staff WHERE user_id = $1', [userId]);
  return res.rows[0]?.id || null;
}

// GET /api/staff-attendance/school-location — geofence config (staff need it to know the target)
router.get('/school-location', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT latitude, longitude, geofence_radius_m FROM schools WHERE id = $1',
      [req.user.school_id]
    );
    res.json(result.rows[0] || {});
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// PUT /api/staff-attendance/school-location — admin sets campus coordinates + radius
router.put('/school-location', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const { latitude, longitude, geofence_radius_m } = req.body;
    if (latitude === undefined || longitude === undefined) {
      return res.status(400).json({ error: 'latitude and longitude are required' });
    }
    const result = await pool.query(`
      UPDATE schools SET latitude = $1, longitude = $2, geofence_radius_m = $3
      WHERE id = $4 RETURNING latitude, longitude, geofence_radius_m
    `, [latitude, longitude, parseInt(geofence_radius_m) || 250, req.user.school_id]);
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/staff-attendance/check-in
router.post('/check-in', authorize('teacher', 'admin', 'super_admin'), async (req, res) => {
  try {
    const { lat, lng } = req.body;
    if (lat === undefined || lng === undefined) return res.status(400).json({ error: 'Location (lat, lng) is required' });

    const staff_id = await resolveStaffId(req.user.id);
    if (!staff_id) return res.status(404).json({ error: 'No staff record linked to your account' });

    const schoolRes = await pool.query('SELECT latitude, longitude, geofence_radius_m FROM schools WHERE id = $1', [req.user.school_id]);
    const school = schoolRes.rows[0];
    if (!school?.latitude || !school?.longitude) {
      return res.status(400).json({ error: 'School location has not been configured yet — ask an admin to set it' });
    }

    const distance = distanceMeters(lat, lng, parseFloat(school.latitude), parseFloat(school.longitude));
    const within = distance <= school.geofence_radius_m;
    if (!within) {
      return res.status(403).json({ error: `You're ${distance}m from campus — check-in requires being within ${school.geofence_radius_m}m`, distance_m: distance });
    }

    const today = new Date().toISOString().split('T')[0];
    const now = new Date();
    const status = now.toTimeString().slice(0, 8) > CHECK_IN_CUTOFF ? 'late' : 'present';

    const existing = await pool.query('SELECT id FROM staff_attendance WHERE staff_id = $1 AND date = $2', [staff_id, today]);
    if (existing.rows[0]) return res.status(400).json({ error: 'Already checked in today' });

    const result = await pool.query(`
      INSERT INTO staff_attendance (staff_id, school_id, date, check_in_at, check_in_lat, check_in_lng, check_in_distance_m, check_in_within_geofence, status)
      VALUES ($1,$2,$3,NOW(),$4,$5,$6,$7,$8) RETURNING *
    `, [staff_id, req.user.school_id, today, lat, lng, distance, within, status]);

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/staff-attendance/check-out
router.post('/check-out', authorize('teacher', 'admin', 'super_admin'), async (req, res) => {
  try {
    const { lat, lng } = req.body;
    if (lat === undefined || lng === undefined) return res.status(400).json({ error: 'Location (lat, lng) is required' });

    const staff_id = await resolveStaffId(req.user.id);
    if (!staff_id) return res.status(404).json({ error: 'No staff record linked to your account' });

    const schoolRes = await pool.query('SELECT latitude, longitude, geofence_radius_m FROM schools WHERE id = $1', [req.user.school_id]);
    const school = schoolRes.rows[0];
    const distance = school?.latitude ? distanceMeters(lat, lng, parseFloat(school.latitude), parseFloat(school.longitude)) : null;
    const within = distance !== null ? distance <= school.geofence_radius_m : null;

    const today = new Date().toISOString().split('T')[0];
    const existing = await pool.query('SELECT id FROM staff_attendance WHERE staff_id = $1 AND date = $2', [staff_id, today]);
    if (!existing.rows[0]) return res.status(400).json({ error: 'You have not checked in today' });

    const result = await pool.query(`
      UPDATE staff_attendance SET check_out_at = NOW(), check_out_lat = $1, check_out_lng = $2, check_out_distance_m = $3, check_out_within_geofence = $4
      WHERE id = $5 RETURNING *
    `, [lat, lng, distance, within, existing.rows[0].id]);

    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/staff-attendance/me — my own history
router.get('/me', authorize('teacher', 'admin', 'super_admin'), async (req, res) => {
  try {
    const staff_id = await resolveStaffId(req.user.id);
    if (!staff_id) return res.status(404).json({ error: 'No staff record linked to your account' });

    const today = new Date().toISOString().split('T')[0];
    const [todayRes, historyRes] = await Promise.all([
      pool.query('SELECT * FROM staff_attendance WHERE staff_id = $1 AND date = $2', [staff_id, today]),
      pool.query('SELECT * FROM staff_attendance WHERE staff_id = $1 ORDER BY date DESC LIMIT 30', [staff_id]),
    ]);
    res.json({ today: todayRes.rows[0] || null, history: historyRes.rows });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/staff-attendance?date= — admin daily report across all staff
router.get('/', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const date = req.query.date || new Date().toISOString().split('T')[0];
    const result = await pool.query(`
      SELECT sa.*, s.first_name, s.last_name, s.staff_number, s.position
      FROM staff_attendance sa
      JOIN staff s ON s.id = sa.staff_id
      WHERE s.school_id = $1 AND sa.date = $2
      ORDER BY sa.check_in_at
    `, [req.user.school_id, date]);
    res.json({ date, records: result.rows });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
