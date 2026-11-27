const test = require('node:test');
const assert = require('node:assert/strict');
const {
  extractAcademicYearToken,
  findAcademicYearForTarget,
} = require('../src/utils/admissionsAcademicYear');

test('extracts a four-digit year from common school intake labels', () => {
  assert.equal(extractAcademicYearToken('2027'), '2027');
  assert.equal(extractAcademicYearToken('2027 Intake'), '2027');
  assert.equal(extractAcademicYearToken('Academic Year 2027/28'), '2027');
  assert.equal(extractAcademicYearToken(''), null);
  assert.equal(extractAcademicYearToken(null), null);
});

test('finds the year that matches the admission target instead of the current year', () => {
  const years = [
    { id: 'year-2026', name: '2026 Intake', is_current: true, start_date: '2026-01-01' },
    { id: 'year-2027', name: '2027 Intake', is_current: false, start_date: '2027-01-01' },
  ];

  assert.equal(findAcademicYearForTarget(years, '2027').id, 'year-2027');
  assert.equal(findAcademicYearForTarget(years, '2026 Intake').id, 'year-2026');
});

test('returns null when the admission target year is not configured', () => {
  const years = [
    { id: 'year-2026', name: '2026 Intake', is_current: true, start_date: '2026-01-01' },
  ];

  assert.equal(findAcademicYearForTarget(years, '2027'), null);
});

test('prefers the current record if duplicate records exist for the target year', () => {
  const years = [
    { id: 'old-2027', name: '2027 Intake', is_current: false, start_date: '2027-01-01' },
    { id: 'current-2027', name: '2027/2028', is_current: true, start_date: '2027-08-01' },
  ];

  assert.equal(findAcademicYearForTarget(years, '2027').id, 'current-2027');
});
