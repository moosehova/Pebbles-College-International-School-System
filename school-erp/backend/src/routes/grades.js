const router = require('express').Router();
const PDFDocument = require('pdfkit');
const pool = require('../config/database');
const { authenticate, authorize, requireStudentAccess } = require('../middleware/auth');

router.use(authenticate);

const getLetterGrade = (percent) => {
  if (percent >= 90) return 'A+';
  if (percent >= 80) return 'A';
  if (percent >= 75) return 'B+';
  if (percent >= 70) return 'B';
  if (percent >= 65) return 'C+';
  if (percent >= 55) return 'C';
  if (percent >= 50) return 'D';
  return 'F';
};

// GET /api/grades/assessments?class_id=&subject_id=&term_id= — all filters optional
router.get('/assessments', async (req, res) => {
  try {
    const { class_id, subject_id, term_id } = req.query;
    const result = await pool.query(`
      SELECT a.*, s.name as subject_name, c.name as class_name,
             st.first_name || ' ' || st.last_name as teacher_name,
             COUNT(g.id) as graded_count,
             (SELECT COUNT(*) FROM enrollments e WHERE e.class_id = a.class_id) as total_students,
             ROUND(AVG(g.score * 100.0 / a.max_score), 1) as avg_pct,
             ROUND(MAX(g.score * 100.0 / a.max_score), 1) as highest_pct,
             ROUND(MIN(g.score * 100.0 / a.max_score), 1) as lowest_pct
      FROM assessments a
      JOIN subjects s ON s.id = a.subject_id
      JOIN classes c ON c.id = a.class_id
      LEFT JOIN staff st ON st.id = a.staff_id
      LEFT JOIN grades g ON g.assessment_id = a.id
      WHERE c.school_id = $1
        AND ($2::uuid IS NULL OR a.class_id = $2)
        AND ($3::uuid IS NULL OR a.subject_id = $3)
        AND ($4::uuid IS NULL OR a.term_id = $4)
      GROUP BY a.id, s.name, c.name, st.first_name, st.last_name
      ORDER BY a.date DESC
    `, [req.user.school_id, class_id || null, subject_id || null, term_id || null]);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/grades/assessments — create assessment
router.post('/assessments', authorize('admin','teacher'), async (req, res) => {
  try {
    const { class_id, subject_id, term_id, title, type, max_score, weight, date } = req.body;
    const staffRes = await pool.query('SELECT id FROM staff WHERE user_id = $1', [req.user.id]);
    const staff_id = staffRes.rows[0]?.id;

    const result = await pool.query(`
      INSERT INTO assessments (class_id, subject_id, staff_id, term_id, title, type, max_score, weight, date)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *
    `, [class_id, subject_id, staff_id, term_id, title, type, max_score, weight || 100, date]);
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/grades/assessments/:id/scores — get all student scores for an assessment
router.get('/assessments/:id/scores', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT s.id as student_id, s.first_name, s.last_name, s.student_number,
             g.id as grade_id, g.score, g.remarks
      FROM assessments a
      JOIN classes c ON c.id = a.class_id
      JOIN enrollments e ON e.class_id = c.id
      JOIN students s ON s.id = e.student_id
      LEFT JOIN grades g ON g.assessment_id = a.id AND g.student_id = s.id
      WHERE a.id = $1
      ORDER BY s.last_name
    `, [req.params.id]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/grades/bulk — submit scores for an assessment
router.post('/bulk', authorize('admin','teacher'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { assessment_id, scores } = req.body;
    // scores: [{ student_id, score, remarks }]
    for (const s of scores) {
      await client.query(`
        INSERT INTO grades (assessment_id, student_id, score, remarks, graded_by)
        VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (assessment_id, student_id) DO UPDATE SET score=$3, remarks=$4, graded_at=NOW()
      `, [assessment_id, s.student_id, s.score, s.remarks || null, req.user.id]);
    }
    await client.query('COMMIT');
    res.json({ message: 'Scores saved' });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

async function getReportCard(studentId, termId) {
  const result = await pool.query(`
    SELECT sub.name as subject, a.title, a.type, a.max_score, a.weight,
           g.score,
           ROUND(g.score * 100.0 / a.max_score, 1) as percentage
    FROM grades g
    JOIN assessments a ON a.id = g.assessment_id
    JOIN subjects sub ON sub.id = a.subject_id
    WHERE g.student_id = $1
      AND ($2::uuid IS NULL OR a.term_id = $2)
    ORDER BY sub.name, a.date
  `, [studentId, termId || null]);

  const bySubject = {};
  for (const row of result.rows) {
    if (!bySubject[row.subject]) bySubject[row.subject] = { subject: row.subject, assessments: [], average: 0 };
    bySubject[row.subject].assessments.push(row);
  }
  for (const sub of Object.values(bySubject)) {
    const scores = sub.assessments.filter(a => a.percentage !== null).map(a => parseFloat(a.percentage));
    sub.average = scores.length ? Math.round(scores.reduce((a,b)=>a+b,0)/scores.length*10)/10 : null;
    sub.letter_grade = sub.average ? getLetterGrade(sub.average) : null;
  }
  return Object.values(bySubject);
}

// GET /api/grades/student/:id?term_id= — student report card data
router.get('/student/:id', requireStudentAccess(), async (req, res) => {
  try {
    res.json(await getReportCard(req.params.id, req.query.term_id));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/grades/student/:id/report-card.pdf?term_id=
router.get('/student/:id/report-card.pdf', requireStudentAccess(), async (req, res) => {
  try {
    const studentRes = await pool.query(`
      SELECT s.first_name, s.last_name, s.student_number, sc.name as school_name,
             gl.name as grade_name, c.name as class_name, t.name as term_name
      FROM students s
      JOIN schools sc ON sc.id = s.school_id
      LEFT JOIN enrollments e ON e.student_id = s.id
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN grade_levels gl ON gl.id = c.grade_level_id
      LEFT JOIN terms t ON t.id = COALESCE($2::uuid, e.term_id)
      WHERE s.id = $1 AND s.school_id = $3
      LIMIT 1
    `, [req.params.id, req.query.term_id || null, req.user.school_id]);
    const student = studentRes.rows[0];
    if (!student) return res.status(404).json({ error: 'Student not found' });

    const subjects = await getReportCard(req.params.id, req.query.term_id);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="report-card-${student.student_number}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    doc.pipe(res);

    doc.fontSize(18).font('Helvetica-Bold').fillColor('#0F172A').text(student.school_name, { align: 'center' });
    doc.fontSize(13).font('Helvetica-Bold').fillColor('#1C4ED8').text('Student Report Card', { align: 'center' });
    doc.moveDown(1);

    doc.font('Helvetica').fontSize(11).fillColor('#475569');
    doc.text(`Student: ${student.first_name} ${student.last_name}  (${student.student_number})`);
    doc.text(`Class: ${student.class_name || '—'}  ·  Grade: ${student.grade_name || '—'}  ·  Term: ${student.term_name || '—'}`);
    doc.moveDown(1);

    if (subjects.length === 0) {
      doc.font('Helvetica').fontSize(11).fillColor('#94A3B8').text('No grades recorded yet.');
    } else {
      const colX = [50, 260, 340, 420, 500];
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F172A');
      doc.text('Subject', colX[0], doc.y, { width: 200 });
      doc.text('Assessments', colX[1], doc.y - doc.currentLineHeight(), { width: 70 });
      doc.text('Average', colX[2], doc.y - doc.currentLineHeight(), { width: 70 });
      doc.text('Grade', colX[3], doc.y - doc.currentLineHeight(), { width: 70 });
      doc.moveDown(0.5);
      doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor('#E2E8F0').stroke();
      doc.moveDown(0.5);

      for (const sub of subjects) {
        const y = doc.y;
        doc.font('Helvetica').fontSize(10).fillColor('#0F172A').text(sub.subject, colX[0], y, { width: 200 });
        doc.text(String(sub.assessments.length), colX[1], y, { width: 70 });
        doc.text(sub.average !== null ? `${sub.average}%` : '—', colX[2], y, { width: 70 });
        doc.font('Helvetica-Bold').text(sub.letter_grade || '—', colX[3], y, { width: 70 });
        doc.moveDown(0.6);
      }

      const overall = subjects.filter(s => s.average !== null).map(s => s.average);
      const overallAvg = overall.length ? Math.round(overall.reduce((a, b) => a + b, 0) / overall.length * 10) / 10 : null;
      doc.moveDown(1);
      doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor('#E2E8F0').stroke();
      doc.moveDown(0.5);
      doc.font('Helvetica-Bold').fontSize(12).fillColor('#1C4ED8').text(`Overall Average: ${overallAvg !== null ? overallAvg + '%' : '—'}  (${overallAvg !== null ? getLetterGrade(overallAvg) : '—'})`);
    }

    doc.moveDown(2);
    doc.font('Helvetica').fontSize(9).fillColor('#94A3B8').text('This is a system-generated report card.', { align: 'center' });

    doc.end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
