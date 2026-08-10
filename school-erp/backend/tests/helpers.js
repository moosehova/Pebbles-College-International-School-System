const request = require('supertest');
const app = require('../src/index');

function extractCookie(res, name) {
  const cookie = (res.headers['set-cookie'] || []).find(c => c.startsWith(`${name}=`));
  return cookie ? cookie.split(';')[0].split('=')[1] : null;
}

async function loginAsAdmin() {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email: 'admin@pebblescollege.edu.zm', password: 'Admin@1234' });
  const csrfToken = extractCookie(res, 'csrfToken');
  return { agent, csrfToken, user: res.body.user };
}

module.exports = { app, loginAsAdmin, extractCookie };
