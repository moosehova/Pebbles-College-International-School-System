/**
 * A2 — the deliberate migration command verifies the expected host before making
 * any change. Part 1: in-process with injected fakes. Part 2: the real script run
 * as a subprocess against a scratch database on the (isolated) test server.
 */
const { spawnSync } = require('child_process');
const path = require('path');
const { Client } = require('pg');
const { main } = require('../scripts/migrate-test-database');

const HOST = 'ep-test-123.neon.tech';
const URL_OK = `postgresql://u:p@${HOST}/db`;
const FILES = ['a.sql', 'b.sql'];

function fakes({ applied = [] } = {}) {
  const queries = [];
  const ClientFake = jest.fn(() => ({
    connect: jest.fn().mockResolvedValue(),
    end: jest.fn().mockResolvedValue(),
    query: jest.fn(async (sql) => {
      queries.push(sql);
      if (/current_database/.test(sql)) return { rows: [{ db: 'admissions_test' }] };
      if (/information_schema/.test(sql)) return { rowCount: applied.length ? 1 : 0, rows: [] };
      if (/FROM schema_migrations/.test(sql)) return { rows: applied.map(filename => ({ filename })) };
      throw new Error('unexpected query: ' + sql);
    }),
  }));
  return { Client: ClientFake, queries, runBase: jest.fn(() => ({ status: 0 })), applyMigrations: jest.fn().mockResolvedValue(), migrationFiles: FILES, log: jest.fn() };
}

describe('in-process: nothing happens unless the host is verified', () => {
  test('mismatched host: rejects before any connection, base step or migration', async () => {
    const d = fakes();
    await expect(main(['--apply', '--confirm-host=' + HOST], { DATABASE_URL: URL_OK, EXPECTED_DATABASE_HOST: 'ep-prod-999.neon.tech' }, d))
      .rejects.toThrow(/does not match EXPECTED_DATABASE_HOST/);
    expect(d.Client).not.toHaveBeenCalled();
    expect(d.runBase).not.toHaveBeenCalled();
    expect(d.applyMigrations).not.toHaveBeenCalled();
  });

  test.each([[undefined], ['']])('missing EXPECTED_DATABASE_HOST (%j) is refused — there is no unverified mode', async (exp) => {
    const d = fakes();
    await expect(main(['--apply', '--confirm-host=' + HOST], { DATABASE_URL: URL_OK, EXPECTED_DATABASE_HOST: exp }, d)).rejects.toThrow(/is required/);
    expect(d.Client).not.toHaveBeenCalled();
    expect(d.applyMigrations).not.toHaveBeenCalled();
  });

  test('missing DATABASE_URL is refused', async () => {
    const d = fakes();
    await expect(main(['--apply'], { EXPECTED_DATABASE_HOST: HOST }, d)).rejects.toThrow(/DATABASE_URL/);
    expect(d.Client).not.toHaveBeenCalled();
  });

  test.each([
    [['--apply']],
    [['--apply', '--confirm-host=other.example.org']],
  ])('--apply without a matching typed --confirm-host (%j) changes nothing', async (argv) => {
    const d = fakes();
    await expect(main(argv, { DATABASE_URL: URL_OK, EXPECTED_DATABASE_HOST: HOST }, d)).rejects.toThrow(/--confirm-host/);
    expect(d.Client).not.toHaveBeenCalled();
    expect(d.runBase).not.toHaveBeenCalled();
    expect(d.applyMigrations).not.toHaveBeenCalled();
  });

  test('unknown arguments are rejected', async () => {
    await expect(main(['--force'], { DATABASE_URL: URL_OK, EXPECTED_DATABASE_HOST: HOST }, fakes())).rejects.toThrow(/Unknown argument/);
  });

  test('dry run (no --apply) is read-only: SELECTs only, no base step, no migrations', async () => {
    const d = fakes();
    const r = await main([], { DATABASE_URL: URL_OK, EXPECTED_DATABASE_HOST: HOST }, d);
    expect(r).toEqual({ applied: false, pending: FILES });
    expect(d.queries.length).toBeGreaterThan(0);
    d.queries.forEach(q => expect(q.trim()).toMatch(/^SELECT/i));
    expect(d.runBase).not.toHaveBeenCalled();
    expect(d.applyMigrations).not.toHaveBeenCalled();
  });

  test('verified host + --apply + typed confirmation: base step then migrations, then verification', async () => {
    const d = fakes();
    // verification step sees both files recorded
    let n = 0;
    d.Client.mockImplementation(() => ({
      connect: jest.fn().mockResolvedValue(), end: jest.fn().mockResolvedValue(),
      query: jest.fn(async (sql) => {
        if (/current_database/.test(sql)) return { rows: [{ db: 'admissions_test' }] };
        if (/information_schema/.test(sql)) return { rowCount: 0, rows: [] };
        if (/FROM schema_migrations/.test(sql)) return { rows: FILES.map(filename => ({ filename })) };
        throw new Error('unexpected ' + sql);
      }),
    }));
    const r = await main(['--apply', '--confirm-host=' + HOST], { DATABASE_URL: URL_OK, EXPECTED_DATABASE_HOST: HOST }, d);
    expect(r.applied).toBe(true);
    expect(d.runBase).toHaveBeenCalledTimes(1);
    expect(d.applyMigrations).toHaveBeenCalledTimes(1);
  });

  test('verification fails loudly if a migration is not recorded', async () => {
    const d = fakes();
    d.Client.mockImplementation(() => ({
      connect: jest.fn().mockResolvedValue(), end: jest.fn().mockResolvedValue(),
      query: jest.fn(async (sql) => {
        if (/current_database/.test(sql)) return { rows: [{ db: 'x' }] };
        if (/information_schema/.test(sql)) return { rowCount: 1, rows: [] };
        return { rows: [{ filename: 'a.sql' }] };            // b.sql never recorded
      }),
    }));
    await expect(main(['--apply', '--confirm-host=' + HOST], { DATABASE_URL: URL_OK, EXPECTED_DATABASE_HOST: HOST }, d)).rejects.toThrow(/not recorded: b\.sql/);
  });
});

describe('subprocess: the real command against a scratch database', () => {
  const SCRIPT = path.join(__dirname, '..', 'scripts', 'migrate-test-database.js');
  const scratchName = 'admissions_guard_scratch_test';
  const adminUrl = new URL(process.env.DATABASE_URL); adminUrl.pathname = '/postgres';
  const scratchUrl = new URL(process.env.DATABASE_URL); scratchUrl.pathname = '/' + scratchName;
  const realHost = scratchUrl.hostname;

  const run = (args, env) => spawnSync(process.execPath, [SCRIPT, ...args], {
    env: { PATH: process.env.PATH, NODE_ENV: 'test', DATABASE_URL: scratchUrl.toString(), ...env }, encoding: 'utf8',
  });
  const countTables = async () => {
    const c = new Client({ connectionString: scratchUrl.toString() });
    await c.connect();
    try { return (await c.query(`SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public'`)).rows[0].n; }
    finally { await c.end(); }
  };

  beforeAll(async () => {
    const a = new Client({ connectionString: adminUrl.toString() });
    await a.connect();
    await a.query(`DROP DATABASE IF EXISTS ${scratchName}`);
    await a.query(`CREATE DATABASE ${scratchName}`);
    await a.end();
  });
  afterAll(async () => {
    const a = new Client({ connectionString: adminUrl.toString() });
    await a.connect();
    await a.query(`DROP DATABASE IF EXISTS ${scratchName}`);
    await a.end();
  });

  test('mismatched EXPECTED_DATABASE_HOST: exits non-zero and the database is untouched', async () => {
    const r = run(['--apply', `--confirm-host=${realHost}`], { EXPECTED_DATABASE_HOST: 'not-this-host.example.org' });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/does not match EXPECTED_DATABASE_HOST/);
    expect(await countTables()).toBe(0);
  });

  test('missing EXPECTED_DATABASE_HOST: exits non-zero and the database is untouched', async () => {
    const r = run(['--apply', `--confirm-host=${realHost}`], {});
    expect(r.status).not.toBe(0);
    expect(await countTables()).toBe(0);
  });

  test('verified host but no typed confirmation: refuses, untouched', async () => {
    const r = run(['--apply'], { EXPECTED_DATABASE_HOST: realHost });
    expect(r.status).not.toBe(0);
    expect(await countTables()).toBe(0);
  });

  test('verified host, dry run: reports pending, untouched', async () => {
    const r = run([], { EXPECTED_DATABASE_HOST: realHost });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/0 applied, 16 pending of 16/);
    expect(r.stdout).toMatch(/Dry run only/);
    expect(await countTables()).toBe(0);
  });

  test('verified host + --apply + --confirm-host: applies and verifies all migrations; re-run is a no-op', async () => {
    const r = run(['--apply', `--confirm-host=${realHost}`], { EXPECTED_DATABASE_HOST: realHost });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/Verified: 16 migrations recorded, 0 pending/);
    expect(await countTables()).toBeGreaterThan(50);
    const again = run([], { EXPECTED_DATABASE_HOST: realHost });
    expect(again.stdout).toMatch(/16 applied, 0 pending of 16/);
  }, 60000);
});
