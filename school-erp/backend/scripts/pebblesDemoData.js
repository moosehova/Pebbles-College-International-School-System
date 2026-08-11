// Curated name pools and small deterministic helpers shared by the seed and
// reset scripts. Real-feeling Zambian names, entirely fictional people.
// Deterministic PRNG (mulberry32) so re-running against a fresh DB produces
// the exact same dataset — makes the seed reproducible, not just idempotent.

function mulberry32(seed) {
  let a = seed;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MALE_FIRST_NAMES = [
  'Mwansa','Chanda','Bwalya','Mulenga','Chibwe','Kabwe','Lubinda','Mumba','Kalaba','Chisenga',
  'Musonda','Chilufya','Chiluba','Kaunda','Sikazwe','Njovu','Zulu','Phiri','Banda','Tembo',
  'Simfukwe','Mwape','Chola','Mutale','Kangwa','Sinkala','Chirwa','Nkhoma','Lungu','Mubita',
  'Situmbeko','Kalenga','Mwiya','Chomba','Kunda','Mwansa','Kaonga','Sichinga','Sompa','Kaira',
  'Yotamu','Chansa','Fisto','Emmanuel','Given','Blessings','Isaac','Joseph','Moses','Daniel',
  'Alexander','Francis','Patrick','Innocent','Frighton','Kondwani','Chishimba','Obed','Bright','Aaron',
];
const FEMALE_FIRST_NAMES = [
  'Chipo','Mapalo','Natasha','Bupe','Mwaka','Mutinta','Namuchana','Chansa','Tasila','Nchimunya',
  'Chileshe','Twaambo','Choolwe','Chishala','Mumbi','Malaika','Kunda','Chilufya','Mubanga','Bwalya',
  'Esther','Grace','Mercy','Faith','Precious','Charity','Patricia','Agnes','Beatrice','Ruth',
  'Loveness','Perpetual','Christine','Josephine','Miriam','Sarah','Rachel','Prudence','Chanda','Namwene',
  'Mwenya','Chalwe','Situmbeko','Kabaso','Yvonne','Doreen','Memory','Enelesi','Bertha','Constance',
];
const SURNAMES = [
  'Banda','Phiri','Zulu','Tembo','Mwansa','Chanda','Bwalya','Mulenga','Chibwe','Kabwe',
  'Mumba','Kalaba','Chisenga','Musonda','Chilufya','Kaunda','Sikazwe','Njovu','Simfukwe','Mwape',
  'Chola','Mutale','Kangwa','Sinkala','Chirwa','Nkhoma','Lungu','Mubita','Situmbeko','Kalenga',
  'Mwiya','Chomba','Kunda','Kaonga','Sichinga','Sompa','Kaira','Nyirenda','Daka','Mwale',
  'Sakala','Ngoma','Mwewa','Kabaso','Chibale','Musukwa','Sikaonga','Habanyama','Malumo','Muleya',
];
const NRC_SUFFIXES = ['/10/1','/63/1','/22/1','/44/1','/86/1'];

function fullName(rng, gender) {
  const first = gender === 'male'
    ? MALE_FIRST_NAMES[Math.floor(rng() * MALE_FIRST_NAMES.length)]
    : FEMALE_FIRST_NAMES[Math.floor(rng() * FEMALE_FIRST_NAMES.length)];
  const last = SURNAMES[Math.floor(rng() * SURNAMES.length)];
  return { first, last };
}

function randomNrc(rng) {
  const digits = String(100000 + Math.floor(rng() * 800000));
  return digits + NRC_SUFFIXES[Math.floor(rng() * NRC_SUFFIXES.length)];
}

function randomPhone(rng) {
  const prefixes = ['096', '097', '095', '077', '076'];
  const prefix = prefixes[Math.floor(rng() * prefixes.length)];
  const rest = String(1000000 + Math.floor(rng() * 8999999));
  return `+260${prefix.slice(1)}${rest}`;
}

function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }
function chance(rng, p) { return rng() < p; }
function randInt(rng, min, max) { return min + Math.floor(rng() * (max - min + 1)); }

const HOUSES = ['Chilimba', 'Zambezi', 'Mosi-oa-Tunya', 'Luangwa'];

const GRADE_NAMES = [
  'Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7',
  'Grade 8', 'Grade 9', 'Grade 10', 'Grade 11', 'Grade 12',
];

const SUBJECTS = [
  { name: 'Mathematics', code: 'MATH', department: 'Mathematics' },
  { name: 'English Language', code: 'ENG', department: 'Languages' },
  { name: 'Science', code: 'SCI', department: 'Sciences' },
  { name: 'Social Studies', code: 'SOC', department: 'Humanities' },
  { name: 'Nyanja', code: 'NYJ', department: 'Languages' },
  { name: 'Religious Education', code: 'RE', department: 'Humanities' },
  { name: 'Physical Education', code: 'PE', department: 'Sport' },
  { name: 'Creative Arts', code: 'ART', department: 'Arts' },
  { name: 'Computer Studies', code: 'ICT', department: 'ICT' },
  { name: 'Agriculture Science', code: 'AGR', department: 'Sciences' },
  { name: 'Biology', code: 'BIO', department: 'Sciences' },
  { name: 'Chemistry', code: 'CHEM', department: 'Sciences' },
  { name: 'Physics', code: 'PHY', department: 'Sciences' },
  { name: 'Geography', code: 'GEO', department: 'Humanities' },
];

// Kept as two disjoint pools so a class's fixed home room can never collide
// with a shared specialty room used for PE/ICT/Science/Art periods.
const HOME_ROOMS = ['Room 1', 'Room 2', 'Room 3', 'Room 4', 'Room 5', 'Room 6', 'Room 7', 'Room 8', 'Room 9', 'Room 10', 'Room 11', 'Room 12'];
const SPECIAL_ROOMS = { PE: 'Sports Hall', ICT: 'ICT Lab', ART: 'Art Room', SCIENCE: 'Science Lab' };
const ROOMS = [...HOME_ROOMS, ...Object.values(SPECIAL_ROOMS)];

const STAFF_POSITIONS = [
  { position: 'Class Teacher', department: 'Teaching' },
  { position: 'Subject Teacher', department: 'Teaching' },
  { position: 'HOD', department: 'Teaching' },
  { position: 'Deputy Head Teacher', department: 'Administration' },
];

module.exports = {
  mulberry32, MALE_FIRST_NAMES, FEMALE_FIRST_NAMES, SURNAMES, HOUSES, GRADE_NAMES, SUBJECTS, ROOMS, HOME_ROOMS, SPECIAL_ROOMS, STAFF_POSITIONS,
  fullName, randomNrc, randomPhone, pick, chance, randInt,
};
