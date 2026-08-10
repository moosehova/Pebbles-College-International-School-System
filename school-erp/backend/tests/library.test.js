const { loginAsAdmin } = require('./helpers');
const pool = require('../src/config/database');

afterAll(async () => { await pool.end(); });

describe('library', () => {
  test('checkout decrements available copies and check-in restores them', async () => {
    const { agent, csrfToken } = await loginAsAdmin();

    const book = await agent
      .post('/api/library/books')
      .set('X-CSRF-Token', csrfToken)
      .send({ title: 'Test Driven Development', author: 'Kent Beck', total_copies: 2 });
    expect(book.status).toBe(201);
    expect(book.body.available_copies).toBe(2);

    const student = await agent
      .post('/api/students')
      .set('X-CSRF-Token', csrfToken)
      .send({ first_name: 'Library', last_name: 'Tester' });

    const dueDate = new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0];
    const checkout = await agent
      .post('/api/library/checkout')
      .set('X-CSRF-Token', csrfToken)
      .send({ book_id: book.body.id, student_id: student.body.id, due_date: dueDate });
    expect(checkout.status).toBe(201);
    expect(checkout.body.status).toBe('issued');

    const afterCheckout = await agent.get('/api/library/books').query({ search: 'Test Driven Development' });
    expect(afterCheckout.body[0].available_copies).toBe(1);

    const checkin = await agent
      .post(`/api/library/checkin/${checkout.body.id}`)
      .set('X-CSRF-Token', csrfToken)
      .send();
    expect(checkin.status).toBe(200);
    expect(checkin.body.status).toBe('returned');
    expect(parseFloat(checkin.body.fine_amount)).toBe(0);

    const afterCheckin = await agent.get('/api/library/books').query({ search: 'Test Driven Development' });
    expect(afterCheckin.body[0].available_copies).toBe(2);
  });

  test('cannot check out a book with no copies available', async () => {
    const { agent, csrfToken } = await loginAsAdmin();

    const book = await agent
      .post('/api/library/books')
      .set('X-CSRF-Token', csrfToken)
      .send({ title: 'Rare Book', total_copies: 1 });

    const student1 = await agent.post('/api/students').set('X-CSRF-Token', csrfToken).send({ first_name: 'A', last_name: 'One' });
    const student2 = await agent.post('/api/students').set('X-CSRF-Token', csrfToken).send({ first_name: 'B', last_name: 'Two' });
    const dueDate = new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0];

    const first = await agent.post('/api/library/checkout').set('X-CSRF-Token', csrfToken).send({ book_id: book.body.id, student_id: student1.body.id, due_date: dueDate });
    expect(first.status).toBe(201);

    const second = await agent.post('/api/library/checkout').set('X-CSRF-Token', csrfToken).send({ book_id: book.body.id, student_id: student2.body.id, due_date: dueDate });
    expect(second.status).toBe(400);
    expect(second.body.error).toMatch(/no copies available/i);
  });
});
