function documentLabel(docType) {
  const labels = {
    birth_certificate: 'Birth Certificate',
    passport: 'Passport',
    national_id: 'National ID',
    school_report: 'Previous School Report',
    immunization_record: 'Immunization / Vaccination Record',
    guardian_id: 'Parent or Guardian ID',
    utility_bill: 'Proof of Address',
    recommendation_letter: 'Recommendation Letter',
    other: 'Other Supporting Document',
  };
  return labels[docType] || String(docType || 'Supporting Document').replace(/_/g, ' ');
}

function buildDocumentRequestNotification(admission, requests, generalNote = '') {
  const items = [...(requests || [])]
    .filter(request => request?.doc_type)
    .map(request => ({
      label: documentLabel(request.doc_type),
      note: String(request.note || '').trim(),
    }));

  if (!items.length) return null;

  const childName = `${admission?.first_name || 'your child'} ${admission?.last_name || ''}`.trim();
  const paragraphs = [
    `The admissions team has requested the following supporting documents for ${childName}:`,
    ...items.map((item, index) => `${index + 1}. ${item.label}`),
    ...[...new Set(items.map(item => item.note).filter(Boolean))]
      .filter(note => note !== String(generalNote || '').trim())
      .map(note => `School instructions: ${note}`),
    ...(String(generalNote || '').trim() && !items.some(item => item.note === String(generalNote).trim())
      ? [`Additional instructions: ${String(generalNote).trim()}`]
      : []),
    'Please sign in to the Parent Admissions Portal, open this application and upload each requested file against its matching item. You can upload the files separately and return later to complete the checklist.',
    'Accepted formats are PDF, JPG and PNG, up to 10 MB per file.',
  ];

  return {
    subject: `Supporting documents requested (${items.length}) — Pebbles College`,
    paragraphs,
    ctaLabel: 'Upload requested documents',
  };
}

module.exports = { buildDocumentRequestNotification };
