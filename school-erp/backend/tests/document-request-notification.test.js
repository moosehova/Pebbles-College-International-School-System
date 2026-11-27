const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDocumentRequestNotification } = require('../src/utils/documentRequestNotification');

test('builds one combined email containing all selected document requests', () => {
  const notification = buildDocumentRequestNotification(
    { first_name: 'Moose', last_name: 'Chitoti' },
    [
      { doc_type: 'birth_certificate', note: 'Clear, certified copy' },
      { doc_type: 'passport' },
      { doc_type: 'school_report' },
      { doc_type: 'immunization_record' },
    ]
  );

  assert.match(notification.subject, /4/);
  assert.equal(notification.ctaLabel, 'Upload requested documents');
  assert.equal(
    notification.paragraphs.filter(paragraph => /^\d+\./.test(paragraph)).length,
    4
  );
  assert.ok(notification.paragraphs.some(paragraph => paragraph.includes('1. Birth Certificate')));
  assert.equal(notification.paragraphs.filter(paragraph => paragraph === 'School instructions: Clear, certified copy').length, 1);
  assert.ok(notification.paragraphs.some(paragraph => paragraph.includes('Passport')));
  assert.ok(notification.paragraphs.some(paragraph => paragraph.includes('Previous School Report')));
  assert.ok(notification.paragraphs.some(paragraph => paragraph.includes('Immunization / Vaccination Record')));
});

test('builds a single-item email when only one document is selected', () => {
  const notification = buildDocumentRequestNotification(
    { first_name: 'Alex', last_name: 'Test' },
    [{ doc_type: 'other' }]
  );

  assert.match(notification.subject, /1/);
  assert.equal(notification.paragraphs.filter(paragraph => /^\d+\./.test(paragraph)).length, 1);
});

test('returns no email payload for an empty request batch', () => {
  assert.equal(buildDocumentRequestNotification({ first_name: 'Alex' }, []), null);
});
