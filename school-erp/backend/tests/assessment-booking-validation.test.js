const { isValidAssessmentTime } = require('../src/utils/assessmentBooking');

describe('assessment booking time validation', () => {
  test.each(['00:00', '08:30', '12:00', '17:45', '23:59'])(
    'accepts a valid 24-hour time: %s',
    value => {
      expect(isValidAssessmentTime(value)).toBe(true);
    }
  );

  test.each(['', '9:00', '12:00 PM', '24:00', '12:60', '25:10', 'noon', null, undefined, 1200])(
    'rejects an invalid assessment time: %s',
    value => {
      expect(isValidAssessmentTime(value)).toBe(false);
    }
  );
});
