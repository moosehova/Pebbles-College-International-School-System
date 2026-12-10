// CORS origin policy.
//
// Two modes, selected by CORS_ALLOW_SCHOOL_DEFAULTS:
//
//   unset / true  (DEFAULT) — legacy school behaviour, unchanged: FRONTEND_URL
//                 entries (or http://localhost:5173), the hard-coded school
//                 origins, the school Vercel hostname pattern, plus the exact
//                 Admissions origins below.
//
//   false         — ISOLATED mode (e.g. the Admissions test backend): ONLY
//                 explicitly configured exact origins are accepted:
//                   FRONTEND_URL, ADMISSIONS_URL, ADMISSIONS_PREVIEW_ORIGINS.
//                 No hard-coded production domains, no localhost defaults, no
//                 Vercel hostname pattern.
//
// In both modes the Admissions origins are matched EXACTLY (never by pattern),
// and requests with no Origin header (server-to-server) are allowed.

const SCHOOL_DEFAULT_ORIGINS = [
  'https://pebbleseducation.com.au',
  'https://www.pebbleseducation.com.au',
  'https://admissions.pebbleseducation.com.au',
  'https://portal.pebbleseducation.com.au',
  'https://crm.pebbleseducation.com.au',
  // Local dev ports
  'http://localhost:5174',
  'http://localhost:5175',
];

// Allow all Vercel preview URLs for the school project (e.g.
// pebbles-college-international-schoo-phi.vercel.app).  Legacy; see
// docs/admissions-test-environment.md section 3 for its reach and risks.
const SCHOOL_VERCEL_PATTERN = /^https:\/\/pebbles-college-international-schoo[a-z0-9-]*\.vercel\.app$/;

const TRUE_VALUES  = ['true', '1', 'yes', 'on'];
const FALSE_VALUES = ['false', '0', 'no', 'off'];

// Unset or empty → defaultValue. Anything that is not clearly true/false is a
// configuration error and throws: a security flag must never be guessed.
function parseBooleanFlag(name, raw, defaultValue) {
  if (raw === undefined || String(raw).trim() === '') return defaultValue;
  const v = String(raw).trim().toLowerCase();
  if (TRUE_VALUES.includes(v)) return true;
  if (FALSE_VALUES.includes(v)) return false;
  throw new Error(`[config] ${name} must be one of true/false/1/0/yes/no/on/off (got an unrecognised value).`);
}

// https only (http allowed solely for localhost); returns the exact origin or null.
function toOrigin(value) {
  try {
    const u = new URL(String(value).trim());
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
    return u.origin;
  } catch { return null; }
}

function buildCorsPolicy(env = process.env) {
  const allowSchoolDefaults = parseBooleanFlag('CORS_ALLOW_SCHOOL_DEFAULTS', env.CORS_ALLOW_SCHOOL_DEFAULTS, true);
  const frontendEntries = (env.FRONTEND_URL || '').split(',').map(s => s.trim()).filter(Boolean);
  const origins = [];
  const add = (o) => { if (o && !origins.includes(o)) origins.push(o); };

  if (allowSchoolDefaults) {
    // Exactly the historical behaviour: raw FRONTEND_URL entries (default
    // localhost:5173) then the hard-coded school origins.
    const raw = frontendEntries.length ? frontendEntries : ['http://localhost:5173'];
    raw.forEach(add);
    SCHOOL_DEFAULT_ORIGINS.forEach(add);
  } else {
    // Isolated: only what is explicitly configured, normalised to exact origins.
    for (const entry of frontendEntries) {
      const o = toOrigin(entry);
      if (o) add(o); else console.warn('[cors] Ignoring FRONTEND_URL entry that is not a valid https origin.');
    }
  }

  // Cloudflare Pages preview/custom frontend origins are explicitly allowlisted.
  // Keep this exact-origin list separate so existing FRONTEND_URL semantics remain unchanged.
  const cloudflarePages = (env.CLOUDFLARE_PAGES_ORIGINS || '').split(',');
  for (const raw of cloudflarePages) {
    const o = raw && toOrigin(raw);
    if (o) add(o);
    else if (raw && raw.trim()) console.warn('[cors] Ignoring CLOUDFLARE_PAGES_ORIGINS entry that is not a valid https origin.');
  }

  const admissions = [env.ADMISSIONS_URL, ...(env.ADMISSIONS_PREVIEW_ORIGINS || '').split(',')];
  for (const raw of admissions) {
    const o = raw && toOrigin(raw);
    if (o) add(o);
  }

  if (!allowSchoolDefaults && origins.length === 0) {
    console.warn('[cors] CORS_ALLOW_SCHOOL_DEFAULTS=false and no origins configured: browser origins will all be refused.');
  }

  return {
    allowSchoolDefaults,
    origins,
    // No Origin header = server-to-server / same-origin tooling: always allowed.
    isAllowed(origin) {
      if (!origin) return true;
      if (origins.includes(origin)) return true;
      return allowSchoolDefaults && SCHOOL_VERCEL_PATTERN.test(origin);
    },
  };
}

module.exports = { buildCorsPolicy, parseBooleanFlag, toOrigin, SCHOOL_DEFAULT_ORIGINS, SCHOOL_VERCEL_PATTERN };
