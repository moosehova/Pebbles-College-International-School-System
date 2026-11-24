/**
 * A1 — CORS_ALLOW_SCHOOL_DEFAULTS. Pure policy tests (no app, no DB).
 */
const { buildCorsPolicy, parseBooleanFlag, SCHOOL_DEFAULT_ORIGINS } = require('../src/config/cors');

const ADM = 'https://admissions-stable.example.org';
const PREVIEW = 'https://pebbles-admissions-preview-abc123.vercel.app';
const base = { ADMISSIONS_URL: ADM + '/', ADMISSIONS_PREVIEW_ORIGINS: PREVIEW };

const SCHOOL_WILDCARD_HOSTS = [
  'https://pebbles-college-international-schoo.vercel.app',
  'https://pebbles-college-international-schoo-phi.vercel.app',
  'https://pebbles-college-international-schoo-git-main-acme.vercel.app',
  'https://pebbles-college-international-school-evil.vercel.app',
];

describe('default (flag unset or true): legacy school behaviour is preserved', () => {
  test.each([[{}], [{ CORS_ALLOW_SCHOOL_DEFAULTS: 'true' }], [{ CORS_ALLOW_SCHOOL_DEFAULTS: '' }], [{ CORS_ALLOW_SCHOOL_DEFAULTS: 'ON' }]])(
    'env %j', (flagEnv) => {
      const p = buildCorsPolicy({ ...base, ...flagEnv });
      expect(p.allowSchoolDefaults).toBe(true);
      for (const o of SCHOOL_DEFAULT_ORIGINS) expect(p.isAllowed(o)).toBe(true);
      expect(p.isAllowed('http://localhost:5173')).toBe(true);          // FRONTEND_URL default
      for (const o of SCHOOL_WILDCARD_HOSTS) expect(p.isAllowed(o)).toBe(true);
      expect(p.isAllowed(ADM)).toBe(true);
      expect(p.isAllowed(PREVIEW)).toBe(true);
      expect(p.isAllowed(undefined)).toBe(true);
    });

  test('FRONTEND_URL entries are used as before (raw, comma-separated)', () => {
    const p = buildCorsPolicy({ FRONTEND_URL: 'https://crm.example.org, https://erp2.example.org' });
    expect(p.isAllowed('https://crm.example.org')).toBe(true);
    expect(p.isAllowed('https://erp2.example.org')).toBe(true);
    expect(p.isAllowed('http://localhost:5173')).toBe(false);   // default only applies when FRONTEND_URL is unset (as before)
  });

  test('the exact origin set is unchanged from the pre-flag implementation', () => {
    const p = buildCorsPolicy({});
    expect(p.origins).toEqual(['http://localhost:5173', ...SCHOOL_DEFAULT_ORIGINS]);
  });

  test('unapproved and look-alike origins are still refused', () => {
    const p = buildCorsPolicy(base);
    for (const o of ['https://evil.example.com', 'https://some-other-project.vercel.app',
      'https://pebbles-admissions-portal-evil.vercel.app', 'http://admissions-stable.example.org',
      'https://admissions-stable.example.org.evil.com']) expect(p.isAllowed(o)).toBe(false);
  });
});

describe('isolated mode (CORS_ALLOW_SCHOOL_DEFAULTS=false): only explicit origins', () => {
  const iso = (extra = {}) => buildCorsPolicy({ CORS_ALLOW_SCHOOL_DEFAULTS: 'false', ...base, ...extra });

  test.each(['false', 'FALSE', '0', 'no', 'off'])('flag value %s disables defaults', (v) => {
    expect(buildCorsPolicy({ CORS_ALLOW_SCHOOL_DEFAULTS: v }).allowSchoolDefaults).toBe(false);
  });

  test('the school Vercel wildcard is disabled', () => {
    const p = iso();
    for (const o of SCHOOL_WILDCARD_HOSTS) expect(p.isAllowed(o)).toBe(false);
  });

  test('hard-coded production domains and localhost defaults are disabled', () => {
    const p = iso();
    for (const o of SCHOOL_DEFAULT_ORIGINS) expect(p.isAllowed(o)).toBe(false);
    expect(p.isAllowed('http://localhost:5173')).toBe(false);
  });

  test('exact Admissions origins are still accepted (ADMISSIONS_URL path ignored, preview exact)', () => {
    const p = iso();
    expect(p.isAllowed(ADM)).toBe(true);
    expect(p.isAllowed(PREVIEW)).toBe(true);
    expect(p.origins.sort()).toEqual([ADM, PREVIEW].sort());
  });

  test('FRONTEND_URL entries are accepted only as exact https origins', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const p = iso({ FRONTEND_URL: 'https://erp-test.example.org/app, http://insecure.example.org, not a url' });
    expect(p.isAllowed('https://erp-test.example.org')).toBe(true);
    expect(p.isAllowed('http://insecure.example.org')).toBe(false);
    expect(warn).toHaveBeenCalled();           // invalid entries are reported, not silently dropped
    warn.mockRestore();
  });

  test('unconfigured / look-alike / downgraded origins are refused', () => {
    const p = iso();
    for (const o of ['https://evil.example.com', 'https://pebbles-admissions-portal-evil.vercel.app',
      'http://admissions-stable.example.org', 'https://admissions-stable.example.org.evil.com',
      'https://pebbles-admissions-preview-zzz.vercel.app']) expect(p.isAllowed(o)).toBe(false);
  });

  test('requests with no Origin header (server-to-server) remain allowed', () => {
    expect(iso().isAllowed(undefined)).toBe(true);
    expect(iso().isAllowed('')).toBe(true);
  });

  test('with nothing configured every browser origin is refused (and it is reported)', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const p = buildCorsPolicy({ CORS_ALLOW_SCHOOL_DEFAULTS: 'false' });
    expect(p.origins).toEqual([]);
    expect(p.isAllowed('https://anything.example.org')).toBe(false);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('flag parsing never guesses', () => {
  test.each(['maybe', 'flase', '2', 'disable'])('unrecognised value %s throws', (v) => {
    expect(() => buildCorsPolicy({ CORS_ALLOW_SCHOOL_DEFAULTS: v })).toThrow(/CORS_ALLOW_SCHOOL_DEFAULTS/);
  });
  test('parseBooleanFlag defaults', () => {
    expect(parseBooleanFlag('X', undefined, true)).toBe(true);
    expect(parseBooleanFlag('X', ' ', false)).toBe(false);
  });
});
