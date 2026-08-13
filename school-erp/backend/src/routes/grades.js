const router = require('express').Router();
const path = require('path');
const PDFDocument = require('pdfkit');
const pool = require('../config/database');
const { authenticate, authorize, requireStudentAccess } = require('../middleware/auth');
const { logAudit } = require('../utils/auditLog');

const LOGO_PATH = path.join(__dirname, '..', 'assets', 'logo.png');
const BRAND = { navy: '#0F172A', blue: '#1C4ED8', blueLight: '#EFF6FF', slate: '#475569', muted: '#94A3B8', border: '#E2E8F0', green: '#059669' };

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

    const assessmentCheck = await client.query(`
      SELECT 1 FROM assessments a JOIN classes c ON c.id = a.class_id
      WHERE a.id = $1 AND c.school_id = $2
    `, [assessment_id, req.user.school_id]);
    if (!assessmentCheck.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Assessment not found' });
    }

    // scores: [{ student_id, score, remarks }]
    for (const s of scores) {
      await client.query(`
        INSERT INTO grades (assessment_id, student_id, score, remarks, graded_by)
        VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (assessment_id, student_id) DO UPDATE SET score=$3, remarks=$4, graded_at=NOW()
      `, [assessment_id, s.student_id, s.score, s.remarks || null, req.user.id]);
    }
    await client.query('COMMIT');
    logAudit(req, {
      action: 'update', entityType: 'assessment_scores', entityId: assessment_id,
      entityLabel: `${scores.length} score(s) submitted`,
      after: { scores },
    });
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
      SELECT s.first_name, s.last_name, s.student_number, s.photo_url, s.date_of_birth, s.gender,
             sc.name as school_name, sc.address as school_address,
             gl.name as grade_name, c.name as class_name,
             t.name as term_name, t.start_date as term_start, t.end_date as term_end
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
    const overall = subjects.filter(s => s.average !== null).map(s => s.average);
    const overallAvg = overall.length ? Math.round(overall.reduce((a, b) => a + b, 0) / overall.length * 10) / 10 : null;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="report-card-${student.student_number}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    doc.pipe(res);

    const pageW = doc.page.width;
    const marginX = 50;
    const contentW = pageW - marginX * 2;

    // ── Header banner ──────────────────────────────────
    const bannerH = 110;
    doc.rect(0, 0, pageW, bannerH).fill(BRAND.navy);
    // White badge behind the logo so it reads on the dark banner regardless of the logo's own colors.
    doc.circle(marginX + 28, bannerH / 2, 28).fill('#FFFFFF');
    try { doc.image(LOGO_PATH, marginX + 4, bannerH / 2 - 24, { width: 48, height: 48 }); } catch { /* logo optional */ }

    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(18).text(student.school_name, marginX + 68, 30, { width: contentW - 68 });
    if (student.school_address) {
      doc.font('Helvetica').fontSize(9).fillColor('#FFFFFF', 0.7).text(student.school_address, marginX + 68, 52, { width: contentW - 68 });
    }
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#93C5FD').text('STUDENT REPORT CARD', marginX + 68, 72);

    doc.y = bannerH + 30;

    // ── Student info box ────────────────────────────────
    const infoY = doc.y;
    const infoH = 70;
    doc.roundedRect(marginX, infoY, contentW, infoH, 8).fillAndStroke(BRAND.blueLight, BRAND.border);

    const field = (label, value, x, y, w) => {
      doc.font('Helvetica').fontSize(8).fillColor(BRAND.muted).text(label.toUpperCase(), x, y, { width: w, characterSpacing: 0.5 });
      doc.font('Helvetica-Bold').fontSize(11).fillColor(BRAND.navy).text(value || '—', x, y + 12, { width: w });
    };
    const col1 = marginX + 16, col2 = marginX + contentW / 2 + 8;
    field('Student Name', `${student.first_name} ${student.last_name}`, col1, infoY + 12, contentW / 2 - 24);
    field('Student Number', student.student_number, col2, infoY + 12, contentW / 2 - 24);
    field('Class / Grade', `${student.class_name || '—'} · ${student.grade_name || '—'}`, col1, infoY + 40, contentW / 2 - 24);
    const termLabel = student.term_name
      ? (student.term_start && student.term_end
          ? `${student.term_name}  (${new Date(student.term_start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${new Date(student.term_end).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })})`
          : student.term_name)
      : '—';
    field('Term', termLabel, col2, infoY + 40, contentW / 2 - 24);

    doc.y = infoY + infoH + 24;

    // ── Subject performance table ───────────────────────
    if (subjects.length === 0) {
      doc.font('Helvetica').fontSize(11).fillColor(BRAND.muted).text('No grades recorded yet.', marginX, doc.y);
    } else {
      const colX = [marginX + 12, marginX + 250, marginX + 340, marginX + 430];
      const colW = [230, 80, 80, 80];
      const rowH = 26;
      let y = doc.y;

      doc.rect(marginX, y, contentW, rowH).fill(BRAND.navy);
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#FFFFFF');
      doc.text('SUBJECT', colX[0], y + 9, { width: colW[0] });
      doc.text('ASSESSMENTS', colX[1], y + 9, { width: colW[1] });
      doc.text('AVERAGE', colX[2], y + 9, { width: colW[2] });
      doc.text('GRADE', colX[3], y + 9, { width: colW[3] });
      y += rowH;

      subjects.forEach((sub, i) => {
        if (i % 2 === 1) doc.rect(marginX, y, contentW, rowH).fill('#F8FAFC');
        doc.font('Helvetica').fontSize(10).fillColor(BRAND.navy);
        doc.text(sub.subject, colX[0], y + 8, { width: colW[0] });
        doc.fillColor(BRAND.slate).text(String(sub.assessments.length), colX[1], y + 8, { width: colW[1] });
        doc.text(sub.average !== null ? `${sub.average}%` : '—', colX[2], y + 8, { width: colW[2] });
        const gradeColor = !sub.letter_grade ? BRAND.muted : sub.letter_grade.startsWith('A') ? BRAND.green : sub.letter_grade === 'F' ? '#DC2626' : BRAND.blue;
        doc.font('Helvetica-Bold').fillColor(gradeColor).text(sub.letter_grade || '—', colX[3], y + 8, { width: colW[3] });
        y += rowH;
      });
      doc.moveTo(marginX, y).lineTo(marginX + contentW, y).strokeColor(BRAND.border).stroke();
      doc.y = y + 20;

      // ── Overall average summary ────────────────────────
      const summaryH = 54;
      const sy = doc.y;
      doc.roundedRect(marginX, sy, contentW, summaryH, 8).fill(BRAND.navy);
      doc.font('Helvetica').fontSize(9).fillColor('#FFFFFF', 0.6).text('OVERALL AVERAGE', marginX + 20, sy + 14);
      doc.font('Helvetica-Bold').fontSize(22).fillColor('#FFFFFF').text(overallAvg !== null ? `${overallAvg}%` : '—', marginX + 20, sy + 26);
      if (overallAvg !== null) {
        const letter = getLetterGrade(overallAvg);
        const badgeW = 60;
        doc.roundedRect(marginX + contentW - badgeW - 20, sy + 14, badgeW, summaryH - 28, 6).fill('#FFFFFF');
        doc.font('Helvetica-Bold').fontSize(18).fillColor(BRAND.navy).text(letter, marginX + contentW - badgeW - 20, sy + 22, { width: badgeW, align: 'center' });
      }
      doc.y = sy + summaryH + 20;
    }

    // ── Footer ──────────────────────────────────────────
    const footerY = doc.page.height - 50;
    doc.moveTo(marginX, footerY).lineTo(marginX + contentW, footerY).strokeColor(BRAND.border).stroke();
    doc.font('Helvetica').fontSize(8).fillColor(BRAND.muted)
      .text(`Generated on ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })} · System-generated document`, marginX, footerY + 10, { width: contentW, align: 'center' });

    doc.end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
