/**
 * Verifies that runMigrations.js exports are structured correctly.
 *
 * This guards against the module.exports overwrite bug where setting
 * module.exports.MIGRATION_FILES before `module.exports = fn` discards the
 * property.  The database module is mocked so no connection is attempted.
 */

jest.mock('../src/config/database', () => ({
  connect: jest.fn(),
  query:   jest.fn(),
  end:     jest.fn(),
}));

const mod = require('../src/utils/runMigrations');

describe('runMigrations module exports', () => {
  test('default export is the startMigrations function', () => {
    expect(typeof mod).toBe('function');
  });

  test('MIGRATION_FILES is exported as a non-empty array of strings', () => {
    expect(Array.isArray(mod.MIGRATION_FILES)).toBe(true);
    expect(mod.MIGRATION_FILES.length).toBeGreaterThan(0);
    mod.MIGRATION_FILES.forEach(f => expect(typeof f).toBe('string'));
  });

  test('MIGRATION_FILES includes the admissions and sequence migrations', () => {
    expect(mod.MIGRATION_FILES).toContain('add_admissions_v1_schema.sql');
    expect(mod.MIGRATION_FILES).toContain('add_sync_student_number_seq.sql');
  });

  test('startMigrations is also exported as a named property', () => {
    expect(typeof mod.startMigrations).toBe('function');
    expect(mod.startMigrations).toBe(mod);
  });
});
