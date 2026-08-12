const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');

const FINE_PER_DAY = 2;       // ZMW per day overdue
const REPLACEMENT_FINE = 200; // ZMW for a lost book

router.use(authenticate);

// GET /api/library/summary
router.get('/summary', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        COUNT(*) as total_titles,
        COALESCE(SUM(total_copies),0) as total_copies,
        COALESCE(SUM(available_copies),0) as available_copies
      FROM books WHERE school_id = $1
    `, [req.user.school_id]);

    const loans = await pool.query(`
      SELECT
        COUNT(*) FILTER (WHERE bl.status = 'issued') as issued_count,
        COUNT(*) FILTER (WHERE bl.status = 'issued' AND bl.due_date < CURRENT_DATE) as overdue_count
      FROM book_loans bl
      JOIN books b ON b.id = bl.book_id
      WHERE b.school_id = $1
    `, [req.user.school_id]);

    res.json({ ...result.rows[0], ...loans.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/library/books
router.get('/books', async (req, res) => {
  try {
    const { search } = req.query;
    let query = `SELECT * FROM books WHERE school_id = $1`;
    const params = [req.user.school_id];

    if (search) {
      params.push(`%${search}%`);
      query += ` AND (title ILIKE $${params.length} OR author ILIKE $${params.length} OR isbn ILIKE $${params.length})`;
    }
    query += ` ORDER BY title`;

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/library/books
router.post('/books', authorize('admin', 'super_admin', 'librarian'), async (req, res) => {
  try {
    const { title, author, isbn, category, total_copies } = req.body;
    if (!title) return res.status(400).json({ error: 'Title is required' });
    const copies = parseInt(total_copies) || 1;

    const result = await pool.query(`
      INSERT INTO books (school_id, title, author, isbn, category, total_copies, available_copies)
      VALUES ($1,$2,$3,$4,$5,$6,$6) RETURNING *
    `, [req.user.school_id, title, author, isbn, category, copies]);

    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/library/loans
// ?status=issued | overdue | returned   ?limit=N
router.get('/loans', async (req, res) => {
  try {
    const { status, limit } = req.query;
    let query = `
      SELECT bl.*, b.title as book_title, b.author as book_author,
             s.first_name || ' ' || s.last_name as student_name, s.student_number,
             (bl.status = 'issued' AND bl.due_date < CURRENT_DATE) as is_overdue
      FROM book_loans bl
      JOIN books b ON b.id = bl.book_id
      JOIN students s ON s.id = bl.student_id
      WHERE b.school_id = $1
    `;
    const params = [req.user.school_id];

    if (status === 'issued') {
      query += ` AND bl.status = 'issued'`;
    } else if (status === 'overdue') {
      query += ` AND bl.status = 'issued' AND bl.due_date < CURRENT_DATE`;
    } else if (status === 'returned') {
      query += ` AND bl.status IN ('returned', 'lost')`;
    }

    query += ` ORDER BY bl.issued_date DESC`;

    if (limit) {
      params.push(parseInt(limit));
      query += ` LIMIT $${params.length}`;
    }

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/library/checkout
router.post('/checkout', authorize('admin', 'super_admin', 'librarian'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { book_id, student_id, due_date } = req.body;
    if (!book_id || !student_id || !due_date) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'book_id, student_id and due_date are required' });
    }

    const bookRes = await client.query('SELECT * FROM books WHERE id = $1 AND school_id = $2 FOR UPDATE', [book_id, req.user.school_id]);
    const book = bookRes.rows[0];
    if (!book) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Book not found' }); }
    if (book.available_copies < 1) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'No copies available' }); }

    const loanRes = await client.query(`
      INSERT INTO book_loans (book_id, student_id, due_date, issued_by)
      VALUES ($1,$2,$3,$4) RETURNING *
    `, [book_id, student_id, due_date, req.user.id]);

    await client.query('UPDATE books SET available_copies = available_copies - 1 WHERE id = $1', [book_id]);

    await client.query('COMMIT');
    res.status(201).json(loanRes.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// POST /api/library/checkin/:loanId
// Body: { condition: 'good' | 'damaged' | 'lost' }
router.post('/checkin/:loanId', authorize('admin', 'super_admin', 'librarian'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const condition = ['good', 'damaged', 'lost'].includes(req.body.condition) ? req.body.condition : 'good';

    const loanRes = await client.query(`
      SELECT bl.* FROM book_loans bl JOIN books b ON b.id = bl.book_id
      WHERE bl.id = $1 AND b.school_id = $2 FOR UPDATE OF bl
    `, [req.params.loanId, req.user.school_id]);
    const loan = loanRes.rows[0];
    if (!loan) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Loan not found' }); }
    if (loan.status !== 'issued') { await client.query('ROLLBACK'); return res.status(400).json({ error: 'Book already returned' }); }

    const isLost = condition === 'lost';
    const overdueDays = isLost ? 0 : Math.max(0, Math.floor((new Date() - new Date(loan.due_date)) / 86400000));
    const fine = isLost ? REPLACEMENT_FINE : overdueDays * FINE_PER_DAY;
    const newStatus = isLost ? 'lost' : 'returned';

    const updated = await client.query(`
      UPDATE book_loans
      SET status = $1,
          returned_date = CASE WHEN $2 THEN NULL ELSE CURRENT_DATE END,
          fine_amount = $3,
          returned_condition = $4
      WHERE id = $5 RETURNING *
    `, [newStatus, isLost, fine, condition, req.params.loanId]);

    if (isLost) {
      // Remove the lost copy from the total; available_copies is unaffected
      await client.query('UPDATE books SET total_copies = GREATEST(0, total_copies - 1) WHERE id = $1', [loan.book_id]);
    } else {
      await client.query('UPDATE books SET available_copies = available_copies + 1 WHERE id = $1', [loan.book_id]);
    }

    await client.query('COMMIT');
    res.json(updated.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

module.exports = router;
