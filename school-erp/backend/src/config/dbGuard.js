// Database identity guard.
//
// EXPECTED_DATABASE_HOST (optional, comma-separated exact hostnames) pins the
// host this process may talk to. When set, the hostname parsed from
// DATABASE_URL must equal one of the entries (case-insensitive, trailing dot
// ignored). Anything else — mismatch, missing or unparseable DATABASE_URL, or a
// malformed expectation — throws, so the caller fails CLOSED before any
// connection is created. There is intentionally no bypass flag.
//
// When EXPECTED_DATABASE_HOST is unset nothing is enforced (legacy behaviour);
// callers that must never run unverified (the deliberate migration command)
// pass { required: true }.

class DatabaseGuardError extends Error {
  constructor(message) { super(message); this.name = 'DatabaseGuardError'; }
}

const normaliseHost = (h) => String(h).trim().toLowerCase().replace(/\.$/, '');

function parseDatabaseHost(databaseUrl) {
  if (!databaseUrl) return null;
  try {
    const host = new URL(databaseUrl).hostname;
    return host ? normaliseHost(host) : null;
  } catch { return null; }
}

function parseExpectedHosts(raw) {
  const hosts = String(raw).split(',').map(normaliseHost).filter(Boolean);
  if (!hosts.length) return null;
  // A hostname only: reject URLs / credentials / paths / ports pasted by mistake,
  // and never echo the offending value back.
  if (hosts.some(h => !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(h))) {
    throw new DatabaseGuardError('[db-guard] EXPECTED_DATABASE_HOST must be a comma-separated list of bare hostnames (no scheme, credentials, port or path).');
  }
  return hosts;
}

// Returns { enforced, host, expected } on success; throws DatabaseGuardError otherwise.
function assertExpectedDatabaseHost(env = process.env, { required = false } = {}) {
  const rawExpected = env.EXPECTED_DATABASE_HOST;
  const expected = rawExpected === undefined || String(rawExpected).trim() === '' ? null : parseExpectedHosts(rawExpected);

  if (!expected) {
    if (required) {
      throw new DatabaseGuardError('[db-guard] EXPECTED_DATABASE_HOST is required for this operation and is not set. Refusing to touch an unverified database.');
    }
    return { enforced: false, host: parseDatabaseHost(env.DATABASE_URL), expected: null };
  }

  const host = parseDatabaseHost(env.DATABASE_URL);
  if (!host) {
    throw new DatabaseGuardError('[db-guard] DATABASE_URL is missing or not a valid URL while EXPECTED_DATABASE_HOST is set. Refusing to continue.');
  }
  if (!expected.includes(host)) {
    throw new DatabaseGuardError(
      `[db-guard] DATABASE_URL host "${host}" does not match EXPECTED_DATABASE_HOST (${expected.join(', ')}). Refusing to continue.`
    );
  }
  return { enforced: true, host, expected };
}

module.exports = { assertExpectedDatabaseHost, parseDatabaseHost, DatabaseGuardError };
