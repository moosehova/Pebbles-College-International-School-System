const test = require('node:test');
const assert = require('node:assert/strict');
const { isValidAssessmentTime } = require('../src/utils/assessmentBooking');

test('accepts valid 24-hour assessment times', () => {
  for (const value of ['00:00', '08:30', '12:00', '17:45', '23:59']) {
    assert.equal(isValidAssessmentTime(value), true, `expected ${value} to be accepted`);
  }
});

test('rejects malformed and out-of-range assessment times', () => {
  for (const value of ['', '9:00', '12:00 PM', '24:00', '12:60', '25:10', 'noon', null, undefined, 1200]) {
    assert.equal(isValidAssessmentTime(value), false, `expected ${String(value)} to be rejected`);
  }
});
