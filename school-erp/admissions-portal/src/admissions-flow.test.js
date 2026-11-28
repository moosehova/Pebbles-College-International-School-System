import { describe, expect, it } from 'vitest'
import { deriveAdmissionsFlow } from '../../shared/admissions-flow.js'

const admission = stage => ({ id: 'admission-1', stage })

describe('shared admissions hand-off state', () => {
  it('shows submitted applications as a staff review action', () => {
    const flow = deriveAdmissionsFlow({ admission: admission('enquiry') })
    expect(flow.action.key).toBe('staff_review_application')
    expect(flow.action.owner).toBe('staff')
    expect(flow.phaseKey).toBe('application')
  })

  it('hands an unverified K300 submission to staff', () => {
    const flow = deriveAdmissionsFlow({
      admission: admission('assessment_invited'),
      payments: [{ id: 'p1', fee_type: 'assessment', verification_status: 'pending', created_at: '2026-11-27T10:00:00Z' }],
    })
    expect(flow.action.key).toBe('staff_verify_assessment_payment')
    expect(flow.action.payment.id).toBe('p1')
  })

  it('hands a verified K300 payment to the parent for booking', () => {
    const flow = deriveAdmissionsFlow({
      admission: admission('assessment_invited'),
      payments: [{ id: 'p1', fee_type: 'assessment', verification_status: 'verified' }],
    })
    expect(flow.action.key).toBe('parent_book_assessment')
    expect(flow.action.owner).toBe('parent')
  })

  it('asks the parent to correct a rejected K300 payment', () => {
    const flow = deriveAdmissionsFlow({
      admission: admission('assessment_invited'),
      payments: [{ id: 'p1', fee_type: 'assessment', verification_status: 'rejected', rejection_reason: 'Reference not found' }],
    })
    expect(flow.action.key).toBe('parent_resubmit_assessment_payment')
    expect(flow.action.message).toContain('Reference not found')
  })

  it('moves to document upload when the school has open requests', () => {
    const flow = deriveAdmissionsFlow({
      admission: admission('documents_required'),
      documentRequests: [{ id: 'r1', doc_type: 'birth_certificate', status: 'open' }],
    })
    expect(flow.action.key).toBe('parent_upload_documents')
  })

  it('moves uploaded documents to staff review', () => {
    const flow = deriveAdmissionsFlow({
      admission: admission('documents_required'),
      documentRequests: [{ id: 'r1', doc_type: 'birth_certificate', status: 'fulfilled', fulfilled_doc_id: 'd1' }],
      documents: [{ id: 'd1', doc_type: 'birth_certificate', review_status: 'pending' }],
    })
    expect(flow.action.key).toBe('staff_review_documents')
  })

  it('moves all approved documents to decision readiness', () => {
    const flow = deriveAdmissionsFlow({
      admission: admission('documents_required'),
      documentRequests: [{ id: 'r1', doc_type: 'birth_certificate', status: 'fulfilled', fulfilled_doc_id: 'd1' }],
      documents: [{ id: 'd1', doc_type: 'birth_certificate', review_status: 'approved' }],
    })
    expect(flow.action.key).toBe('staff_advance_to_decision')
  })

  it('shows the parent a confirmed appointment after booking', () => {
    const assessment = {
      id: 'assessment-1',
      scheduled_date: '2026-11-30',
      scheduled_time: '23:10:00',
      location: 'Pebbles College International School',
      attendance: 'scheduled',
    }
    const flow = deriveAdmissionsFlow({
      admission: { ...admission('assessment_scheduled'), assessments: [assessment] },
      now: new Date('2026-11-27T21:00:00Z'),
      audience: 'parent',
    })
    expect(flow.action.key).toBe('parent_attend_assessment')
    expect(flow.action.owner).toBe('scheduled')
    expect(flow.action.assessment.id).toBe('assessment-1')
  })

  it('shows staff the booked appointment instead of waiting for the parent', () => {
    const assessment = {
      id: 'assessment-1',
      scheduled_date: '2026-11-30',
      scheduled_time: '23:10:00',
      location: 'Pebbles College International School',
      attendance: 'scheduled',
    }
    const flow = deriveAdmissionsFlow({
      admission: { ...admission('assessment_scheduled'), assessments: [assessment] },
      now: new Date('2026-11-27T21:00:00Z'),
      audience: 'staff',
    })
    expect(flow.action.key).toBe('staff_prepare_scheduled_assessment')
    expect(flow.action.owner).toBe('scheduled')
    expect(flow.action.assessment.scheduled_time).toBe('23:10:00')
  })

  it('allows the parent to reschedule while the booked appointment is still in the future', () => {
    const assessment = {
      id: 'assessment-reschedule',
      scheduled_date: '2026-11-30',
      scheduled_time: '12:00:00',
      delivery_mode: 'in_person',
      attendance: 'scheduled',
    }
    const flow = deriveAdmissionsFlow({
      admission: { ...admission('assessment_scheduled'), assessments: [assessment] },
      now: new Date('2026-11-27T21:00:00Z'),
      audience: 'parent',
    })
    expect(flow.canReschedule).toBe(true)
    expect(flow.action.assessment.id).toBe('assessment-reschedule')
  })

  it('closes parent rescheduling when the booked appointment start time arrives', () => {
    const assessment = {
      id: 'assessment-started',
      scheduled_date: '2026-11-30',
      scheduled_time: '12:00:00',
      attendance: 'scheduled',
    }
    const parentFlow = deriveAdmissionsFlow({
      admission: { ...admission('assessment_scheduled'), assessments: [assessment] },
      now: new Date('2026-11-30T10:00:00Z'), // 12:00 in Africa/Lusaka
      audience: 'parent',
    })
    const staffFlow = deriveAdmissionsFlow({
      admission: { ...admission('assessment_scheduled'), assessments: [assessment] },
      now: new Date('2026-11-30T10:00:00Z'),
      audience: 'staff',
    })
    expect(parentFlow.canReschedule).toBe(false)
    expect(staffFlow.action.key).toBe('staff_mark_assessment_completed')
  })

  it('does not unlock staff completion during the booked start minute before the exact start second', () => {
    const assessment = {
      id: 'assessment-exact-start',
      scheduled_date: '2026-11-30',
      scheduled_time: '12:00:00',
      attendance: 'scheduled',
    }
    const flow = deriveAdmissionsFlow({
      admission: { ...admission('assessment_scheduled'), assessments: [assessment] },
      now: new Date('2026-11-30T09:59:59.900Z'), // 11:59:59.900 in Zambia
      audience: 'staff',
    })
    expect(flow.action.key).toBe('staff_prepare_scheduled_assessment')
    expect(flow.canReschedule).toBe(true)
  })

  it('uses the latest active appointment for the reschedule and completion hand-off', () => {
    const previousSlot = {
      id: 'older-slot',
      scheduled_date: '2026-11-27',
      scheduled_time: '10:00:00',
      attendance: 'scheduled',
    }
    const rescheduledSlot = {
      id: 'latest-slot',
      scheduled_date: '2026-12-02',
      scheduled_time: '14:30:00',
      attendance: 'scheduled',
    }
    const flow = deriveAdmissionsFlow({
      admission: { ...admission('assessment_scheduled'), assessments: [previousSlot, rescheduledSlot] },
      now: new Date('2026-11-30T10:00:00Z'),
      audience: 'staff',
    })
    expect(flow.action.key).toBe('staff_prepare_scheduled_assessment')
    expect(flow.action.assessment.id).toBe('latest-slot')
    expect(flow.canReschedule).toBe(true)
  })

  it('shows online bookings as waiting for the school to share joining details', () => {
    const assessment = {
      id: 'online-assessment-1',
      scheduled_date: '2026-11-30',
      scheduled_time: '10:00:00',
      delivery_mode: 'online',
      location: 'Online assessment',
      attendance: 'scheduled',
    }
    const parentFlow = deriveAdmissionsFlow({
      admission: { ...admission('assessment_scheduled'), assessments: [assessment] },
      now: new Date('2026-11-27T21:00:00Z'),
      audience: 'parent',
    })
    const staffFlow = deriveAdmissionsFlow({
      admission: { ...admission('assessment_scheduled'), assessments: [assessment] },
      now: new Date('2026-11-27T21:00:00Z'),
      audience: 'staff',
    })
    expect(parentFlow.action.key).toBe('parent_attend_assessment')
    expect(parentFlow.action.message).toContain('joining link')
    expect(staffFlow.action.key).toBe('staff_add_online_meeting_details')
    expect(staffFlow.action.owner).toBe('staff')
  })

  it('shows the online join details to the parent after staff shares the link', () => {
    const assessment = {
      id: 'online-assessment-1',
      scheduled_date: '2026-11-30',
      scheduled_time: '10:00:00',
      delivery_mode: 'online',
      meeting_url: 'https://meet.google.com/abc-defg-hij',
      meeting_instructions: 'Join five minutes early.',
      attendance: 'scheduled',
    }
    const parentFlow = deriveAdmissionsFlow({
      admission: { ...admission('assessment_scheduled'), assessments: [assessment] },
      now: new Date('2026-11-27T21:00:00Z'),
      audience: 'parent',
    })
    const staffFlow = deriveAdmissionsFlow({
      admission: { ...admission('assessment_scheduled'), assessments: [assessment] },
      now: new Date('2026-11-27T21:00:00Z'),
      audience: 'staff',
    })
    expect(parentFlow.action.assessment.meeting_url).toBe('https://meet.google.com/abc-defg-hij')
    expect(staffFlow.action.key).toBe('staff_prepare_scheduled_assessment')
    expect(staffFlow.action.assessment.meeting_instructions).toContain('Join five minutes early')
  })

  it('gives staff the completion action when the booked appointment time arrives', () => {
    const assessment = {
      id: 'assessment-1',
      scheduled_date: '2026-11-27',
      scheduled_time: '22:30:00',
      attendance: 'scheduled',
    }
    const flow = deriveAdmissionsFlow({
      admission: { ...admission('assessment_scheduled'), assessments: [assessment] },
      now: new Date('2026-11-27T21:00:00Z'),
      audience: 'staff',
    })
    expect(flow.action.key).toBe('staff_mark_assessment_completed')
    expect(flow.action.owner).toBe('staff')
    expect(flow.action.assessment.id).toBe('assessment-1')
  })

  it('ignores cancelled assessment slots when selecting the active appointment', () => {
    const active = { id: 'active', scheduled_date: '2026-11-30', scheduled_time: '12:00', attendance: 'scheduled' }
    const cancelled = { id: 'cancelled', scheduled_date: '2026-11-29', scheduled_time: '10:00', attendance: 'cancelled' }
    const flow = deriveAdmissionsFlow({
      admission: { ...admission('assessment_scheduled'), assessments: [cancelled, active] },
      now: new Date('2026-11-27T21:00:00Z'),
      audience: 'staff',
    })
    expect(flow.action.assessment.id).toBe('active')
  })

  it('hands a pending registration fee to staff', () => {
    const flow = deriveAdmissionsFlow({
      admission: admission('enrolment_pending'),
      payments: [{ id: 'p2', fee_type: 'registration', verification_status: 'pending' }],
    })
    expect(flow.action.key).toBe('staff_verify_registration_payment')
  })

  it('hands a verified registration payment to staff for class placement', () => {
    const flow = deriveAdmissionsFlow({
      admission: admission('enrolment_pending'),
      payments: [{ id: 'p2', fee_type: 'registration', verification_status: 'verified' }],
    })
    expect(flow.action.key).toBe('staff_complete_enrolment')
  })

  it('hands an unpaid registration step to the parent', () => {
    const flow = deriveAdmissionsFlow({ admission: admission('enrolment_pending') })
    expect(flow.action.key).toBe('parent_submit_registration_payment')
  })
})
