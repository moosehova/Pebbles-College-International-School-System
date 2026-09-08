const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
router.use(authenticate);

const AUDIENCE_FOR_ROLE = {
  student: ['all', 'students'],
  parent: ['all', 'parents'],
  teacher: ['all', 'staff'],
  driver: ['all', 'staff'],
  admin_officer: ['all', 'staff'],
  librarian: ['all', 'staff'],
};

// GET /api/calendar/events?month=YYYY-MM (defaults to current month) or ?from=&to=
router.get('/events', async (req, res) => {
  try {
    const { month, from, to } = req.query;
    let start, end;
    if (from && to) {
      start = from; end = to;
    } else {
      const [y, m] = (month || new Date().toISOString().slice(0, 7)).split('-').map(Number);
      start = new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 10);
      end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    }

    let query = `
      SELECT e.*, u.email as created_by_email, c.name as class_name
      FROM calendar_events e
      LEFT JOIN users u ON u.id = e.created_by
      LEFT JOIN classes c ON c.id = e.class_id
      WHERE e.school_id = $1
        AND e.event_date <= $3 AND COALESCE(e.end_date, e.event_date) >= $2
    `;
    const params = [req.user.school_id, start, end];

    const allowedAudiences = AUDIENCE_FOR_ROLE[req.user.role];
    if (allowedAudiences) {
      params.push(allowedAudiences);
      query += ` AND e.audience = ANY($${params.length})`;
    }
    query += ' ORDER BY e.event_date';

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/calendar/upcoming — next N events from today, for dashboard widgets
router.get('/upcoming', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 5, 20);
    let query = `
      SELECT e.*, c.name as class_name FROM calendar_events e
      LEFT JOIN classes c ON c.id = e.class_id
      WHERE e.school_id = $1 AND COALESCE(e.end_date, e.event_date) >= CURRENT_DATE
    `;
    const params = [req.user.school_id];

    const allowedAudiences = AUDIENCE_FOR_ROLE[req.user.role];
    if (allowedAudiences) {
      params.push(allowedAudiences);
      query += ` AND e.audience = ANY($${params.length})`;
    }
    params.push(limit);
    query += ` ORDER BY e.event_date LIMIT $${params.length}`;

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/events', authorize('admin', 'super_admin', 'teacher'), async (req, res) => {
  try {
    const { title, description, event_date, end_date, type, audience, class_id } = req.body;
    if (!title || !event_date) return res.status(400).json({ error: 'title and event_date are required' });

    // Teachers can only post class-scoped events to their own form class.
    let scopedClassId = class_id || null;
    if (req.user.role === 'teacher') {
      if (scopedClassId) {
        const ownRes = await pool.query('SELECT c.id FROM classes c JOIN staff s ON s.id=c.form_teacher_id WHERE c.id=$1 AND s.user_id=$2', [scopedClassId, req.user.id]);
        if (!ownRes.rows[0]) return res.status(403).json({ error: 'You can only post events for your own class' });
      }
    }

    const result = await pool.query(`
      INSERT INTO calendar_events (school_id, title, description, event_date, end_date, type, audience, class_id, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *
    `, [req.user.school_id, title, description || null, event_date, end_date || null, type || 'other', audience || 'all', scopedClassId, req.user.id]);
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/calendar/seed-holidays?year=YYYY  (admin only)
// Inserts Zambian public holidays for the given year. Skips dates already in DB.
router.post('/seed-holidays', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const year = parseInt(req.query.year || req.body.year || new Date().getFullYear());
    if (isNaN(year) || year < 2020 || year > 2035) return res.status(400).json({ error: 'Invalid year' });

    function easterDate(y) {
      const a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25);
      const g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4;
      const l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451);
      const mo=Math.floor((h+l-7*m+114)/31),dy=((h+l-7*m+114)%31)+1;
      return new Date(y,mo-1,dy);
    }
    function addDays(d,n){const x=new Date(d);x.setDate(x.getDate()+n);return x;}
    function firstMonday(y,mo){const d=new Date(y,mo-1,1);d.setDate(1+((1-d.getDay()+7)%7));return d;}
    function fmt(d){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}

    const easter = easterDate(year);
    const heroesDay = firstMonday(year, 7);
    const farmersDay = firstMonday(year, 8);

    const holidays = [
      { title: "New Year's Day",        event_date: `${year}-01-01` },
      { title: 'Youth Day',             event_date: `${year}-03-12` },
      { title: 'Good Friday',           event_date: fmt(addDays(easter,-2)) },
      { title: 'Holy Saturday',         event_date: fmt(addDays(easter,-1)) },
      { title: 'Easter Monday',         event_date: fmt(addDays(easter, 1)) },
      { title: "Workers' Day",          event_date: `${year}-05-01` },
      { title: 'African Freedom Day',   event_date: `${year}-05-25` },
      { title: "Heroes' Day",           event_date: fmt(heroesDay) },
      { title: 'Unity Day',             event_date: fmt(addDays(heroesDay,1)) },
      { title: "Farmers' Day",          event_date: fmt(farmersDay) },
      { title: 'National Day of Prayer',event_date: `${year}-10-18` },
      { title: 'Independence Day',      event_date: `${year}-10-24` },
      { title: 'Christmas Day',         event_date: `${year}-12-25` },
      { title: 'Boxing Day',            event_date: `${year}-12-26` },
    ];

    let inserted = 0, skipped = 0;
    for (const h of holidays) {
      const exists = await pool.query(
        `SELECT id FROM calendar_events WHERE school_id=$1 AND event_date=$2 AND title=$3`,
        [req.user.school_id, h.event_date, h.title]
      );
      if (exists.rows.length) { skipped++; continue; }
      await pool.query(
        `INSERT INTO calendar_events (school_id, title, event_date, type, audience, created_by)
         VALUES ($1,$2,$3,'holiday','all',$4)`,
        [req.user.school_id, h.title, h.event_date, req.user.id]
      );
      inserted++;
    }
    res.json({ year, inserted, skipped, message: `${inserted} holidays added, ${skipped} already existed` });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

router.delete('/events/:id', authorize('admin', 'super_admin', 'teacher'), async (req, res) => {
  try {
    let query = 'DELETE FROM calendar_events WHERE id=$1 AND school_id=$2';
    const params = [req.params.id, req.user.school_id];
    if (req.user.role === 'teacher') {
      query += ' AND created_by = (SELECT id FROM users WHERE id=$3)';
      params.push(req.user.id);
    }
    await pool.query(query, params);
    res.json({ message: 'Event removed' });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

module.exports = router;
