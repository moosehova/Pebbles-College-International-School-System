// Runtime startup switches.
//
// RUNTIME_MIGRATIONS=off disables EVERY database write that the application
// performs on its own at startup / cold start: the schema migration runner and
// the public-holiday seeding. Default (unset) keeps the legacy behaviour.
// Anything other than clearly "on" or "off" is a configuration error.
const { parseBooleanFlag } = require('./cors');

function runtimeMigrationsEnabled(env = process.env) {
  return parseBooleanFlag('RUNTIME_MIGRATIONS', env.RUNTIME_MIGRATIONS, true);
}

module.exports = { runtimeMigrationsEnabled };
