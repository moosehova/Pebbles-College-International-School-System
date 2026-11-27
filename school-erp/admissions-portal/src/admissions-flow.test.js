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
