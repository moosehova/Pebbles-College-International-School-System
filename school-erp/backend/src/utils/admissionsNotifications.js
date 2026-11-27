const pool = require('../config/database');
const { sendMail } = require('./mailer');

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function resolveParentEmail(admission) {
  const direct = String(admission?.parent_email || '').trim();
  if (direct && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(direct)) return direct;
  if (!admission?.parent_user_id || !admission?.school_id) return null;

  const result = await pool.query(
    `SELECT email FROM users
     WHERE id=$1 AND school_id=$2 AND role='parent' AND is_active=true`,
    [admission.parent_user_id, admission.school_id]
  );
  const email = String(result.rows[0]?.email || '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

async function notifyAdmissionParent(admission, { subject, paragraphs, ctaLabel } = {}) {
  try {
    const to = await resolveParentEmail(admission);
    if (!to) return { status: 'skipped', reason: 'No valid parent email address is recorded.' };

    const childName = [admission.first_name, admission.last_name].filter(Boolean).join(' ');
    const reference = admission.application_reference || 'Not yet assigned';
    const portalUrl = String(process.env.ADMISSIONS_URL || '').trim().replace(/\/$/, '');
    const safePortalUrl = /^https:\/\//i.test(portalUrl) ? portalUrl : '';

    const bodyText = (paragraphs || []).filter(Boolean);
    const text = [
      'Dear Parent / Guardian,',
      '',
      ...bodyText,
      '',
      `Child: ${childName || 'Applicant'}`,
      `Application reference: ${reference}`,
      ...(safePortalUrl ? ['', `Parent Admissions Portal: ${safePortalUrl}`] : []),
      '',
      'Pebbles College International School',
    ].join('\n');

    const html = [
      '<p>Dear Parent / Guardian,</p>',
      ...bodyText.map(p => `<p>${escapeHtml(p)}</p>`),
      '<hr style="border:0;border-top:1px solid #e5e7eb;margin:20px 0" />',
      `<p><strong>Child:</strong> ${escapeHtml(childName || 'Applicant')}<br /><strong>Application reference:</strong> ${escapeHtml(reference)}</p>`,
      ...(safePortalUrl ? [`<p><a href="${escapeHtml(safePortalUrl)}" style="display:inline-block;padding:10px 16px;background:#1d4ed8;color:#fff;text-decoration:none;border-radius:6px">${escapeHtml(ctaLabel || 'Open Parent Admissions Portal')}</a></p>`] : []),
      '<p>Pebbles College International School</p>',
    ].join('');

    const result = await sendMail({ to, subject, text, html });
    if (result?.id === 'dev-mode') {
      return { status: 'not_configured', reason: 'Email provider is not configured.' };
    }
    return { status: 'sent', message_id: result?.id || null, recipient: to };
  } catch (error) {
    console.error('[admissions parent notification]', error.message);
    return { status: 'failed', reason: error.message };
  }
}

const STAGE_MESSAGES = {
  enquiry: {
    subject: 'Enquiry received — Pebbles College International School',
    paragraphs: ['We have received your enquiry. There is no fee at the enquiry stage. Our admissions team will review the details and contact you about the next step.'],
  },
  under_review: {
    subject: 'Your school enquiry is under review',
    paragraphs: ['Our admissions team is reviewing your child’s application. We will contact you if any additional information is needed or when the next step is ready.'],
  },
  documents_required: {
    subject: 'Additional documents required for your school application',
    paragraphs: ['Our admissions team needs additional documents before the application can proceed. Please sign in to the Parent Admissions Portal and check the document requests for this application.'],
    ctaLabel: 'View document requests',
  },
  assessment_invited: {
    subject: 'Assessment invitation — Pebbles College International School',
    paragraphs: [
      'Your child has been invited to book an admissions assessment.',
      'The assessment fee is K300 and is non-refundable. Please submit the payment details in the Parent Admissions Portal. The school must verify the payment before assessment date and time booking becomes available.',
    ],
    ctaLabel: 'Submit assessment payment',
  },
  assessment_scheduled: {
    subject: 'Admissions assessment booked',
    paragraphs: ['Your child’s admissions assessment has been scheduled. Please sign in to the Parent Admissions Portal to review the confirmed date, time and location.'],
    ctaLabel: 'View assessment details',
  },
  assessment_completed: {
    subject: 'Admissions assessment completed',
    paragraphs: ['Your child’s admissions assessment has been marked as completed. The admissions team will review the outcome and update you on the decision.'],
  },
  decision_pending: {
    subject: 'Admissions decision in progress',
    paragraphs: ['The assessment has been completed and the application is awaiting an admissions decision. We will notify you when the decision has been recorded.'],
  },
};

async function notifyParentOfStageChange(admission, stage) {
  const message = STAGE_MESSAGES[stage] || {
    subject: 'Admissions application update — Pebbles College International School',
    paragraphs: [`The status of your child’s admissions application has been updated to: ${stage.replace(/_/g, ' ')}.`],
  };
  return notifyAdmissionParent(admission, message);
}

async function notifyParentOfDecision(admission, status) {
  if (status === 'approved') {
    return notifyAdmissionParent(admission, {
      subject: 'Assessment approved — registration fee due',
      paragraphs: [
        'Good news. Your child’s assessment has been approved.',
        'The next step is registration. A registration fee of K1,000 is now due. Please submit the payment details in the Parent Admissions Portal. The school will verify the payment before completing enrolment and class placement.',
      ],
      ctaLabel: 'Submit registration payment',
    });
  }
  if (status === 'rejected') {
    return notifyAdmissionParent(admission, {
      subject: 'Update on your admissions application',
      paragraphs: ['The admissions team has recorded a decision on your child’s application. Please sign in to the Parent Admissions Portal to view the latest application status or contact the school for assistance.'],
      ctaLabel: 'View application status',
    });
  }
  if (status === 'waitlisted') {
    return notifyAdmissionParent(admission, {
      subject: 'Admissions application update — waitlist',
      paragraphs: ['Your child’s application has been placed on the admissions waitlist. The school will contact you when there is an update.'],
    });
  }
  return { status: 'skipped', reason: 'No parent decision email is defined for this status.' };
}

async function notifyParentOfPaymentReview(admission, payment, verificationStatus) {
  const feeName = payment.fee_type === 'assessment' ? 'K300 assessment fee' : 'K1,000 registration fee';
  if (verificationStatus === 'verified' && payment.fee_type === 'assessment') {
    return notifyAdmissionParent(admission, {
      subject: 'Assessment payment verified — booking is now available',
      paragraphs: [
        'The school has verified your K300 non-refundable assessment fee.',
        'You can now sign in to the Parent Admissions Portal and choose an available assessment date and time.',
      ],
      ctaLabel: 'Book assessment',
    });
  }
  if (verificationStatus === 'verified' && payment.fee_type === 'registration') {
    return notifyAdmissionParent(admission, {
      subject: 'Registration payment verified',
      paragraphs: [
        'The school has verified your K1,000 registration payment.',
        'The admissions team can now complete the remaining enrolment and class-placement steps.',
      ],
    });
  }
  return notifyAdmissionParent(admission, {
    subject: `${feeName} requires attention`,
    paragraphs: [
      `The school could not verify your ${feeName} submission.`,
      payment.rejection_reason ? `Reason: ${payment.rejection_reason}` : 'Please review the payment details in the Parent Admissions Portal and contact the school if you need help.',
    ],
    ctaLabel: 'Review payment details',
  });
}

async function notifyParentOfAssessmentBooking(admission, booking) {
  const date = booking?.scheduled_date ? new Date(booking.scheduled_date).toLocaleDateString('en-ZM') : '';
  const time = booking?.scheduled_time ? String(booking.scheduled_time).slice(0, 5) : '';
  const online = booking?.delivery_mode === 'online';
  return notifyAdmissionParent(admission, {
    subject: online ? 'Online admissions assessment booked' : 'Admissions assessment booking received',
    paragraphs: [
      'Your assessment booking has been recorded.',
      `Selected slot: ${[date, time].filter(Boolean).join(' at ') || 'Please check the Parent Admissions Portal'} (Zambia time).`,
      online
        ? 'Format: Online assessment. The school will share the secure joining link and instructions in your Parent Admissions Portal before the appointment.'
        : `Format: At school. Location: ${booking?.location || 'Pebbles College International School'}.`,
    ],
    ctaLabel: 'View assessment booking',
  });
}

async function notifyParentOfAssessmentReschedule(admission, previousBooking, updatedBooking) {
  const formatDate = value => value ? new Date(value).toLocaleDateString('en-ZM') : '';
  const formatTime = value => value ? String(value).slice(0, 5) : '';
  const online = updatedBooking?.delivery_mode === 'online';
  return notifyAdmissionParent(admission, {
    subject: 'Your admissions assessment booking has changed',
    paragraphs: [
      'Your assessment appointment has been successfully rescheduled.',
      `Previous appointment: ${[formatDate(previousBooking?.scheduled_date), formatTime(previousBooking?.scheduled_time)].filter(Boolean).join(' at ')} (Zambia time).`,
      `New appointment: ${[formatDate(updatedBooking?.scheduled_date), formatTime(updatedBooking?.scheduled_time)].filter(Boolean).join(' at ')} (Zambia time).`,
      online
        ? 'Format: Online. The previous joining link has been cleared because the appointment changed. The school will share updated joining details in your Parent Admissions Portal before the new appointment.'
        : 'Format: At school. Please attend Pebbles College International School at the new appointment time.',
    ],
    ctaLabel: 'View updated assessment booking',
  });
}

async function notifyParentOfOnlineAssessmentDetails(admission, assessment) {
  const date = assessment?.scheduled_date ? new Date(assessment.scheduled_date).toLocaleDateString('en-ZM') : '';
  const time = assessment?.scheduled_time ? String(assessment.scheduled_time).slice(0, 5) : '';
  return notifyAdmissionParent(admission, {
    subject: 'Your online admissions assessment joining details',
    paragraphs: [
      'The school has added the joining details for your online admissions assessment.',
      `Appointment: ${[date, time].filter(Boolean).join(' at ') || 'Please check your Parent Admissions Portal'} (Zambia time).`,
      `Join online: ${assessment.meeting_url}`,
      ...(assessment.meeting_instructions ? [`Joining instructions: ${assessment.meeting_instructions}`] : []),
      'Please open the link shortly before your scheduled appointment and make sure your device has a working camera, microphone and internet connection.',
    ],
    ctaLabel: 'Join online assessment',
  });
}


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

async function notifyParentOfAssessmentOutcome(admission, outcome) {
  if (outcome === 'passed') {
    return notifyAdmissionParent(admission, {
      subject: 'Assessment passed — supporting documents required',
      paragraphs: [
        'Congratulations. Your child has passed the admissions assessment.',
        'The next step is to provide the supporting documents requested by the school. Please sign in to the Parent Admissions Portal and upload each requested document against this application.',
        'The registration fee is not due until the school has reviewed the required documents and issued an approval.',
      ],
      ctaLabel: 'Upload supporting documents',
    });
  }
  return notifyAdmissionParent(admission, {
    subject: 'Admissions assessment result',
    paragraphs: [
      'The admissions team has recorded the outcome of your child’s assessment.',
      'Please sign in to the Parent Admissions Portal to view the application status or contact the school if you need clarification.',
    ],
    ctaLabel: 'View application status',
  });
}

async function notifyParentOfDocumentRequests(admission, requests, generalNote = '') {
  const items = [...(requests || [])]
    .filter(request => request?.doc_type)
    .map(request => ({
      label: documentLabel(request.doc_type),
      note: String(request.note || '').trim(),
    }));
  if (!items.length) {
    return { status: 'skipped', reason: 'No document requests were supplied.' };
  }

  const childName = `${admission?.first_name || 'your child'} ${admission?.last_name || ''}`.trim();
  const paragraphs = [
    `The admissions team has requested the following supporting documents for ${childName}:`,
    ...items.map((item, index) => `${index + 1}. ${item.label}${item.note ? ` — ${item.note}` : ''}`),
    ...(String(generalNote || '').trim() && !items.some(item => item.note === String(generalNote).trim())
      ? [`Additional instructions: ${String(generalNote).trim()}`]
      : []),
    'Please sign in to the Parent Admissions Portal, open this application and upload each requested file against its matching item. You can upload the files separately and return later to complete the checklist.',
    'Accepted formats are PDF, JPG and PNG, up to 10 MB per file.',
  ];

  return notifyAdmissionParent(admission, {
    subject: `Supporting documents requested (${items.length}) — Pebbles College`,
    paragraphs,
    ctaLabel: 'Upload requested documents',
  });
}

async function notifyParentOfDocumentRequest(admission, request) {
  const label = documentLabel(request?.doc_type);
  const extra = String(request?.note || '').trim();
  return notifyAdmissionParent(admission, {
    subject: `Supporting document requested: ${label}`,
    paragraphs: [
      `The admissions team has requested the following document for ${admission?.first_name || 'your child'} ${admission?.last_name || ''}: ${label}.`,
      ...(extra ? [`School note: ${extra}`] : []),
      'Please sign in to the Parent Admissions Portal, open this application and upload the requested file. Accepted formats are PDF, JPG and PNG, up to 10 MB per file.',
    ],
    ctaLabel: 'Upload requested document',
  });
}


async function notifyParentOfDocumentReview(admission, document, reviewStatus) {
  if (reviewStatus !== 'rejected') {
    return { status: 'skipped', reason: 'No parent email is sent for an approved document.' };
  }

  const label = documentLabel(document?.doc_type);
  const reason = String(document?.review_note || '').trim();
  return notifyAdmissionParent(admission, {
    subject: `Replacement document required: ${label}`,
    paragraphs: [
      `The admissions team has reviewed the ${label.toLowerCase()} uploaded for ${admission?.first_name || 'your child'} ${admission?.last_name || ''} and could not accept it.`,
      ...(reason ? [`Reason: ${reason}`] : []),
      'Please sign in to the Parent Admissions Portal and upload a replacement file against the open document request. The K1,000 registration fee is not due until all requested documents have been approved.',
    ],
    ctaLabel: 'Upload replacement document',
  });
}

module.exports = {
  notifyParentOfStageChange,
  notifyParentOfDecision,
  notifyParentOfPaymentReview,
  notifyParentOfAssessmentBooking,
  notifyParentOfAssessmentReschedule,
  notifyParentOfOnlineAssessmentDetails,
  notifyParentOfAssessmentOutcome,
  notifyParentOfDocumentRequests,
  notifyParentOfDocumentRequest,
  notifyParentOfDocumentReview,
};