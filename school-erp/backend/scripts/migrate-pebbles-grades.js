// Migrates grade_levels from Grade 1-12 → ELC + Year 1-7.
// Strategy: rename in place (IDs preserved) so all FK chains are untouched.
//   • Grade 1-7 → Year 1-7  (just a name change, no data moves)
//   • Grade 8-12 classes get their grade_level_id updated to Year 3-7
//     and are renamed "Year 7B", "Year 6B", … to show as a second section
//   • ELC grade level + class added if missing
//   • CSRF Test Grade removed (classes updated first to avoid FK violation)
// Run: node scripts/migrate-pebbles-grades.js
require('dotenv').config();
const pool = require('../src/config/database');

const SCHOOL = '11111111-1111-1111-1111-111111111111';

async function main() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // ── 1. Rename Grade 1-7 → Year 1-7 in place ──────────────────────────
    // If Year N already exists (e.g. the seed already ran with the new names),
    // merge Grade N's classes/fees into Year N and delete Grade N instead of
    // doing a simple rename that would create a duplicate.
    const gradeRenames = [
      ['Grade 1', 'Year 1', 0],
      ['Grade 2', 'Year 2', 1],
      ['Grade 3', 'Year 3', 2],
      ['Grade 4', 'Year 4', 3],
      ['Grade 5', 'Year 5', 4],
      ['Grade 6', 'Year 6', 5],
      ['Grade 7', 'Year 7', 6],
    ];
    for (const [oldName, newName, sortOrder] of gradeRenames) {
      const srcRes = await client.query(
        'SELECT id FROM grade_levels WHERE school_id=$1 AND name=$2', [SCHOOL, oldName]
      );
      const tgtRes = await client.query(
        'SELECT id FROM grade_levels WHERE school_id=$1 AND name=$2', [SCHOOL, newName]
      );
      if (!srcRes.rows[0]) {
        // Grade N doesn't exist — already migrated or never existed
        if (tgtRes.rows[0]) {
          await client.query('UPDATE grade_levels SET sort_order=$1 WHERE id=$2', [sortOrder, tgtRes.rows[0].id]);
        }
        continue;
      }
      const srcId = srcRes.rows[0].id;
      if (tgtRes.rows[0]) {
        // Both Grade N and Year N exist — merge Grade N into Year N then delete it
        const tgtId = tgtRes.rows[0].id;
        await client.query(
          'UPDATE classes SET grade_level_id=$1 WHERE grade_level_id=$2 AND school_id=$3',
          [tgtId, srcId, SCHOOL]
        );
        await client.query(
          'UPDATE fee_structures SET grade_level_id=$1 WHERE grade_level_id=$2',
          [tgtId, srcId]
        );
        await client.query('DELETE FROM grade_levels WHERE id=$1', [srcId]);
        await client.query('UPDATE grade_levels SET sort_order=$1 WHERE id=$2', [sortOrder, tgtId]);
        console.log(`[migrate] ${oldName} merged into existing ${newName}`);
      } else {
        // Only Grade N exists — simple rename
        await client.query(
          'UPDATE grade_levels SET name=$1, sort_order=$2 WHERE id=$3',
          [newName, sortOrder, srcId]
        );
        console.log(`[migrate] ${oldName} → ${newName}`);
      }
    }

    // ── 2. Add ELC grade level (sort_order -1, appears first) ─────────────
    let elcId;
    const elcCheck = await client.query(
      'SELECT id FROM grade_levels WHERE school_id=$1 AND name=$2', [SCHOOL, 'ELC']
    );
    if (elcCheck.rows[0]) {
      elcId = elcCheck.rows[0].id;
      await client.query('UPDATE grade_levels SET sort_order=-1 WHERE id=$1', [elcId]);
      console.log('[migrate] ELC already exists');
    } else {
      const r = await client.query(
        'INSERT INTO grade_levels (school_id, name, sort_order) VALUES ($1,$2,-1) RETURNING id',
        [SCHOOL, 'ELC']
      );
      elcId = r.rows[0].id;
      console.log('[migrate] Created ELC grade level');
    }

    // ── 3. Rename Year 1-7 classes: "1A" → "Year 1A", etc. ───────────────
    // We rename every class in those grade levels to the new naming.
    // Multiple classes in the same grade (duplicates from old seeds) all get
    // the same logical name — that's fine, they have no active students.
    const classRenames = [
      ['Year 1', 'Year 1A'],
      ['Year 2', 'Year 2A'],
      ['Year 3', 'Year 3A'],
      ['Year 4', 'Year 4A'],
      ['Year 5', 'Year 5A'],
      ['Year 6', 'Year 6A'],
      ['Year 7', 'Year 7A'],
    ];
    for (const [gradeName, newClassName] of classRenames) {
      await client.query(
        `UPDATE classes SET name=$1
         WHERE grade_level_id=(SELECT id FROM grade_levels WHERE school_id=$2 AND name=$3)
           AND school_id=$2`,
        [newClassName, SCHOOL, gradeName]
      );
      console.log(`[migrate] Classes in ${gradeName} → "${newClassName}"`);
    }

    // ── 4. Merge Grade 8-12 into Year 3-7 ────────────────────────────────
    // Move classes (and their enrollment history) by updating grade_level_id.
    // The class in the old grade_level is renamed to "Year NB".
    const mergeMap = [
      ['Grade 8',  'Year 7', 'Year 7B'],
      ['Grade 9',  'Year 6', 'Year 6B'],
      ['Grade 10', 'Year 5', 'Year 5B'],
      ['Grade 11', 'Year 4', 'Year 4B'],
      ['Grade 12', 'Year 3', 'Year 3B'],
    ];
    for (const [srcGrade, destGrade, newClassName] of mergeMap) {
      const srcRes = await client.query(
        'SELECT id FROM grade_levels WHERE school_id=$1 AND name=$2', [SCHOOL, srcGrade]
      );
      if (!srcRes.rows[0]) { console.log(`[migrate] ${srcGrade} not found — skipping`); continue; }
      const srcId = srcRes.rows[0].id;

      const destRes = await client.query(
        'SELECT id FROM grade_levels WHERE school_id=$1 AND name=$2', [SCHOOL, destGrade]
      );
      if (!destRes.rows[0]) { console.log(`[migrate] target ${destGrade} not found — skipping`); continue; }
      const destId = destRes.rows[0].id;

      // Rename all classes in the old grade to the new name and move them
      await client.query(
        'UPDATE classes SET grade_level_id=$1, name=$2 WHERE grade_level_id=$3 AND school_id=$4',
        [destId, newClassName, srcId, SCHOOL]
      );

      // Move any fee structures referencing the old grade level to the new one
      await client.query(
        'UPDATE fee_structures SET grade_level_id=$1 WHERE grade_level_id=$2',
        [destId, srcId]
      );

      // Old grade level now has no classes or fee structures — safe to delete
      await client.query('DELETE FROM grade_levels WHERE id=$1', [srcId]);
      console.log(`[migrate] ${srcGrade} → ${destGrade} (classes renamed to "${newClassName}")`);
    }

    // ── 5. Create ELC class if missing ────────────────────────────────────
    const elcClassCheck = await client.query(
      'SELECT 1 FROM classes WHERE school_id=$1 AND grade_level_id=$2', [SCHOOL, elcId]
    );
    if (!elcClassCheck.rows[0]) {
      const ayRes = await client.query(
        'SELECT id FROM academic_years WHERE school_id=$1 ORDER BY name DESC LIMIT 1', [SCHOOL]
      );
      await client.query(
        'INSERT INTO classes (school_id, grade_level_id, name, academic_year_id) VALUES ($1,$2,$3,$4)',
        [SCHOOL, elcId, 'ELC', ayRes.rows[0]?.id]
      );
      console.log('[migrate] Created ELC class');
    }

    // ── 6. Remove CSRF Test Grade ─────────────────────────────────────────
    const csrfRes = await client.query(
      "SELECT id FROM grade_levels WHERE school_id=$1 AND name='CSRF Test Grade'", [SCHOOL]
    );
    if (csrfRes.rows[0]) {
      const csrfId = csrfRes.rows[0].id;
      // Move any classes/fee_structures under it so there's no FK orphan
      await client.query(
        'UPDATE classes SET grade_level_id=$1 WHERE grade_level_id=$2 AND school_id=$3',
        [elcId, csrfId, SCHOOL]
      );
      await client.query(
        'UPDATE fee_structures SET grade_level_id=$1 WHERE grade_level_id=$2',
        [elcId, csrfId]
      );
      await client.query('DELETE FROM grade_levels WHERE id=$1', [csrfId]);
      console.log('[migrate] Removed CSRF Test Grade');
    }

    // ── 7. Simplify all class names to match their grade level name ──────
    // Renames "Year 1A", "Year 1B", "2A", "1A", etc. → "Year 1", "Year 2", etc.
    // Also handles ELC. Idempotent: if name already matches, 0 rows updated.
    const simplify = await client.query(`
      UPDATE classes c
      SET name = gl.name
      FROM grade_levels gl
      WHERE c.grade_level_id = gl.id
        AND c.school_id = $1
        AND gl.school_id = $1
        AND c.name <> gl.name
    `, [SCHOOL]);
    if (simplify.rowCount) console.log(`[migrate] Simplified ${simplify.rowCount} class name(s) to match grade level`);

    // ── 8. Fix admissions grade_applied text ──────────────────────────────
    // Maps old "Grade N" text to the new "Year N" / "ELC" naming.
    // Idempotent — WHERE clause never matches if already updated.
    const admissionsMap = [
      ['Grade 1',  'Year 1'],
      ['Grade 2',  'Year 2'],
      ['Grade 3',  'Year 3'],
      ['Grade 4',  'Year 4'],
      ['Grade 5',  'Year 5'],
      ['Grade 6',  'Year 6'],
      ['Grade 7',  'Year 7'],
      ['Grade 8',  'Year 7'],
      ['Grade 9',  'Year 6'],
      ['Grade 10', 'Year 5'],
      ['Grade 11', 'Year 4'],
      ['Grade 12', 'Year 3'],
    ];
    let admFixed = 0;
    for (const [old, next] of admissionsMap) {
      const r = await client.query(
        'UPDATE admissions SET grade_applied=$1 WHERE school_id=$2 AND grade_applied=$3',
        [next, SCHOOL, old]
      );
      admFixed += r.rowCount;
    }
    if (admFixed) console.log(`[migrate] Fixed ${admFixed} admissions grade_applied value(s)`);

    await client.query('COMMIT');

    // ── Verify ────────────────────────────────────────────────────────────
    const result = await client.query(`
      SELECT gl.name as grade,
             COUNT(DISTINCT c.id) as class_count,
             COALESCE((
               SELECT COUNT(*) FROM enrollments e
               JOIN classes c2 ON c2.id=e.class_id
               WHERE c2.grade_level_id=gl.id AND e.status='active'
             ),0) as active_students
      FROM grade_levels gl
      LEFT JOIN classes c ON c.grade_level_id=gl.id AND c.school_id=$1
      WHERE gl.school_id=$1
      GROUP BY gl.id, gl.name, gl.sort_order
      ORDER BY gl.sort_order
    `, [SCHOOL]);

    console.log('\n=== Final grade structure ===');
    result.rows.forEach(r =>
      console.log(`  ${r.grade.padEnd(8)} | ${r.class_count} class(es) | ${r.active_students} active students`)
    );
    console.log('\n[migrate] Done.');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[migrate] ROLLED BACK:', err.message);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(() => process.exit(1));
