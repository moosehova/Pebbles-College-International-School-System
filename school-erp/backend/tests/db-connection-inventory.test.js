/**
 * Audit regression: EVERY code path that can open a PostgreSQL connection must
 * call assertExpectedDatabaseHost() before connecting. Files that construct their
 * own pg Client/Pool are found by scanning the source tree, so a newly added
 * unguarded script fails this test instead of silently bypassing the guard.
 */
const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SCAN_DIRS = ['src', 'scripts', 'api'];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}
const files = [
  ...SCAN_DIRS.flatMap(d => walk(path.join(ROOT, d))),
  ...fs.readdirSync(ROOT).filter(f => f.endsWith('.js')).map(f => path.join(ROOT, f)),   // root-level scripts
];
const rel = f => path.relative(ROOT, f).replace(/\\/g, '/');
const CONNECTS = /require\(['"]pg['"]\)|\bnew\s+(Client|Pool|ClientCtor)\b/;
const GUARD = /assertExpectedDatabaseHost\(/;

const direct = files.filter(f => CONNECTS.test(fs.readFileSync(f, 'utf8')) && !/dbGuard\.js$/.test(f));

describe('every direct pg connection path is guarded', () => {
  test('the scan finds the known direct-connection files (guards against a broken scan)', () => {
    const names = direct.map(rel).sort();
    expect(names).toEqual(expect.arrayContaining([
      'scripts/deploy-setup.js', 'scripts/migrate-test-database.js', 'scripts/migrate.js',
      'scripts/truncate-all.js', 'src/config/database.js',
      'test_payslip_http_e2e.js', 'test_payslip_supplemental.js',
    ]));
  });

  test.each(direct.map(f => [rel(f), f]))('%s calls assertExpectedDatabaseHost() before it connects', (_n, f) => {
    const src = fs.readFileSync(f, 'utf8');
    const guardAt = src.search(GUARD);
    expect(guardAt).toBeGreaterThanOrEqual(0);
    // the guard call must precede the first construction of a client/pool
    const ctor = src.search(/\bnew\s+(Client|Pool|ClientCtor)\b/);
    if (ctor >= 0) expect(guardAt).toBeLessThan(ctor);
  });

  test('every other file reaches the database only through the guarded src/config/database module', () => {
    const others = files.filter(f => !direct.includes(f) && !/dbGuard\.js$/.test(f));
    for (const f of others) {
      const src = fs.readFileSync(f, 'utf8');
      expect(/connectionString|process\.env\.DATABASE_URL/.test(src)).toBe(false);
    }
  });
});

describe('behavioural: scripts/truncate-all.js (destructive) never connects on a host mismatch', () => {
  let server, port, connections;
  beforeAll(async () => {
    connections = 0;
    server = net.createServer(s => { connections++; s.destroy(); });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
  });
  afterAll(() => new Promise(r => server.close(r)));

  const run = (expected) => new Promise((resolve) => {
    const env = { PATH: process.env.PATH, NODE_ENV: 'test', DATABASE_URL: `postgresql://u:p@127.0.0.1:${port}/db` };
    if (expected) env.EXPECTED_DATABASE_HOST = expected;
    const c = spawn(process.execPath, [path.join(ROOT, 'scripts', 'truncate-all.js')], { env, cwd: ROOT });
    let err = ''; c.stderr.on('data', d => err += d);
    c.on('close', code => setTimeout(() => resolve({ code, err }), 300));
  });

  test('mismatch: exits non-zero and opens zero connections', async () => {
    const before = connections;
    const r = await run('some-other-host.example.org');
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/does not match EXPECTED_DATABASE_HOST/);
    expect(connections - before).toBe(0);
  });

  test('positive control: matching host does attempt a connection (so the probe can detect one)', async () => {
    const before = connections;
    await run('127.0.0.1');
    expect(connections - before).toBeGreaterThan(0);
  });
});
