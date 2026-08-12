// Seeds transport data and co-curricular notices/events on top of an
// already-existing Pebbles demo dataset. Safe to run repeatedly —
// all inserts are check-before-insert idempotent.
require('dotenv').config();
const pool = require('../src/config/database');

const SCHOOL_ID = '11111111-1111-1111-1111-111111111111';
const PRINCIPAL_USER_ID = '22222222-2222-2222-2222-222222222222';

async function main() {
  await seedTransport();
  await seedNoticesAndEvents();
  await pool.end();
  console.log('\n[extras] Done.');
}

async function seedTransport() {
  const existing = await pool.query('SELECT COUNT(*) FROM vehicles WHERE school_id=$1', [SCHOOL_ID]);
  if (parseInt(existing.rows[0].count) >= 2) {
    console.log('[extras] Transport already seeded — skipping');
    return;
  }

  const driverRes = await pool.query("SELECT id FROM users WHERE email='peter.driver@pebblescollege.edu.zm'");
  const driverUserId = driverRes.rows[0]?.id || null;

  async function findOrCreateVehicle(plate, fields) {
    const ex = await pool.query('SELECT id FROM vehicles WHERE plate_number=$1 AND school_id=$2', [plate, SCHOOL_ID]);
    if (ex.rows[0]) return ex.rows[0].id;
    const r = await pool.query(`
      INSERT INTO vehicles (school_id, plate_number, capacity, driver_user_id, driver_name, driver_phone,
        insurance_expiry, road_tax_expiry, last_service_date, next_service_date)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id
    `, [SCHOOL_ID, plate, fields.capacity, fields.driverUserId || null, fields.driverName, fields.driverPhone,
        fields.insuranceExpiry, fields.roadTaxExpiry, fields.lastService, fields.nextService]);
    return r.rows[0].id;
  }

  const bus1Id = await findOrCreateVehicle('ABB 1234 ZM', {
    capacity: 35, driverUserId: driverUserId, driverName: 'Peter Mwale', driverPhone: '+260977123456',
    insuranceExpiry: '2027-03-15', roadTaxExpiry: '2027-01-31', lastService: '2026-07-10', nextService: '2026-10-10',
  });
  const bus2Id = await findOrCreateVehicle('AAZ 8765 ZM', {
    capacity: 35, driverUserId: null, driverName: 'John Banda', driverPhone: '+260966345678',
    insuranceExpiry: '2027-06-30', roadTaxExpiry: '2027-03-28', lastService: '2026-06-15', nextService: '2026-09-15',
  });
  console.log('[extras] Vehicles created: ABB 1234 ZM, AAZ 8765 ZM');

  async function findOrCreateRoute(name, vehicleId, fee) {
    const ex = await pool.query('SELECT id FROM bus_routes WHERE name=$1 AND school_id=$2', [name, SCHOOL_ID]);
    if (ex.rows[0]) return ex.rows[0].id;
    const r = await pool.query(
      'INSERT INTO bus_routes (school_id, vehicle_id, name, monthly_fee) VALUES ($1,$2,$3,$4) RETURNING id',
      [SCHOOL_ID, vehicleId, name, fee]
    );
    return r.rows[0].id;
  }
  const routeAId = await findOrCreateRoute('Route A — Kabulonga', bus1Id, 350);
  const routeBId = await findOrCreateRoute('Route B — Chilenje & Makeni', bus2Id, 300);
  const routeCId = await findOrCreateRoute('Route C — Woodlands', null, 320);
  console.log('[extras] Routes created: A, B, C');

  const stopsA = [
    { name: 'Kabulonga Shopping Complex', seq: 1, time: '06:40', lat: '-15.3908', lng: '28.3534' },
    { name: 'Ibex Hill Roundabout',        seq: 2, time: '06:50', lat: '-15.3721', lng: '28.3610' },
    { name: 'Chelstone Market',            seq: 3, time: '07:00', lat: '-15.3650', lng: '28.3480' },
    { name: 'Kamwala South',               seq: 4, time: '07:10', lat: '-15.4150', lng: '28.3200' },
  ];
  const stopsB = [
    { name: 'Chilenje South Market', seq: 1, time: '06:45', lat: '-15.4200', lng: '28.3000' },
    { name: 'Garden Compound',       seq: 2, time: '06:55', lat: '-15.4050', lng: '28.3100' },
    { name: 'Makeni Mall',           seq: 3, time: '07:05', lat: '-15.4380', lng: '28.2950' },
  ];
  const stopsC = [
    { name: 'Woodlands Extension',   seq: 1, time: '06:35', lat: '-15.3800', lng: '28.2900' },
    { name: 'Woodlands Corner',      seq: 2, time: '06:45', lat: '-15.3750', lng: '28.2980' },
    { name: 'Roma Township',         seq: 3, time: '06:55', lat: '-15.3690', lng: '28.3050' },
    { name: 'Long Acres Roundabout', seq: 4, time: '07:05', lat: '-15.3620', lng: '28.3120' },
  ];

  const stopIdMap = {};
  for (const [routeId, stops] of [[routeAId, stopsA], [routeBId, stopsB], [routeCId, stopsC]]) {
    const existingStops = await pool.query('SELECT COUNT(*) FROM route_stops WHERE route_id=$1', [routeId]);
    if (parseInt(existingStops.rows[0].count) > 0) { stopIdMap[routeId] = []; continue; }
    stopIdMap[routeId] = [];
    for (const s of stops) {
      const r = await pool.query(
        'INSERT INTO route_stops (route_id, name, latitude, longitude, sequence_order, pickup_time) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
        [routeId, s.name, s.lat, s.lng, s.seq, s.time]
      );
      stopIdMap[routeId].push(r.rows[0].id);
    }
  }
  console.log('[extras] Route stops added');

  // Assign demo student to Route A so parent/student transport views are non-empty
  const demoStudentRes = await pool.query(
    `SELECT s.id FROM students s JOIN users u ON u.id=s.user_id WHERE u.email='chipo@pebblescollege.edu.zm' AND s.school_id=$1 LIMIT 1`,
    [SCHOOL_ID]
  );
  const demoStudentId = demoStudentRes.rows[0]?.id;
  if (demoStudentId) {
    const stopId = stopIdMap[routeAId]?.[1] || null;
    await pool.query(
      'INSERT INTO student_transport (student_id, route_id, stop_id, is_active) VALUES ($1,$2,$3,true) ON CONFLICT (student_id) DO NOTHING',
      [demoStudentId, routeAId, stopId]
    );
    console.log('[extras] Demo student assigned to Route A — Kabulonga');
  }

  // Assign a further spread of active students across all three routes
  const activeRes = await pool.query(
    `SELECT id FROM students WHERE school_id=$1 AND is_active=true AND id NOT IN (SELECT student_id FROM student_transport) ORDER BY student_number LIMIT 27`,
    [SCHOOL_ID]
  );
  const activeStudents = activeRes.rows;
  const routePool = [
    { id: routeAId, stops: stopIdMap[routeAId] || [], quota: 10 },
    { id: routeBId, stops: stopIdMap[routeBId] || [], quota: 9 },
    { id: routeCId, stops: stopIdMap[routeCId] || [], quota: 8 },
  ];
  let idx = 0;
  for (const route of routePool) {
    for (let q = 0; q < route.quota && idx < activeStudents.length; q++, idx++) {
      const stopId = route.stops.length ? route.stops[q % route.stops.length] : null;
      await pool.query(
        'INSERT INTO student_transport (student_id, route_id, stop_id, is_active) VALUES ($1,$2,$3,true) ON CONFLICT (student_id) DO NOTHING',
        [activeStudents[idx].id, route.id, stopId]
      );
    }
  }
  console.log(`[extras] Transport assignments: demo student + ${Math.min(idx, 27)} more students across 3 routes`);
}

async function seedNoticesAndEvents() {
  const NOTICES = [
    {
      title: 'Annual Sports Day — 20 August 2026',
      body: 'Pebbles College Annual Athletics Day will be held on Wednesday 20 August 2026 at the school grounds. All students will compete in track, field, and relay events. Parents are warmly invited to cheer on their children. Please ensure students arrive by 07:00 in their house colours.',
      priority: 'high', audience: 'all',
    },
    {
      title: 'Swimming Gala — 25 August 2026',
      body: 'The Pebbles College Swimming Gala takes place on 25 August at Lusaka Sports Club pool. Year 3–7 students will compete. Consent forms and bus fees must be submitted by Friday 22 August.',
      priority: 'normal', audience: 'parents',
    },
    {
      title: 'Creative Arts Exhibition — 27–29 August 2026',
      body: 'Our students\' artwork, music performances, and drama pieces will be showcased in the Creative Arts Exhibition from 27 to 29 August. The exhibition is open to parents and visitors each afternoon from 14:00–17:00. Refreshments will be provided.',
      priority: 'normal', audience: 'all',
    },
    {
      title: 'Agriculture Day — Pebbles School Farm',
      body: 'All Year 4–7 students will visit the Pebbles school farm on 5 September for Agriculture Day. Students will participate in planting, harvesting, and soil science activities as part of our practical Agriculture Science curriculum.',
      priority: 'normal', audience: 'students',
    },
    {
      title: 'Computer Lab — New Equipment Installed',
      body: 'The Pebbles College ICT Lab has been upgraded with 20 new computers and faster internet access. Students in Computer Studies classes will begin using the new lab from Monday 18 August. Thank you to the Parent Board for their generous contribution.',
      priority: 'normal', audience: 'all',
    },
    {
      title: 'Parent–Teacher Conference — 12 September 2026',
      body: 'Term 2 Parent–Teacher Conferences will be held on Saturday 12 September from 08:00–13:00. Booking slips will be distributed through class teachers. Parents are encouraged to review their child\'s mid-term report before attending.',
      priority: 'high', audience: 'parents',
    },
    {
      title: 'School Choir — Music Competition Preparation',
      body: 'The Pebbles College Choir is preparing for the Zambia Schools Music Festival in October. Choir rehearsals are every Tuesday and Thursday at 13:00 in the Music Room. Students selected for the choir should confirm their participation by Friday.',
      priority: 'normal', audience: 'students',
    },
    {
      title: 'Educational Tour — Livingstone (15–18 September 2026)',
      body: 'Year 5, 6 and 7 students are invited on the annual school tour to Livingstone from 15 to 18 September. The tour includes Victoria Falls, Livingstone Museum, and Mosi-oa-Tunya National Park. Permission slips and deposits are due by 5 September.',
      priority: 'normal', audience: 'parents',
    },
  ];

  let noticeCount = 0;
  for (const n of NOTICES) {
    const existing = await pool.query('SELECT 1 FROM notices WHERE school_id=$1 AND title=$2', [SCHOOL_ID, n.title]);
    if (existing.rows[0]) continue;
    await pool.query(
      'INSERT INTO notices (school_id, title, body, priority, audience, posted_by) VALUES ($1,$2,$3,$4,$5,$6)',
      [SCHOOL_ID, n.title, n.body, n.priority, n.audience, PRINCIPAL_USER_ID]
    );
    noticeCount++;
  }

  const EVENTS = [
    { title: 'Annual Sports Day',             desc: 'Athletics Day — all houses compete in track, field, and relay events', date: '2026-08-20', end: null,         type: 'sports',  audience: 'all' },
    { title: 'Computer Club Showcase',         desc: 'Students demonstrate ICT projects in the newly upgraded computer lab',   date: '2026-08-22', end: null,         type: 'event',   audience: 'all' },
    { title: 'Swimming Gala',                  desc: 'Year 3–7 swim competition at Lusaka Sports Club',                       date: '2026-08-25', end: null,         type: 'sports',  audience: 'all' },
    { title: 'Creative Arts Exhibition',       desc: 'Art, music, and drama showcase — open to parents 14:00–17:00',          date: '2026-08-27', end: '2026-08-29', type: 'event',   audience: 'all' },
    { title: 'School Choir Rehearsal',         desc: 'Music Festival preparation — rehearsals every Tuesday & Thursday',     date: '2026-09-01', end: '2026-09-30', type: 'event',   audience: 'students' },
    { title: 'Agriculture Day — School Farm',  desc: 'Practical farming activities for Year 4–7',                             date: '2026-09-05', end: null,         type: 'event',   audience: 'students' },
    { title: 'Parent–Teacher Conference',      desc: 'Term 2 mid-term report review sessions',                                date: '2026-09-12', end: null,         type: 'meeting', audience: 'all' },
    { title: 'Educational Tour — Livingstone', desc: 'Year 5–7 tour: Victoria Falls, Livingstone Museum, Mosi-oa-Tunya',    date: '2026-09-15', end: '2026-09-18', type: 'event',   audience: 'all' },
    { title: 'Zambia Schools Music Festival',  desc: 'Pebbles College Choir representing at national level',                 date: '2026-10-10', end: null,         type: 'event',   audience: 'all' },
    { title: 'End of Term 2 Examinations',     desc: 'Year 1–7 final term examinations begin',                               date: '2026-10-26', end: '2026-11-07', type: 'exam',    audience: 'all' },
    { title: 'End of Term 2 — School Closes',  desc: 'Last day of Term 2. Students collect report cards.',                   date: '2026-11-28', end: null,         type: 'holiday', audience: 'all' },
  ];

  let eventCount = 0;
  for (const e of EVENTS) {
    const existing = await pool.query('SELECT 1 FROM calendar_events WHERE school_id=$1 AND title=$2', [SCHOOL_ID, e.title]);
    if (existing.rows[0]) continue;
    await pool.query(
      'INSERT INTO calendar_events (school_id, title, description, event_date, end_date, type, audience, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [SCHOOL_ID, e.title, e.desc, e.date, e.end, e.type, e.audience, PRINCIPAL_USER_ID]
    );
    eventCount++;
  }

  console.log(`[extras] Notices: ${noticeCount} added, Calendar events: ${eventCount} added`);
}

main().catch(err => { console.error('[extras] Failed:', err); process.exit(1); });
