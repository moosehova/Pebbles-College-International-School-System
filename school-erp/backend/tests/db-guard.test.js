/**
 * A2 — EXPECTED_DATABASE_HOST fails closed. No database is contacted.
 */
const { assertExpectedDatabaseHost, parseDatabaseHost, DatabaseGuardError } = require('../src/config/dbGuard');

const URL_TEST = 'postgresql://u:secret-pass@ep-test-123.eu-west-2.aws.neon.tech/admissions_test?sslmode=require';

describe('assertExpectedDatabaseHost', () => {
  test('matching host passes (case-insensitive, trailing dot ignored)', () => {
    for (const exp of ['ep-test-123.eu-west-2.aws.neon.tech', 'EP-TEST-123.EU-WEST-2.AWS.NEON.TECH', 'ep-test-123.eu-west-2.aws.neon.tech.']) {
      const r = assertExpectedDatabaseHost({ DATABASE_URL: URL_TEST, EXPECTED_DATABASE_HOST: exp });
      expect(r.enforced).toBe(true);
      expect(r.host).toBe('ep-test-123.eu-west-2.aws.neon.tech');
    }
  });

  test('a comma-separated list of exact hosts (e.g. pooled + direct) passes when one matches', () => {
    expect(() => assertExpectedDatabaseHost({
      DATABASE_URL: URL_TEST, EXPECTED_DATABASE_HOST: 'ep-test-123-pooler.eu-west-2.aws.neon.tech, ep-test-123.eu-west-2.aws.neon.tech',
    })).not.toThrow();
  });

  test.each([
    ['a different host', 'ep-prod-999.eu-west-2.aws.neon.tech'],
    ['a pooled host when direct is expected', 'ep-test-123-pooler.eu-west-2.aws.neon.tech'],
    ['a suffix of the real host', 'eu-west-2.aws.neon.tech'],
    ['a superstring of the real host', 'x.ep-test-123.eu-west-2.aws.neon.tech'],
  ])('mismatch (%s) throws and does not leak credentials', (_n, exp) => {
    let err;
    try { assertExpectedDatabaseHost({ DATABASE_URL: URL_TEST, EXPECTED_DATABASE_HOST: exp }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(DatabaseGuardError);
    expect(err.message).toMatch(/does not match EXPECTED_DATABASE_HOST/);
    expect(err.message).not.toMatch(/secret-pass|postgresql:/);
  });

  test.each([[undefined], [''], ['not a url'], ['postgresql://']])('missing/unparseable DATABASE_URL (%j) fails closed when a host is expected', (url) => {
    expect(() => assertExpectedDatabaseHost({ DATABASE_URL: url, EXPECTED_DATABASE_HOST: 'ep-test-123.eu-west-2.aws.neon.tech' })).toThrow(DatabaseGuardError);
  });

  test.each([
    ['full URL with credentials', 'postgresql://u:pw@host.example.org/db'],
    ['host with port', 'host.example.org:5432'],
    ['host with path', 'host.example.org/db'],
    ['host with spaces/odd chars', 'host example.org'],
  ])('malformed expectation (%s) is rejected and never echoed', (_n, exp) => {
    let err;
    try { assertExpectedDatabaseHost({ DATABASE_URL: URL_TEST, EXPECTED_DATABASE_HOST: exp }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(DatabaseGuardError);
    expect(err.message).not.toContain('pw@');
  });

  test('unset is not enforced (legacy default) but required:true refuses', () => {
    expect(assertExpectedDatabaseHost({ DATABASE_URL: URL_TEST })).toMatchObject({ enforced: false });
    expect(assertExpectedDatabaseHost({ DATABASE_URL: URL_TEST, EXPECTED_DATABASE_HOST: '  ' })).toMatchObject({ enforced: false });
    expect(() => assertExpectedDatabaseHost({ DATABASE_URL: URL_TEST }, { required: true })).toThrow(/is required/);
    expect(() => assertExpectedDatabaseHost({ DATABASE_URL: URL_TEST, EXPECTED_DATABASE_HOST: '' }, { required: true })).toThrow(/is required/);
  });

  test('parseDatabaseHost', () => {
    expect(parseDatabaseHost(URL_TEST)).toBe('ep-test-123.eu-west-2.aws.neon.tech');
    expect(parseDatabaseHost('postgres://localhost/x')).toBe('localhost');
    expect(parseDatabaseHost('garbage')).toBeNull();
  });
});

describe('config/database.js fails closed before any pool exists', () => {
  const load = (env, PoolMock) => {
    const saved = { ...process.env };
    Object.assign(process.env, env);
    jest.resetModules();
    jest.doMock('pg', () => ({ Pool: PoolMock }));
    try { return require('../src/config/database'); }
    finally { jest.dontMock('pg'); process.env = saved; }
  };

  test('mismatched host: module load throws and pg.Pool is never constructed', () => {
    const Pool = jest.fn();
    expect(() => load({ DATABASE_URL: 'postgresql://u:p@ep-prod-999.neon.tech/db', EXPECTED_DATABASE_HOST: 'ep-test-123.neon.tech' }, Pool))
      .toThrow(/\[db-guard\].*does not match EXPECTED_DATABASE_HOST/);   // (module registry was reset, so match by message not class)
    expect(Pool).not.toHaveBeenCalled();
  });

  test('matching host: pool is created exactly once', () => {
    const Pool = jest.fn(() => ({ on: jest.fn() }));
    load({ DATABASE_URL: 'postgresql://u:p@ep-test-123.neon.tech/db', EXPECTED_DATABASE_HOST: 'ep-test-123.neon.tech' }, Pool);
    expect(Pool).toHaveBeenCalledTimes(1);
  });

  test('unset expectation keeps the legacy behaviour (pool created)', () => {
    const Pool = jest.fn(() => ({ on: jest.fn() }));
    const saved = process.env.EXPECTED_DATABASE_HOST; delete process.env.EXPECTED_DATABASE_HOST;
    load({ DATABASE_URL: 'postgresql://u:p@anything.example.org/db' }, Pool);
    if (saved !== undefined) process.env.EXPECTED_DATABASE_HOST = saved;
    expect(Pool).toHaveBeenCalledTimes(1);
  });
});
