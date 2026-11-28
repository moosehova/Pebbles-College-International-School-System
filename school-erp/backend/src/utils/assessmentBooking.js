const ASSESSMENT_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

function isValidAssessmentTime(value) {
  return typeof value === 'string' && ASSESSMENT_TIME_PATTERN.test(value)
}

module.exports = { ASSESSMENT_TIME_PATTERN, isValidAssessmentTime }
