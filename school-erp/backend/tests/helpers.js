const request = require('supertest');
const app = require('../src/index');
const startMigrations = require('../src/utils/runMigrations');

function extractCookie(res, name) {
  const cookie = (res.headers['set-cookie'] || []).find(c => c.startsWith(`${name}=`));
  return cookie ? cookie.split(';')[0].split('=')[1] : null;
}

async function loginAsAdmin() {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email: 'admin@pebblescollege.edu.zm', password: 'Admin@1234' });
  const csrfToken = extractCookie(res, 'csrfToken');
  return { agent, csrfToken, token: res.body.token, user: res.body.user };
}

// Returns the singleton migration promise so test suites can await completion.
// Safe to call multiple times — returns the same promise.
async function waitForMigrations() {
  await startMigrations();
}

module.exports = { app, loginAsAdmin, extractCookie, waitForMigrations };
