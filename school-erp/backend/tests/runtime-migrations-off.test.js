/**
 * A2 — RUNTIME_MIGRATIONS=off: the application performs NO database write of its
 * own at startup or cold start (migrations, holiday seeding). The database module
 * is replaced by a spy so any attempted query/connection is detected.
 */
const mockPool = { connect: jest.fn(), query: jest.fn(), on: jest.fn(), end: jest.fn() };
jest.mock('../src/config/database', () => mockPool);

const request = require('supertest');

// The flags are read at CALL time, so the environment must stay set for the whole
// test body (not just while the module is required). Works for sync and async fn.
const withEnv = async (env, fn) => {
  const saved = { ...process.env };
  for (const k of Object.keys(env)) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
  jest.resetModules();
  try { return await fn(); } finally { process.env = saved; }
};
const touched = () => mockPool.connect.mock.calls.length + mockPool.query.mock.calls.length;
const flush = () => new Promise(r => setTimeout(r, 50));

beforeEach(() => {
  [mockPool.connect, mockPool.query, mockPool.on].forEach(m => m.mockReset());
  mockPool.query.mockResolvedValue({ rows: [] });
  mockPool.connect.mockRejectedValue(new Error('connect must not be called'));
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('positive control: with the flag ON the same spies DO detect startup writes', () => {
  test('startMigrations() connects to the database', () => withEnv({ RUNTIME_MIGRATIONS: 'on' }, async () => {
    const { startMigrations } = require('../src/utils/runMigrations');
    await startMigrations().catch(() => {});
    expect(mockPool.connect).toHaveBeenCalled();
  }));
  test('seedHolidays() queries the database', () => withEnv({ RUNTIME_MIGRATIONS: 'on' }, async () => {
    await require('../src/utils/seedHolidays')();
    expect(mockPool.query).toHaveBeenCalled();
  }));
  test('default (flag unset) keeps the legacy behaviour', () => withEnv({ RUNTIME_MIGRATIONS: undefined }, async () => {
    const { startMigrations } = require('../src/utils/runMigrations');
    await startMigrations().catch(() => {});
    expect(mockPool.connect).toHaveBeenCalled();
  }));
  test('default (flag unset) still seeds holidays', () => withEnv({ RUNTIME_MIGRATIONS: undefined }, async () => {
    await require('../src/utils/seedHolidays')();
    expect(mockPool.query).toHaveBeenCalled();
  }));
});

describe('RUNTIME_MIGRATIONS=off', () => {
  test.each(['off', 'OFF', 'false', '0', 'no'])('startMigrations() never touches the database (value %s)', (v) =>
    withEnv({ RUNTIME_MIGRATIONS: v }, async () => {
      const { startMigrations } = require('../src/utils/runMigrations');
      await expect(startMigrations()).resolves.toBeUndefined();
      await startMigrations();
      expect(touched()).toBe(0);
    }));

  test('seedHolidays() never touches the database', () => withEnv({ RUNTIME_MIGRATIONS: 'off' }, async () => {
    await require('../src/utils/seedHolidays')();
    expect(touched()).toBe(0);
  }));

  test('loading the whole app (serverless cold start) performs no migration or seeding write', () =>
    withEnv({ RUNTIME_MIGRATIONS: 'off' }, async () => {
      const app = require('../src/index');
      await flush();
      expect(touched()).toBe(0);
      const res = await request(app).get('/health');     // the app still serves DB-free requests
      expect(res.status).toBe(200);
      expect(touched()).toBe(0);
    }));

  test('the explicit applyMigrations() operator entry point is a separate, deliberate path', () =>
    withEnv({ RUNTIME_MIGRATIONS: 'off' }, async () => {
      const { applyMigrations } = require('../src/utils/runMigrations');
      await applyMigrations().catch(() => {});
      expect(mockPool.connect).toHaveBeenCalled();     // only when explicitly invoked
    }));

  test('an unrecognised RUNTIME_MIGRATIONS value fails loudly instead of being guessed', () =>
    withEnv({ RUNTIME_MIGRATIONS: 'disabled-ish' }, async () => {
      const { startMigrations } = require('../src/utils/runMigrations');
      expect(() => startMigrations()).toThrow(/RUNTIME_MIGRATIONS/);
      await require('../src/utils/seedHolidays')().catch(() => {});   // seeding must not run either (it errors or skips, never queries)
      expect(touched()).toBe(0);
    }));
});
