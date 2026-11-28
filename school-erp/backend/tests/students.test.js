const { app, loginAsAdmin } = require('./helpers');
const pool = require('../src/config/database');

afterAll(async () => { await pool.end(); });

describe('students', () => {
  test('admin can enrol a student and fetch it back', async () => {
    const { agent, csrfToken } = await loginAsAdmin();

    const createRes = await agent
      .post('/api/students')
      .set('X-CSRF-Token', csrfToken)
      .send({ first_name: 'Test', last_name: 'Student', gender: 'female' });
    expect(createRes.status).toBe(201);
    expect(createRes.body.student_number).toMatch(/^STU-\d{4}-\d{4}$/);

    const getRes = await agent.get(`/api/students/${createRes.body.id}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.first_name).toBe('Test');
  });

  test('concurrent student creation via POST /api/students produces unique student_numbers', async () => {
    const { agent, csrfToken } = await loginAsAdmin();

    const [r1, r2] = await Promise.all([
      agent
        .post('/api/students')
        .set('X-CSRF-Token', csrfToken)
        .send({ first_name: 'ConcurrentA', last_name: 'SeqTest', gender: 'male' }),
      agent
        .post('/api/students')
        .set('X-CSRF-Token', csrfToken)
        .send({ first_name: 'ConcurrentB', last_name: 'SeqTest', gender: 'female' }),
    ]);

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r1.body.student_number).toMatch(/^STU-\d{4}-\d{4}$/);
    expect(r2.body.student_number).toMatch(/^STU-\d{4}-\d{4}$/);
    expect(r1.body.student_number).not.toBe(r2.body.student_number);
  });

  test('an unrelated parent cannot read another family\'s student record', async () => {
    const { agent: adminAgent, csrfToken } = await loginAsAdmin();
    const student = await adminAgent
      .post('/api/students')
      .set('X-CSRF-Token', csrfToken)
      .send({ first_name: 'Private', last_name: 'Record' });

    const parentEmail = `parent-${Date.now()}@pebblescollege.edu.zm`;
    const registerRes = await adminAgent
      .post('/api/auth/register-user')
      .set('X-CSRF-Token', csrfToken)
      .send({ email: parentEmail, password: 'ParentPass123', role: 'parent' });
    expect(registerRes.status).toBe(201);

    const request = require('supertest');
    const parentAgent = request.agent(app);
    const loginRes = await parentAgent.post('/api/auth/login').send({ email: parentEmail, password: 'ParentPass123' });
    expect(loginRes.status).toBe(200);

    const blockedRes = await parentAgent.get(`/api/students/${student.body.id}`);
    expect(blockedRes.status).toBe(403);
  });
});
