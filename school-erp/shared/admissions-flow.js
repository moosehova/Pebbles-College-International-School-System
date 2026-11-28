const PAYMENT_LABELS = {
  assessment: 'K300 assessment fee',
  registration: 'K1,000 registration fee',
}

function latestPayment(payments, feeType) {
  return [...(payments || [])]
    .filter(payment => payment.fee_type === feeType)
    .sort((a, b) => new Date(b.created_at || b.paid_at || 0) - new Date(a.created_at || a.paid_at || 0))[0] || null
}

function action(key, owner, title, message, extras = {}) {
  return { key, owner, title, message, ...extras }
}

/**
 * Derives the single current hand-off from the admission and its related
 * payment, assessment, and document records. Both portals use this exact
 * function so they cannot disagree about who acts next.
 */
function getZambiaDateTime(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Lusaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      fractionalSecondDigits: 3,
      hourCycle: 'h23',
    }).formatToParts(now).map(part => [part.type, part.value])
  )
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}:${parts.second}.${parts.fractionalSecond || '000'}`,
  }
}

function assessmentScheduleKey(assessment) {
  const date = String(assessment.scheduled_date || '').slice(0, 10)
  const rawTime = String(assessment.scheduled_time || '00:00').slice(0, 8)
  const time = rawTime.length === 5 ? `${rawTime}:00` : rawTime.padEnd(8, '0')
  return `${date}T${time}.000`
}

function isAssessmentDue(assessment, now = new Date()) {
  if (!assessment?.scheduled_date) return false
  const current = getZambiaDateTime(now)
  return assessmentScheduleKey(assessment) <= `${current.date}T${current.time}`
}

export function deriveAdmissionsFlow({
  admission = {},
  payments = [],
  documentRequests = [],
  documents = admission.documents || [],
  now = new Date(),
  audience = 'parent',
} = {}) {
  const stage = admission.stage || 'draft'
  const assessmentPayment = latestPayment(payments, 'assessment')
  const registrationPayment = latestPayment(payments, 'registration')
  const activeRequests = (documentRequests || []).filter(request => request.status !== 'cancelled')
  const assessment = [...(admission.assessments || [])]
    .filter(item => item.attendance !== 'cancelled')
    .sort((a, b) => assessmentScheduleKey(b).localeCompare(assessmentScheduleKey(a)))[0] || null

  let actionState
  let phaseKey

  if (stage === 'draft') {
    phaseKey = 'application'
    actionState = action('parent_submit_application', 'parent', 'Complete and submit the application',
      'Finish the application form and submit it to Pebbles College for review.')
  } else if (['enquiry', 'submitted', 'under_review'].includes(stage)) {
    phaseKey = 'application'
    actionState = stage === 'under_review'
      ? action('staff_send_assessment_invitation', 'staff', 'Review and invite for assessment',
          'The application is under review. When it is ready, send the assessment invitation.')
      : action('staff_review_application', 'staff', 'Application submitted',
          'The school has received the application. Review the details before sending an assessment invitation.')
  } else if (stage === 'assessment_invited') {
    phaseKey = 'assessment'
    if (assessmentPayment?.verification_status === 'verified') {
      actionState = action('parent_book_assessment', 'parent', 'Book your assessment',
        'The K300 assessment fee is verified. The parent can now choose an available date and time.',
        { payment: assessmentPayment, feeType: 'assessment' })
    } else if (assessmentPayment?.verification_status === 'pending') {
      actionState = action('staff_verify_assessment_payment', 'staff', 'Verify K300 assessment payment',
        'The parent has submitted payment details. Check the transaction against the school account before verifying.',
        { payment: assessmentPayment, feeType: 'assessment' })
    } else if (assessmentPayment?.verification_status === 'rejected') {
      actionState = action('parent_resubmit_assessment_payment', 'parent', 'Correct and resubmit assessment payment',
        assessmentPayment.rejection_reason || 'The school could not verify the submitted payment. Review the details and submit the correct transaction.',
        { payment: assessmentPayment, feeType: 'assessment' })
    } else {
      actionState = action('parent_submit_assessment_payment', 'parent', 'Submit K300 assessment payment',
        'Submit the payment method and transaction reference. The school will verify the payment before assessment booking is unlocked.',
        { feeType: 'assessment' })
    }
  } else if (stage === 'assessment_scheduled') {
    phaseKey = 'assessment'
    const due = assessment ? isAssessmentDue(assessment, now) : false
    const online = assessment?.delivery_mode === 'online'
    const meetingLinkReady = Boolean(assessment?.meeting_url)
    if (audience === 'staff') {
      if (due) {
        actionState = action('staff_mark_assessment_completed', 'staff', 'Assessment appointment is due',
          'The scheduled appointment time has arrived. Mark the assessment completed, then record whether the applicant passed.',
          { assessment })
      } else if (online && !meetingLinkReady) {
        actionState = action('staff_add_online_meeting_details', 'staff', 'Share online assessment joining details',
          'The parent selected an online assessment. Add the secure meeting link and any joining instructions so the parent can attend.',
          { assessment })
      } else {
        actionState = action('staff_prepare_scheduled_assessment', 'scheduled', online ? 'Online assessment confirmed' : 'Assessment booked',
          online
            ? 'The online meeting details have been shared. The school should be ready to host the applicant at the booked time.'
            : 'The parent selected an in-person assessment. The school should be ready to receive the applicant at the booked time.',
          { assessment })
      }
    } else {
      actionState = action('parent_attend_assessment', 'scheduled', online ? 'Online assessment confirmed' : 'Assessment confirmed',
        online
          ? (meetingLinkReady
            ? 'Your online assessment is booked. Use the joining link below at the scheduled time.'
            : 'Your online assessment is booked. The school will share the secure joining link here and by email before the appointment.')
          : 'Your in-person assessment is booked. Attend Pebbles College at the date and time shown below.',
        { assessment })
    }
  } else if (stage === 'assessment_completed') {
    phaseKey = 'assessment'
    actionState = action('staff_record_assessment_result', 'staff', 'Record assessment result',
      'Record the assessment outcome. A pass opens the supporting-document stage.')
  } else if (stage === 'documents_required') {
    phaseKey = 'documents'
    const requestDetails = activeRequests.map(request => {
      const linked = documents.find(doc => doc.id && doc.id === request.fulfilled_doc_id)
        || (documents || []).find(doc => doc.doc_type === request.doc_type)
        || request
      return { request, document: linked }
    })
    const hasReplacement = requestDetails.some(({ request, document }) =>
      request.status === 'open' && (document.review_status === 'rejected' || Boolean(document.review_note)))
    const hasOpenRequests = requestDetails.some(({ request }) => request.status === 'open')
    const awaitingReview = requestDetails.some(({ request, document }) =>
      request.status === 'fulfilled' && (document.review_status || request.review_status || 'pending') === 'pending')
    const allApproved = requestDetails.length > 0 && requestDetails.every(({ request, document }) =>
      request.status === 'fulfilled' && (document.review_status || request.review_status) === 'approved')

    if (!activeRequests.length) {
      actionState = action('staff_request_documents', 'staff', 'Request supporting documents',
        'The assessment has been passed. Select the documents the parent must upload.')
    } else if (hasReplacement) {
      actionState = action('parent_upload_replacement', 'parent', 'Upload a replacement document',
        'At least one uploaded document needs correction. Read the school feedback and upload a replacement.')
    } else if (awaitingReview) {
      actionState = action('staff_review_documents', 'staff', 'Review submitted documents',
        'The parent has uploaded supporting documents. Approve each acceptable file or request a replacement.')
    } else if (hasOpenRequests) {
      actionState = action('parent_upload_documents', 'parent', 'Upload requested documents',
        'Upload each supporting document requested by the school.')
    } else if (allApproved) {
      actionState = action('staff_advance_to_decision', 'staff', 'Documents approved',
        'All requested documents have been approved. Move the application to Decision Pending.')
    } else {
      actionState = action('staff_review_documents', 'staff', 'Review supporting documents',
        'Review the current document checklist and its uploaded files.')
    }
  } else if (stage === 'decision_pending') {
    phaseKey = 'decision'
    actionState = action('staff_make_admission_decision', 'staff', 'Make admission decision',
      'The assessment has been passed and the required documents approved. Approve, reject or waitlist the application.')
  } else if (['approved', 'registration_pending', 'enrolment_pending', 'class_placement_pending'].includes(stage)) {
    phaseKey = 'registration'
    if (registrationPayment?.verification_status === 'verified') {
      actionState = audience === 'staff'
        ? action('staff_complete_enrolment', 'staff', 'Assign class and complete enrolment',
            'The K1,000 registration fee is verified. Select the class and complete enrolment.',
            { payment: registrationPayment, feeType: 'registration' })
        : action('school_complete_enrolment', 'staff', 'School is completing enrolment',
            'Your K1,000 registration payment has been verified. The school is assigning your child to a class and completing enrolment. No action is needed from you right now.',
            { payment: registrationPayment, feeType: 'registration' })
    } else if (registrationPayment?.verification_status === 'pending') {
      actionState = action('staff_verify_registration_payment', 'staff', 'Verify K1,000 registration payment',
        'The parent has submitted registration payment details. Verify the payment before class placement.',
        { payment: registrationPayment, feeType: 'registration' })
    } else if (registrationPayment?.verification_status === 'rejected') {
      actionState = action('parent_resubmit_registration_payment', 'parent', 'Correct and resubmit registration payment',
        registrationPayment.rejection_reason || 'The school could not verify the submitted registration payment. Review the details and resubmit.',
        { payment: registrationPayment, feeType: 'registration' })
    } else {
      actionState = action('parent_submit_registration_payment', 'parent', 'Submit K1,000 registration payment',
        'Your application has been approved. Submit the registration payment details for school verification.',
        { feeType: 'registration' })
    }
  } else if (stage === 'enrolled') {
    phaseKey = 'enrolled'
    actionState = action('completed', 'none', 'Enrolment completed',
      'The student has been enrolled successfully.')
  } else if (stage === 'rejected') {
    phaseKey = 'decision'
    actionState = action('closed', 'none', 'Application unsuccessful',
      'The school has recorded an unsuccessful outcome.')
  } else if (stage === 'waitlisted') {
    phaseKey = 'decision'
    actionState = action('closed', 'none', 'Application waitlisted',
      'The application is on the waiting list. The school will contact the parent when an update is available.')
  } else {
    phaseKey = 'application'
    actionState = action('staff_review_application', 'staff', 'Review application',
      'The school will review this application and update its status.')
  }

  const substepDefinitions = {
    application: ['Application submitted', 'School review', 'Assessment invitation'],
    assessment: assessment?.delivery_mode === 'online'
      ? ['K300 payment submitted', 'School verifies payment', 'Parent books assessment', 'School shares online joining details', 'Assessment and result']
      : ['K300 payment submitted', 'School verifies payment', 'Parent books assessment', 'Assessment and result'],
    documents: ['School requests documents', 'Parent uploads documents', 'School reviews documents', 'Documents approved'],
    decision: ['School admission decision'],
    registration: ['K1,000 payment submitted', 'School verifies payment', 'Class placement'],
    enrolled: ['Enrolment completed'],
  }
  const actionSubstep = {
    parent_submit_application: 0,
    staff_review_application: 1,
    staff_send_assessment_invitation: 2,
    parent_submit_assessment_payment: 0,
    parent_resubmit_assessment_payment: 0,
    staff_verify_assessment_payment: 1,
    parent_book_assessment: 2,
    parent_attend_assessment: 3,
    staff_prepare_scheduled_assessment: assessment?.delivery_mode === 'online' ? 4 : 3,
    staff_add_online_meeting_details: 3,
    staff_mark_assessment_completed: assessment?.delivery_mode === 'online' ? 4 : 3,
    staff_record_assessment_outcome: 3,
    staff_record_assessment_result: 3,
    staff_request_documents: 0,
    parent_upload_documents: 1,
    parent_upload_replacement: 1,
    staff_review_documents: 2,
    staff_advance_to_decision: 3,
    staff_make_admission_decision: 0,
    parent_submit_registration_payment: 0,
    parent_resubmit_registration_payment: 0,
    staff_verify_registration_payment: 1,
    staff_complete_enrolment: 2,
    school_complete_enrolment: 2,
    completed: 0,
  }
  const substeps = (substepDefinitions[phaseKey] || []).map((label, index) => ({
    label,
    state: index < (actionSubstep[actionState.key] ?? 0) ? 'complete'
      : index === (actionSubstep[actionState.key] ?? 0) ? 'current' : 'upcoming',
  }))

  const progressSteps = [
    { key: 'application', label: 'Application' },
    { key: 'assessment', label: 'Assessment' },
    { key: 'documents', label: 'Documents' },
    { key: 'decision', label: 'Decision' },
    { key: 'registration', label: 'Registration' },
    { key: 'enrolled', label: 'Enrolled' },
  ]
  const currentIndex = progressSteps.findIndex(step => step.key === phaseKey)
  const closed = ['rejected', 'waitlisted'].includes(stage)

  return {
    stage,
    phaseKey,
    currentIndex,
    progressSteps,
    substeps,
    closed,
    canReschedule: stage === 'assessment_scheduled' && Boolean(assessment) && !isAssessmentDue(assessment, now),
    action: actionState,
    assessmentPayment,
    registrationPayment,
    assessment,
    documentRequests: activeRequests,
  }
}

export const getLatestAdmissionPayment = latestPayment
