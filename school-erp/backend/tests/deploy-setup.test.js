/**
 * Tests for deploy-setup.js — production gate, preview skip, dev setup.
 *
 * Uses module-level mocks for `pg` and `child_process` so no real database
 * connection or subprocess is ever started.  `../src/utils/runMigrations` is
 * also mocked so the MIGRATION_FILES list is predictable.
 *
 * Tests call the exported `main()` and `checkProductionMigrations()` functions
 * directly (require.main !== module in Jest so the IIFE does not run on import).
 */

const path = require('path');

jest.mock('child_process', () => ({
  spawnSync: jest.fn(() => ({ status: 0 })),
}));

jest.mock('../src/utils/runMigrations', () => ({
  MIGRATION_FILES: ['first.sql', 'second.sql'],
  startMigrations: jest.fn().mockResolvedValue(undefined),
}));

// pg mock — overridden per test via mockQueryResponses helper below.
// Variable names must start with "mock" (case-insensitive) for Jest hoisting.
let mockQueryImpl = jest.fn();
let mockConnectImpl = jest.fn().mockResolvedValue(undefined);
let mockEndImpl = jest.fn().mockResolvedValue(undefined);

jest.mock('pg', () => {
  return {
    Client: jest.fn().mockImplementation(() => ({
      connect: (...a) => mockConnectImpl(...a),
      query:   (...a) => mockQueryImpl(...a),
      end:     (...a) => mockEndImpl(...a),
    })),
  };
});

const { spawnSync } = require('child_process');
const { checkProductionMigrations, main } = require('../scripts/deploy-setup');

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Set up query() to return responses in order (one per call).
function mockQueryResponses(...responses) {
  let idx = 0;
  mockQueryImpl.mockImplementation(() => {
    const r = responses[idx] ?? { rows: [], rowCount: 0 };
    idx++;
    return Promise.resolve(r);
  });
}

// ─── Lifecycle ────────────────────────────────────────────────────────────────

let exitSpy;
let origVercelEnv;
let origDbUrl;

beforeEach(() => {
  origVercelEnv = process.env.VERCEL_ENV;
  origDbUrl     = process.env.DATABASE_URL;

  exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {});

  mockConnectImpl = jest.fn().mockResolvedValue(undefined);
  mockEndImpl     = jest.fn().mockResolvedValue(undefined);
  mockQueryImpl   = jest.fn();
  spawnSync.mockClear();
});

afterEach(() => {
  jest.restoreAllMocks();

  if (origVercelEnv === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = origVercelEnv;

  if (origDbUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = origDbUrl;
});

// ═══════════════════════════════════════════════════════════════════════════════
// checkProductionMigrations — unit tests (no main() involved)
// ═══════════════════════════════════════════════════════════════════════════════

describe('checkProductionMigrations', () => {
  test('throws when DATABASE_URL is not set', async () => {
    delete process.env.DATABASE_URL;
    await expect(checkProductionMigrations()).rejects.toThrow('DATABASE_URL is not set');
  });

  test('throws when the database connection fails', async () => {
    process.env.DATABASE_URL = 'postgres://localhost/test';
    mockConnectImpl = jest.fn().mockRejectedValue(new Error('connection refused'));
    await expect(checkProductionMigrations()).rejects.toThrow('connection refused');
  });

  test('resolves when schema_migrations table is absent (treated as fresh DB with all pending — but wait: this should throw)', async () => {
    // A missing schema_migrations table means ALL migrations are pending.
    // checkProductionMigrations SHOULD throw, not resolve.
    process.env.DATABASE_URL = 'postgres://localhost/test';
    // tableCheck returns rowCount=0 (no schema_migrations table)
    mockQueryResponses(
      { rows: [], rowCount: 0 }, // information_schema check → table absent
    );
    await expect(checkProductionMigrations()).rejects.toThrow('pending migration');
  });

  test('resolves when all migrations are already applied', async () => {
    process.env.DATABASE_URL = 'postgres://localhost/test';
    mockQueryResponses(
      { rows: [{ '?column?': 1 }], rowCount: 1 }, // schema_migrations exists
      { rows: [{ filename: 'first.sql' }, { filename: 'second.sql' }], rowCount: 2 }, // all applied
    );
    await expect(checkProductionMigrations()).resolves.toBeUndefined();
  });

  test('throws with pending migration list when some are unapplied', async () => {
    process.env.DATABASE_URL = 'postgres://localhost/test';
    mockQueryResponses(
      { rows: [{ '?column?': 1 }], rowCount: 1 }, // schema_migrations exists
      { rows: [{ filename: 'first.sql' }], rowCount: 1 }, // only first applied
    );
    await expect(checkProductionMigrations()).rejects.toThrow('second.sql');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// main() — integration-style tests covering all VERCEL_ENV branches
// ═══════════════════════════════════════════════════════════════════════════════

describe('main — preview', () => {
  test('exits 0 immediately without touching the database', async () => {
    process.env.VERCEL_ENV = 'preview';
    await main();
    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(mockConnectImpl).not.toHaveBeenCalled();
    expect(spawnSync).not.toHaveBeenCalled();
  });
});

describe('main — production', () => {
  test('exits 0 when all migrations are applied', async () => {
    process.env.VERCEL_ENV   = 'production';
    process.env.DATABASE_URL = 'postgres://prod-host/db';
    mockQueryResponses(
      { rows: [{ '?column?': 1 }], rowCount: 1 },
      { rows: [{ filename: 'first.sql' }, { filename: 'second.sql' }], rowCount: 2 },
    );
    await main();
    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(spawnSync).not.toHaveBeenCalled();
  });

  test('exits 1 when pending migrations exist', async () => {
    process.env.VERCEL_ENV   = 'production';
    process.env.DATABASE_URL = 'postgres://prod-host/db';
    mockQueryResponses(
      { rows: [{ '?column?': 1 }], rowCount: 1 },
      { rows: [{ filename: 'first.sql' }], rowCount: 1 }, // second.sql missing
    );
    await main();
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(spawnSync).not.toHaveBeenCalled();
  });

  test('exits 1 when DATABASE_URL is absent', async () => {
    process.env.VERCEL_ENV = 'production';
    delete process.env.DATABASE_URL;
    await main();
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  test('exits 1 when database connection fails', async () => {
    process.env.VERCEL_ENV   = 'production';
    process.env.DATABASE_URL = 'postgres://bad-host/db';
    mockConnectImpl = jest.fn().mockRejectedValue(new Error('timeout'));
    await main();
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(spawnSync).not.toHaveBeenCalled();
  });

  test('never calls spawnSync (no migrations applied) in any production scenario', async () => {
    process.env.VERCEL_ENV   = 'production';
    process.env.DATABASE_URL = 'postgres://prod-host/db';
    // No query responses configured → connect succeeds, query throws
    mockQueryImpl = jest.fn().mockRejectedValue(new Error('simulated'));
    await main();
    expect(spawnSync).not.toHaveBeenCalled();
  });
});

describe('main — development (VERCEL_ENV unset or "development")', () => {
  test('calls migrate.js and run-migrations.js when VERCEL_ENV is unset', async () => {
    delete process.env.VERCEL_ENV;
    await main();
    const calls = spawnSync.mock.calls.map(c => path.basename(c[1][0]));
    expect(calls).toContain('migrate.js');
    expect(calls).toContain('run-migrations.js');
    expect(exitSpy).not.toHaveBeenCalledWith(1);
  });

  test('calls migrate.js and run-migrations.js when VERCEL_ENV is "development"', async () => {
    process.env.VERCEL_ENV = 'development';
    await main();
    const calls = spawnSync.mock.calls.map(c => path.basename(c[1][0]));
    expect(calls).toContain('migrate.js');
    expect(calls).toContain('run-migrations.js');
  });

  test('never connects to the database in development', async () => {
    delete process.env.VERCEL_ENV;
    await main();
    expect(mockConnectImpl).not.toHaveBeenCalled();
  });
});

describe('main — unknown VERCEL_ENV', () => {
  test('exits 1 for an unrecognised VERCEL_ENV value', async () => {
    process.env.VERCEL_ENV = 'staging';
    await main();
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(spawnSync).not.toHaveBeenCalled();
  });
});
