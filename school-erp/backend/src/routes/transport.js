const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize, requireStudentAccess } = require('../middleware/auth');

router.use(authenticate);

// ── VEHICLES (admin) ────────────────────────────────
router.get('/vehicles', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT v.*, br.id as route_id, br.name as route_name
      FROM vehicles v
      LEFT JOIN bus_routes br ON br.vehicle_id = v.id
      WHERE v.school_id = $1 ORDER BY v.plate_number
    `, [req.user.school_id]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/vehicles', authorize('admin', 'super_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const {
      plate_number, capacity, driver_name, driver_phone, driver_email, driver_password,
      insurance_expiry, road_tax_expiry, last_service_date, next_service_date,
    } = req.body;
    if (!plate_number) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'plate_number is required' }); }

    let driver_user_id = null;
    if (driver_email && driver_password) {
      const bcrypt = require('bcryptjs');
      const hash = await bcrypt.hash(driver_password, 10);
      const u = await client.query(
        'INSERT INTO users (school_id, email, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING id',
        [req.user.school_id, driver_email, hash, 'driver']
      );
      driver_user_id = u.rows[0].id;
    }

    const result = await client.query(`
      INSERT INTO vehicles (school_id, plate_number, capacity, driver_user_id, driver_name, driver_phone, insurance_expiry, road_tax_expiry, last_service_date, next_service_date)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *
    `, [req.user.school_id, plate_number, parseInt(capacity) || 30, driver_user_id, driver_name, driver_phone,
        insurance_expiry || null, road_tax_expiry || null, last_service_date || null, next_service_date || null]);

    await client.query('COMMIT');
    res.status(201).json(result.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') return res.status(400).json({ error: 'Email already exists' });
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally { client.release(); }
});

router.put('/vehicles/:id', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const {
      plate_number, capacity, driver_name, driver_phone, driver_user_id, is_active,
      insurance_expiry, road_tax_expiry, last_service_date, next_service_date,
    } = req.body;
    const result = await pool.query(`
      UPDATE vehicles SET
        plate_number = COALESCE($1, plate_number),
        capacity = COALESCE($2, capacity),
        driver_name = $3,
        driver_phone = $4,
        driver_user_id = COALESCE($5, driver_user_id),
        is_active = COALESCE($6, is_active),
        insurance_expiry = $9,
        road_tax_expiry = $10,
        last_service_date = $11,
        next_service_date = $12
      WHERE id = $7 AND school_id = $8 RETURNING *
    `, [
      plate_number, capacity ? parseInt(capacity) : null, driver_name, driver_phone,
      driver_user_id || null, is_active, req.params.id, req.user.school_id,
      insurance_expiry || null, road_tax_expiry || null, last_service_date || null, next_service_date || null,
    ])
    if (!result.rows[0]) return res.status(404).json({ error: 'Vehicle not found' });
    res.json(result.rows[0]);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// GET /api/transport/alerts — vehicles with expired or soon-expiring
// insurance/road tax/service, computed live on read (no scheduler needed).
router.get('/alerts', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT id, plate_number, driver_name, insurance_expiry, road_tax_expiry, last_service_date, next_service_date
      FROM vehicles WHERE school_id = $1 AND is_active = true
    `, [req.user.school_id]);

    const WARN_DAYS = 30;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const alerts = [];

    for (const v of result.rows) {
      const checks = [
        { field: 'insurance_expiry', label: 'Insurance' },
        { field: 'road_tax_expiry', label: 'Road Tax' },
        { field: 'next_service_date', label: 'Service' },
      ];
      for (const c of checks) {
        const dateVal = v[c.field];
        if (!dateVal) continue;
        const due = new Date(dateVal);
        const daysLeft = Math.round((due - today) / 86400000);
        if (daysLeft < 0) {
          alerts.push({ vehicle_id: v.id, plate_number: v.plate_number, driver_name: v.driver_name, type: c.label, date: dateVal, days_left: daysLeft, severity: 'expired' });
        } else if (daysLeft <= WARN_DAYS) {
          alerts.push({ vehicle_id: v.id, plate_number: v.plate_number, driver_name: v.driver_name, type: c.label, date: dateVal, days_left: daysLeft, severity: 'due_soon' });
        }
      }
    }

    alerts.sort((a, b) => a.days_left - b.days_left);
    res.json(alerts);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// ── ROUTES + STOPS (admin) ──────────────────────────
router.get('/routes', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const routes = await pool.query(`
      SELECT br.*, v.plate_number, v.driver_name
      FROM bus_routes br LEFT JOIN vehicles v ON v.id = br.vehicle_id
      WHERE br.school_id = $1 ORDER BY br.name
    `, [req.user.school_id]);

    const stops = await pool.query(`
      SELECT rs.* FROM route_stops rs
      JOIN bus_routes br ON br.id = rs.route_id
      WHERE br.school_id = $1 ORDER BY rs.sequence_order
    `, [req.user.school_id]);

    const routesWithStops = routes.rows.map(r => ({
      ...r,
      stops: stops.rows.filter(s => s.route_id === r.id),
    }));
    res.json(routesWithStops);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/routes', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const { name, description, vehicle_id, monthly_fee } = req.body;
    if (!name) return res.status(400).json({ error: 'name is required' });
    const result = await pool.query(`
      INSERT INTO bus_routes (school_id, vehicle_id, name, description, monthly_fee) VALUES ($1,$2,$3,$4,$5) RETURNING *
    `, [req.user.school_id, vehicle_id || null, name, description, parseFloat(monthly_fee) || 0]);
    res.status(201).json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.put('/routes/:id', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const { name, description, vehicle_id, monthly_fee } = req.body;
    const result = await pool.query(`
      UPDATE bus_routes SET
        name = COALESCE($1, name),
        description = $2,
        vehicle_id = $3,
        monthly_fee = COALESCE($4, monthly_fee)
      WHERE id = $5 AND school_id = $6 RETURNING *
    `, [name, description, vehicle_id || null, monthly_fee !== undefined ? parseFloat(monthly_fee) : null, req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Route not found' });
    res.json(result.rows[0]);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

router.post('/routes/:id/stops', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const { name, latitude, longitude, sequence_order, pickup_time } = req.body;
    if (!name) return res.status(400).json({ error: 'name is required' });
    const result = await pool.query(`
      INSERT INTO route_stops (route_id, name, latitude, longitude, sequence_order, pickup_time)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING *
    `, [req.params.id, name, latitude || null, longitude || null, parseInt(sequence_order) || 0, pickup_time || null]);
    res.status(201).json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.delete('/stops/:id', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const result = await pool.query(`
      DELETE FROM route_stops rs USING bus_routes br
      WHERE rs.id = $1 AND rs.route_id = br.id AND br.school_id = $2
    `, [req.params.id, req.user.school_id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Stop not found' });
    res.json({ message: 'Stop removed' });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ── STUDENT ASSIGNMENT (admin) ──────────────────────
router.post('/assign', authorize('admin', 'super_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { student_id, route_id, stop_id } = req.body;
    if (!student_id || !route_id) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'student_id and route_id are required' });
    }

    const assignment = await client.query(`
      INSERT INTO student_transport (student_id, route_id, stop_id)
      VALUES ($1,$2,$3)
      ON CONFLICT (student_id) DO UPDATE SET route_id = $2, stop_id = $3, is_active = true
      RETURNING *
    `, [student_id, route_id, stop_id || null]);

    // Bill the route's transport fee for the current term, once per term.
    const routeRes = await client.query('SELECT monthly_fee FROM bus_routes WHERE id = $1', [route_id]);
    const monthlyFee = parseFloat(routeRes.rows[0]?.monthly_fee) || 0;

    let invoice = null;
    if (monthlyFee > 0) {
      const yearRes = await client.query('SELECT id FROM academic_years WHERE school_id = $1 AND is_current = true', [req.user.school_id]);
      const termRes = await client.query('SELECT id, end_date FROM terms WHERE academic_year_id = $1 AND is_current = true', [yearRes.rows[0]?.id]);
      const term = termRes.rows[0];

      if (term) {
        const existing = await client.query(
          `SELECT id FROM fee_invoices WHERE student_id = $1 AND term_id = $2 AND fee_type = 'Transport Fee'`,
          [student_id, term.id]
        );
        if (!existing.rows[0]) {
          const invoiceRes = await client.query(`
            INSERT INTO fee_invoices (student_id, term_id, fee_type, amount_due, due_date)
            VALUES ($1,$2,'Transport Fee',$3,$4) RETURNING *
          `, [student_id, term.id, monthlyFee, term.end_date]);
          invoice = invoiceRes.rows[0];
        }
      }
    }

    await client.query('COMMIT');
    res.status(201).json({ ...assignment.rows[0], invoice });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

router.delete('/assign/:studentId', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const result = await pool.query(`
      DELETE FROM student_transport st USING students s
      WHERE st.student_id = $1 AND st.student_id = s.id AND s.school_id = $2
    `, [req.params.studentId, req.user.school_id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Assignment not found' });
    res.json({ message: 'Unassigned' });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.get('/assignments', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT st.*, s.first_name, s.last_name, s.student_number, br.name as route_name, rs.name as stop_name
      FROM student_transport st
      JOIN students s ON s.id = st.student_id
      LEFT JOIN bus_routes br ON br.id = st.route_id
      LEFT JOIN route_stops rs ON rs.id = st.stop_id
      WHERE s.school_id = $1 ORDER BY br.name, s.last_name
    `, [req.user.school_id]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ── DRIVER: send + read own vehicle's location ──────
router.get('/my-vehicle', authorize('driver'), async (req, res) => {
  try {
    const vehicleRes = await pool.query('SELECT * FROM vehicles WHERE driver_user_id = $1', [req.user.id]);
    const vehicle = vehicleRes.rows[0];
    if (!vehicle) return res.status(404).json({ error: 'No vehicle assigned to your account' });

    const routeRes = await pool.query('SELECT * FROM bus_routes WHERE vehicle_id = $1', [vehicle.id]);
    const stopsRes = routeRes.rows[0]
      ? await pool.query('SELECT * FROM route_stops WHERE route_id = $1 ORDER BY sequence_order', [routeRes.rows[0].id])
      : { rows: [] };

    res.json({ vehicle, route: routeRes.rows[0] || null, stops: stopsRes.rows });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/location', authorize('driver'), async (req, res) => {
  try {
    const { lat, lng } = req.body;
    if (lat === undefined || lng === undefined) return res.status(400).json({ error: 'lat and lng are required' });

    const vehicleRes = await pool.query('SELECT id FROM vehicles WHERE driver_user_id = $1', [req.user.id]);
    if (!vehicleRes.rows[0]) return res.status(404).json({ error: 'No vehicle assigned to your account' });

    const result = await pool.query(`
      INSERT INTO vehicle_locations (vehicle_id, latitude, longitude) VALUES ($1,$2,$3) RETURNING *
    `, [vehicleRes.rows[0].id, lat, lng]);
    res.status(201).json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ── DRIVER MANIFEST (mark who actually boarded / was dropped off) ──
router.get('/manifest/today', authorize('driver'), async (req, res) => {
  try {
    const vehicleRes = await pool.query('SELECT id FROM vehicles WHERE driver_user_id = $1', [req.user.id]);
    if (!vehicleRes.rows[0]) return res.status(404).json({ error: 'No vehicle assigned to your account' });

    const routeRes = await pool.query('SELECT id FROM bus_routes WHERE vehicle_id = $1', [vehicleRes.rows[0].id]);
    const route = routeRes.rows[0];
    if (!route) return res.json({ route_id: null, roster: [] });

    const today = new Date().toISOString().split('T')[0];
    const roster = await pool.query(`
      SELECT s.id as student_id, s.first_name, s.last_name, s.student_number, rs.name as stop_name,
             tm.boarded_at, tm.dropped_at
      FROM student_transport st
      JOIN students s ON s.id = st.student_id
      LEFT JOIN route_stops rs ON rs.id = st.stop_id
      LEFT JOIN transport_manifest tm ON tm.student_id = st.student_id AND tm.date = $2
      WHERE st.route_id = $1 AND st.is_active = true
      ORDER BY rs.sequence_order, s.last_name
    `, [route.id, today]);

    res.json({ route_id: route.id, roster: roster.rows });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/manifest/:studentId/board', authorize('driver'), async (req, res) => {
  try {
    const vehicleRes = await pool.query('SELECT id FROM vehicles WHERE driver_user_id = $1', [req.user.id]);
    const routeRes = vehicleRes.rows[0]
      ? await pool.query('SELECT id FROM bus_routes WHERE vehicle_id = $1', [vehicleRes.rows[0].id])
      : { rows: [] };
    if (!routeRes.rows[0]) return res.status(404).json({ error: 'No route assigned to your account' });

    const ownsStudent = await pool.query('SELECT 1 FROM student_transport WHERE student_id = $1 AND route_id = $2', [req.params.studentId, routeRes.rows[0].id]);
    if (!ownsStudent.rows[0]) return res.status(403).json({ error: 'This student is not on your route' });

    const result = await pool.query(`
      INSERT INTO transport_manifest (route_id, student_id, boarded_at, marked_by)
      VALUES ($1,$2,NOW(),$3)
      ON CONFLICT (student_id, date) DO UPDATE SET boarded_at = NOW(), marked_by = $3
      RETURNING *
    `, [routeRes.rows[0].id, req.params.studentId, req.user.id]);
    res.json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/manifest/:studentId/drop', authorize('driver'), async (req, res) => {
  try {
    const vehicleRes = await pool.query('SELECT id FROM vehicles WHERE driver_user_id = $1', [req.user.id]);
    const routeRes = vehicleRes.rows[0]
      ? await pool.query('SELECT id FROM bus_routes WHERE vehicle_id = $1', [vehicleRes.rows[0].id])
      : { rows: [] };
    if (!routeRes.rows[0]) return res.status(404).json({ error: 'No route assigned to your account' });

    const ownsStudent = await pool.query('SELECT 1 FROM student_transport WHERE student_id = $1 AND route_id = $2', [req.params.studentId, routeRes.rows[0].id]);
    if (!ownsStudent.rows[0]) return res.status(403).json({ error: 'This student is not on your route' });

    const result = await pool.query(`
      INSERT INTO transport_manifest (route_id, student_id, dropped_at, marked_by)
      VALUES ($1,$2,NOW(),$3)
      ON CONFLICT (student_id, date) DO UPDATE SET dropped_at = NOW(), marked_by = $3
      RETURNING *
    `, [routeRes.rows[0].id, req.params.studentId, req.user.id]);
    res.json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ── DELETE (admin) ─────────────────────────────────────────────────────────
router.delete('/vehicles/:id', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    await pool.query('UPDATE bus_routes SET vehicle_id = NULL WHERE vehicle_id = $1 AND school_id = $2', [req.params.id, req.user.school_id]);
    const result = await pool.query('DELETE FROM vehicles WHERE id = $1 AND school_id = $2', [req.params.id, req.user.school_id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Vehicle not found' });
    res.json({ message: 'Vehicle deleted' });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

router.delete('/routes/:id', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const cnt = await pool.query('SELECT COUNT(*) FROM student_transport WHERE route_id = $1 AND is_active = true', [req.params.id]);
    if (parseInt(cnt.rows[0].count) > 0) {
      return res.status(400).json({ error: `Cannot delete — ${cnt.rows[0].count} students assigned. Unassign them first.` });
    }
    await pool.query('DELETE FROM route_stops WHERE route_id = $1', [req.params.id]);
    const result = await pool.query('DELETE FROM bus_routes WHERE id = $1 AND school_id = $2', [req.params.id, req.user.school_id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Route not found' });
    res.json({ message: 'Route deleted' });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// GET /transport/manifest/admin — today's boarding status across all routes (admin view)
router.get('/manifest/admin', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0];
    const result = await pool.query(`
      SELECT br.id as route_id, br.name as route_name,
             v.plate_number, v.driver_name,
             s.id as student_id, s.first_name, s.last_name, s.student_number,
             rs.name as stop_name,
             tm.boarded_at, tm.dropped_at
      FROM student_transport st
      JOIN students s ON s.id = st.student_id
      JOIN bus_routes br ON br.id = st.route_id
      LEFT JOIN vehicles v ON v.id = br.vehicle_id
      LEFT JOIN route_stops rs ON rs.id = st.stop_id
      LEFT JOIN transport_manifest tm ON tm.student_id = st.student_id AND tm.date = $2
      WHERE st.is_active = true AND br.school_id = $1
      ORDER BY br.name, rs.sequence_order, s.last_name
    `, [req.user.school_id, today]);

    const routeMap = {};
    for (const row of result.rows) {
      if (!routeMap[row.route_id]) {
        routeMap[row.route_id] = {
          route_id: row.route_id, route_name: row.route_name,
          plate_number: row.plate_number, driver_name: row.driver_name,
          students: [],
        };
      }
      routeMap[row.route_id].students.push({
        student_id: row.student_id, first_name: row.first_name,
        last_name: row.last_name, student_number: row.student_number,
        stop_name: row.stop_name, boarded_at: row.boarded_at, dropped_at: row.dropped_at,
      });
    }
    res.json(Object.values(routeMap));
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// ── LIVE LOCATION (admin, or the parent/student on that vehicle's route) ──
router.get('/vehicles/:id/location', async (req, res) => {
  try {
    const vehicleRes = await pool.query('SELECT * FROM vehicles WHERE id = $1 AND school_id = $2', [req.params.id, req.user.school_id]);
    const vehicle = vehicleRes.rows[0];
    if (!vehicle) return res.status(404).json({ error: 'Vehicle not found' });

    if (!['admin', 'super_admin'].includes(req.user.role)) {
      const routeRes = await pool.query('SELECT id FROM bus_routes WHERE vehicle_id = $1', [vehicle.id]);
      const routeId = routeRes.rows[0]?.id;
      let allowed = false;

      if (routeId) {
        if (req.user.role === 'student') {
          const r = await pool.query(`
            SELECT 1 FROM student_transport st JOIN students s ON s.id = st.student_id
            WHERE s.user_id = $1 AND st.route_id = $2
          `, [req.user.id, routeId]);
          allowed = !!r.rows[0];
        } else if (req.user.role === 'parent') {
          const r = await pool.query(`
            SELECT 1 FROM student_transport st
            JOIN parent_student_links psl ON psl.student_id = st.student_id
            JOIN parents p ON p.id = psl.parent_id
            WHERE p.user_id = $1 AND st.route_id = $2
          `, [req.user.id, routeId]);
          allowed = !!r.rows[0];
        }
      }
      if (!allowed) return res.status(403).json({ error: 'Not permitted' });
    }

    const locationRes = await pool.query(
      'SELECT * FROM vehicle_locations WHERE vehicle_id = $1 ORDER BY recorded_at DESC LIMIT 1',
      [vehicle.id]
    );
    res.json({ vehicle, location: locationRes.rows[0] || null });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/transport/my-transport/:studentId — parent/student view of their bus assignment + live location
router.get('/my-transport/:studentId', requireStudentAccess('studentId'), async (req, res) => {
  try {
    const assignRes = await pool.query(`
      SELECT st.*, br.name as route_name, br.vehicle_id, rs.name as stop_name, rs.pickup_time,
             v.plate_number, v.driver_name, v.driver_phone
      FROM student_transport st
      LEFT JOIN bus_routes br ON br.id = st.route_id
      LEFT JOIN route_stops rs ON rs.id = st.stop_id
      LEFT JOIN vehicles v ON v.id = br.vehicle_id
      WHERE st.student_id = $1
    `, [req.params.studentId]);
    const assignment = assignRes.rows[0];
    if (!assignment) return res.json({ assignment: null, location: null });

    const locationRes = assignment.vehicle_id
      ? await pool.query('SELECT * FROM vehicle_locations WHERE vehicle_id = $1 ORDER BY recorded_at DESC LIMIT 1', [assignment.vehicle_id])
      : { rows: [] };

    const today = new Date().toISOString().split('T')[0];
    const manifestRes = await pool.query(
      'SELECT boarded_at, dropped_at FROM transport_manifest WHERE student_id = $1 AND date = $2',
      [req.params.studentId, today]
    );

    res.json({ assignment, location: locationRes.rows[0] || null, manifest: manifestRes.rows[0] || null });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

module.exports = router;
