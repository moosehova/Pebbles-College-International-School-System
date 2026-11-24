const pool = require('../config/database');
const { runtimeMigrationsEnabled } = require('../config/runtimeFlags');

function easterDate(y) {
  const a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25);
  const g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4;
  const l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451);
  const mo=Math.floor((h+l-7*m+114)/31),dy=((h+l-7*m+114)%31)+1;
  return new Date(y, mo-1, dy);
}

function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function firstMonday(y, mo) { const d = new Date(y, mo-1, 1); d.setDate(1 + ((1 - d.getDay() + 7) % 7)); return d; }
function fmt(d) { return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }

function holidaysForYear(year) {
  const easter = easterDate(year);
  const heroesDay = firstMonday(year, 7);
  const farmersDay = firstMonday(year, 8);
  return [
    { title: "New Year's Day",         event_date: `${year}-01-01` },
    { title: 'Youth Day',              event_date: `${year}-03-12` },
    { title: 'Good Friday',            event_date: fmt(addDays(easter, -2)) },
    { title: 'Holy Saturday',          event_date: fmt(addDays(easter, -1)) },
    { title: 'Easter Monday',          event_date: fmt(addDays(easter,  1)) },
    { title: "Workers' Day",           event_date: `${year}-05-01` },
    { title: 'African Freedom Day',    event_date: `${year}-05-25` },
    { title: "Heroes' Day",            event_date: fmt(heroesDay) },
    { title: 'Unity Day',              event_date: fmt(addDays(heroesDay, 1)) },
    { title: "Farmers' Day",           event_date: fmt(farmersDay) },
    { title: 'National Day of Prayer', event_date: `${year}-10-18` },
    { title: 'Independence Day',       event_date: `${year}-10-24` },
    { title: 'Christmas Day',          event_date: `${year}-12-25` },
    { title: 'Boxing Day',             event_date: `${year}-12-26` },
  ];
}

async function seedHolidays() {
  // Startup write: never runs when runtime startup writes are disabled.
  if (!runtimeMigrationsEnabled()) {
    console.log('[seedHolidays] RUNTIME_MIGRATIONS=off — skipping startup seeding.');
    return;
  }
  try {
    const schools = await pool.query('SELECT id FROM schools');
    if (!schools.rows.length) return;

    const currentYear = new Date().getFullYear();
    const years = [currentYear, currentYear + 1];

    let total = 0;
    for (const { id: schoolId } of schools.rows) {
      for (const year of years) {
        for (const h of holidaysForYear(year)) {
          const exists = await pool.query(
            `SELECT id FROM calendar_events WHERE school_id=$1 AND event_date=$2 AND title=$3`,
            [schoolId, h.event_date, h.title]
          );
          if (exists.rows.length) continue;
          await pool.query(
            `INSERT INTO calendar_events (school_id, title, event_date, type, audience)
             VALUES ($1, $2, $3, 'holiday', 'all')`,
            [schoolId, h.title, h.event_date]
          );
          total++;
        }
      }
    }

    if (total > 0) console.log(`[seedHolidays] Inserted ${total} Zambian public holidays`);
  } catch (err) {
    console.error('[seedHolidays] Error:', err.message);
  }
}

module.exports = seedHolidays;
