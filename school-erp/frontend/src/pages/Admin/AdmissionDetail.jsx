import { useState, useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { X, ChevronRight, FileText, User, BookOpen, School, Clock, MessageSquare, UserCheck, Wallet } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { useAuth } from '../../context/AuthContext'
import ADMISSIONS_WORKFLOW from '../../../../shared/admissions-workflow.json'
import { deriveAdmissionsFlow } from '../../../../shared/admissions-flow.js'

// ── Constants ─────────────────────────────────────────────────────────────────

const STAGE_CONFIG = ADMISSIONS_WORKFLOW.stages
const STAGE_LABELS = Object.fromEntries(
  Object.entries(STAGE_CONFIG).map(([key, config]) => [key, config.label])
)
const STAGE_COLORS = {
  neutral: 'badge-gray',
  info: 'badge-blue',
  warning: 'badge-amber',
  success: 'badge-green',
  error: 'badge-red',
}

// Parent payment and booking actions advance their own stages on the shared
// admissions record. Staff can perform only the explicitly allowed transitions.
const STAGE_TRANSITIONS = {
  enquiry:              ['under_review', 'assessment_invited'],
  submitted:            ['under_review', 'assessment_invited'],
  pending:              ['under_review', 'assessment_invited'],
  under_review:         ['assessment_invited'],
  assessment_invited:   [],
  assessment_scheduled: ['assessment_completed'],
  assessment_completed: [],
  documents_required:   ['decision_pending'],
  decision_pending:     [],
}

const DOC_TYPE_LABELS = {
  birth_certificate: 'Birth Certificate',
  passport: 'Passport',
  national_id: 'National ID',
  school_report: 'Previous School Report',
  immunization_record: 'Immunization / Vaccination Record',
  guardian_id: 'Parent or Guardian ID',
  utility_bill: 'Proof of Address',
  recommendation_letter: 'Recommendation Letter',
  other: 'Other Supporting Document',
}

const ACTION_ICONS = {
  stage_changed_to_submitted:            '📥',
  stage_changed_to_under_review:         '🔍',
  stage_changed_to_documents_required:   '📄',
  stage_changed_to_assessment_scheduled: '📅',
  assessment_rescheduled:                   '🔁',
  stage_changed_to_assessment_completed: '✅',
  stage_changed_to_decision_pending:     '⏳',
  stage_changed_to_approved:             '🎉',
  stage_changed_to_enrolment_pending:    '🏫',
  stage_changed_to_enrolled:             '🎓',
  stage_changed_to_rejected:             '❌',
  stage_changed_to_waitlisted:           '📋',
  status_updated:                        '🔄',
  note_added:                            '💬',
  internal_note:                         '🔒',
  enrol:                                 '🎓',
  portal_access_check_failed:            '⚠️',
}

function fmt(d) {
  if (!d) return '—'
  return new Date(d).toLocaleDateString('en-ZM', { day: 'numeric', month: 'short', year: 'numeric' })
}

function fmtDateTime(d) {
  if (!d) return '—'
  return new Date(d).toLocaleString('en-ZM', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function Field({ label, value }) {
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 600, marginBottom: 2 }}>{label}</div>
      <div style={{ color: value ? 'var(--ink)' : 'var(--muted)', fontSize: 14 }}>{value || '—'}</div>
    </div>
  )
}

function WorkflowProgress({ flow }) {
  return (
    <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)', background: 'var(--bg)' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
        {flow.progressSteps.map((step, index) => {
          const complete = flow.currentIndex >= 0 && index < flow.currentIndex
          const active = index === flow.currentIndex
          return (
            <div key={step.key} style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
              <span style={{
                width: 21, height: 21, borderRadius: '50%', flexShrink: 0,
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 11, fontWeight: 700,
                background: complete ? '#16834A' : active ? 'var(--accent)' : 'var(--border)',
                color: complete || active ? '#fff' : 'var(--muted)',
              }}>{complete ? '✓' : index + 1}</span>
              <span style={{ fontSize: 11, lineHeight: 1.2, minWidth: 0, fontWeight: active ? 700 : 500, color: active ? 'var(--ink)' : 'var(--muted)' }}>
                {step.label}
              </span>
            </div>
          )
        })}
      </div>
      {flow.substeps?.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
          {flow.substeps.map((step, index) => (
            <span key={step.label} style={{
              display: 'inline-flex', alignItems: 'center', gap: 5,
              padding: '5px 8px', borderRadius: 20, fontSize: 10, fontWeight: 600,
              background: step.state === 'complete' ? '#e8f5ee' : step.state === 'current' ? '#e8efff' : 'var(--surface)',
              color: step.state === 'complete' ? '#176b3a' : step.state === 'current' ? '#244db5' : 'var(--muted)',
              border: '1px solid var(--border)',
            }}>
              {step.state === 'complete' ? '✓' : index + 1} {step.label}
            </span>
          ))}
        </div>
      )}
      {flow.closed && (
        <div style={{ marginTop: 8, fontSize: 11, color: 'var(--muted)' }}>
          This application has reached a closed outcome.
        </div>
      )}
    </div>
  )
}

function WorkflowActionCard({ flow, onVerifyPayment, onRejectPayment, onOpenTab, onMarkAssessmentCompleted }) {
  if (!flow?.action) return null
  const { action } = flow
  const paymentAction = ['staff_verify_assessment_payment', 'staff_verify_registration_payment'].includes(action.key)
  const actionTabs = {
    staff_review_application: 'info',
    staff_send_assessment_invitation: 'actions',
    staff_record_assessment_outcome: 'assessment',
    staff_record_assessment_result: 'assessment',
    staff_prepare_scheduled_assessment: 'assessment',
    staff_add_online_meeting_details: 'assessment',
    staff_mark_assessment_completed: 'assessment',
    staff_request_documents: 'documents',
    staff_review_documents: 'documents',
    staff_advance_to_decision: 'actions',
    staff_make_admission_decision: 'actions',
    staff_complete_enrolment: 'actions',
  }
  const tab = actionTabs[action.key]
  const ownerLabel = action.owner === 'staff'
    ? 'School action'
    : action.owner === 'scheduled'
      ? 'Scheduled'
      : action.owner === 'parent'
        ? 'Waiting for parent'
        : 'Completed'
  const appointment = action.assessment
  return (
    <div style={{ margin: '14px 16px 0', padding: 14, border: '1px solid var(--border)', borderRadius: 10, background: 'var(--surface)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 7 }}>
        <span style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.06em', fontWeight: 700, color: 'var(--muted)' }}>Current hand-off</span>
        <span className={action.owner === 'staff' ? 'badge badge-amber' : action.owner === 'parent' ? 'badge badge-blue' : 'badge badge-green'}>{ownerLabel}</span>
      </div>
      <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--ink)', marginBottom: 5 }}>{action.title}</div>
      <div style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--muted)' }}>{action.message}</div>
      {appointment && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, marginTop: 10, padding: 10, borderRadius: 8, background: 'var(--bg)', border: '1px solid var(--border)' }}>
          <Field label="Assessment date" value={fmt(appointment.scheduled_date)} />
          <Field label="Time" value={String(appointment.scheduled_time || '').slice(0, 5)} />
          <Field label="Location" value={appointment.location || 'Pebbles College'} />
        </div>
      )}
      {paymentAction && action.payment && (
        <div style={{ marginTop: 10, padding: 10, borderRadius: 8, background: 'var(--bg)', border: '1px solid var(--border)' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Field label="Amount submitted" value={`K${Number(action.payment.amount_paid).toLocaleString('en-ZM')}`} />
            <Field label="Payment method" value={String(action.payment.payment_method || '').replace(/_/g, ' ')} />
            <Field label="Transaction reference" value={action.payment.transaction_reference} />
            <Field label="Submitted" value={fmtDateTime(action.payment.created_at)} />
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
            <button className="btn btn-primary btn-sm" onClick={() => onVerifyPayment(action.payment.id, 'verified')}>Verify payment</button>
            <button className="btn btn-danger btn-sm" onClick={() => onRejectPayment(action.payment.id, 'rejected')}>Reject payment</button>
            <button className="btn btn-ghost btn-sm" onClick={() => onOpenTab('payments')}>View payment history</button>
          </div>
        </div>
      )}
      {action.key === 'staff_mark_assessment_completed' && (
        <button className="btn btn-primary btn-sm" style={{ marginTop: 10 }} onClick={onMarkAssessmentCompleted}>
          Mark assessment completed
        </button>
      )}
      {!paymentAction && action.owner === 'staff' && action.key !== 'staff_mark_assessment_completed' && tab && (
        <button className="btn btn-primary btn-sm" style={{ marginTop: 10 }} onClick={() => onOpenTab(tab)}>
          Open next action
        </button>
      )}
      {action.owner === 'scheduled' && tab && (
        <button className="btn btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={() => onOpenTab(tab)}>
          View assessment record
        </button>
      )}
    </div>
  )
}

function Section({ icon: Icon, title, children }) {
  return (
    <div style={{ marginBottom: 24 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12, paddingBottom: 8, borderBottom: '1px solid var(--border)' }}>
        <Icon size={15} style={{ color: 'var(--accent)' }} strokeWidth={2} />
        <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink)' }}>{title}</span>
      </div>
      {children}
    </div>
  )
}

// ── Main component ─────────────────────────────────────────────────────────────

export default function AdmissionDetail({ admissionId, onClose, onUpdated, classes = [] }) {
  const { user } = useAuth()
  const basePath = user?.role === 'admin_officer' ? '/admin-officer' : '/admin'

  const [adm, setAdm] = useState(null)
  const [payments, setPayments] = useState([])
  const [documentRequests, setDocumentRequests] = useState([])
  const [selectedDocumentTypes, setSelectedDocumentTypes] = useState([])
  const [documentNote, setDocumentNote] = useState('')
  const [documentRequestBusy, setDocumentRequestBusy] = useState(false)
  const [documentReviewingId, setDocumentReviewingId] = useState(null)
  const [assessmentOutcomeBusy, setAssessmentOutcomeBusy] = useState(false)
  const [onlineMeetingUrl, setOnlineMeetingUrl] = useState('')
  const [onlineMeetingInstructions, setOnlineMeetingInstructions] = useState('')
  const [onlineMeetingSaving, setOnlineMeetingSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState('info')

  // Stage controls
  const [targetStage, setTargetStage] = useState('')
  const [stageNote, setStageNote] = useState('')
  const [stageSaving, setStageSaving] = useState(false)

  // Notes
  const [noteText, setNoteText] = useState('')
  const [noteVisibility, setNoteVisibility] = useState('internal')
  const [noteSaving, setNoteSaving] = useState(false)

  // Enrolment
  const [enrolClassId, setEnrolClassId] = useState('')
  const [enrolling, setEnrolling] = useState(false)

  // Approval
  const [approving, setApproving] = useState(false)

  const stageSelectionDirty = useRef(false)

  const load = async ({ silent = false, preserveStageSelection = false } = {}) => {
    if (!silent) setLoading(true)
    try {
      const [r, pay, requests] = await Promise.all([
        api.get(`/admissions/${admissionId}`),
        api.get(`/admissions/${admissionId}/payments`).catch(() => ({ data: [] })),
        api.get(`/admissions/${admissionId}/document-requests`).catch(() => ({ data: [] })),
      ])
      setAdm(r.data)
      if (!preserveStageSelection || !stageSelectionDirty.current) {
        setTargetStage(r.data.stage)
        stageSelectionDirty.current = false
      }
      setPayments(pay.data || [])
      setDocumentRequests(requests.data || [])
    } catch {
      if (!silent) toast.error('Could not load application')
    } finally {
      if (!silent) setLoading(false)
    }
  }

  useEffect(() => {
    if (!admissionId) return
    load()
    const refresh = () => {
      if (document.visibilityState === 'visible') load({ silent: true, preserveStageSelection: true })
    }
    const timer = window.setInterval(refresh, ADMISSIONS_WORKFLOW.refreshIntervalMs)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [admissionId])

  // Close on Escape key
  useEffect(() => {
    const handler = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  const handlePaymentDecision = async (paymentId, verification_status) => {
    const rejection_reason = verification_status === 'rejected'
      ? window.prompt('Enter the reason for rejecting this payment:') : undefined
    if (verification_status === 'rejected' && !rejection_reason?.trim()) return
    try {
      const response = await api.patch(`/admissions/${admissionId}/payments/${paymentId}/verify`, {
        verification_status, rejection_reason: rejection_reason?.trim(),
      })
      const parentStatus = response.data.parent_notification?.status
      toast.success(verification_status === 'verified' ? 'Payment verified' : 'Payment rejected')
      if (parentStatus === 'sent') toast.success('Parent notified by email')
      else if (parentStatus === 'failed') toast.error(`Payment saved, but parent email failed: ${response.data.parent_notification.reason}`)
      else if (parentStatus === 'not_configured') toast.error('Payment saved, but the email provider is not configured')
      await load()
      onUpdated?.()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not update payment')
    }
  }

  const handleRequestDocument = async () => {
    if (documentRequestBusy) return
    if (!selectedDocumentTypes.length) {
      toast.error('Select at least one document to request')
      return
    }
    setDocumentRequestBusy(true)
    try {
      const r = await api.post(`/admissions/${admissionId}/document-requests`, {
        doc_types: selectedDocumentTypes,
        note: documentNote.trim() || undefined,
      })
      const count = r.data.requested_count || r.data.requests?.length || selectedDocumentTypes.length
      toast.success(`${count} document request${count === 1 ? '' : 's'} created`)
      if (r.data.parent_notification?.status === 'sent') {
        toast.success('One combined email sent to the parent')
      } else if (r.data.parent_notification?.status === 'failed') {
        toast.error(`Requests saved, but email failed: ${r.data.parent_notification.reason}`)
      } else if (r.data.parent_notification?.status === 'not_configured') {
        toast.error('Requests saved, but the email provider is not configured')
      }
      setSelectedDocumentTypes([])
      setDocumentNote('')
      await load()
      onUpdated?.()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not create document requests')
    } finally {
      setDocumentRequestBusy(false)
    }
  }

  const handleDocumentReview = async (doc, review_status) => {
    if (documentReviewingId) return
    const review_note = review_status === 'rejected'
      ? window.prompt('Explain why this document needs to be replaced:')?.trim()
      : undefined
    if (review_status === 'rejected' && !review_note) {
      toast.error('A reason is required when requesting a replacement')
      return
    }
    setDocumentReviewingId(doc.id)
    try {
      const r = await api.patch(`/admissions/${admissionId}/documents/${doc.id}/review`, {
        review_status, review_note,
      })
      toast.success(review_status === 'approved' ? 'Document approved' : 'Document rejected and replacement requested')
      if (r.data.parent_notification?.status === 'sent') toast.success('Parent notified by email')
      else if (r.data.parent_notification?.status === 'failed') toast.error(`Review saved, but parent email failed: ${r.data.parent_notification.reason}`)
      else if (r.data.parent_notification?.status === 'not_configured') toast.error('Review saved, but the email provider is not configured')
      await load()
      onUpdated?.()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not review document')
    } finally {
      setDocumentReviewingId(null)
    }
  }
  const handleCancelDocumentRequest = async (requestId) => {
    try {
      await api.patch(`/admissions/${admissionId}/document-requests/${requestId}/cancel`)
      toast.success('Document request cancelled')
      await load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not cancel document request')
    }
  }

  const handleMarkAssessmentCompleted = async () => {
    if (!adm?.assessments?.length || stageSaving) return
    const latestAssessment = [...adm.assessments]
      .filter(item => item.attendance !== 'cancelled')
      .sort((a, b) => `${b.scheduled_date}T${String(b.scheduled_time || '').slice(0, 5)}`.localeCompare(`${a.scheduled_date}T${String(a.scheduled_time || '').slice(0, 5)}`))[0]
    if (!latestAssessment?.id) {
      toast.error('No active assessment booking was found')
      return
    }
    setStageSaving(true)
    try {
      await api.patch(`/admissions/${admissionId}/stage`, {
        stage: 'assessment_completed',
        note: 'Booked assessment completed; outcome ready to record.',
      })
      toast.success('Assessment marked completed. Record the outcome.')
      await load()
      setActiveTab('assessment')
      onUpdated?.()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not mark assessment completed')
    } finally {
      setStageSaving(false)
    }
  }

  const handleSaveOnlineMeetingDetails = async () => {
    const assessment = flow.assessment
    const meetingUrl = onlineMeetingUrl.trim() || assessment?.meeting_url || ''
    if (!assessment?.id || assessment.delivery_mode !== 'online') {
      toast.error('No active online assessment booking was found')
      return
    }
    if (!/^https:\/\//i.test(meetingUrl)) {
      toast.error('Enter a secure HTTPS meeting link')
      return
    }
    if (onlineMeetingSaving) return
    setOnlineMeetingSaving(true)
    try {
      const response = await api.patch(
        `/admissions/${admissionId}/assessments/${assessment.id}/online-details`,
        {
          meeting_url: meetingUrl,
          meeting_instructions: onlineMeetingInstructions.trim() || assessment.meeting_instructions || undefined,
        }
      )
      toast.success('Online joining details saved')
      if (response.data.parent_notification?.status === 'sent') {
        toast.success('Joining link emailed to parent')
      } else if (response.data.parent_notification?.status === 'failed') {
        toast.error(`Link saved, but parent email failed: ${response.data.parent_notification.reason}`)
      } else if (response.data.parent_notification?.status === 'not_configured') {
        toast.error('Link saved, but the email provider is not configured')
      }
      setOnlineMeetingUrl(meetingUrl)
      await load()
      onUpdated?.()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not share online joining details')
    } finally {
      setOnlineMeetingSaving(false)
    }
  }

  const handleAssessmentOutcome = async (outcome) => {
    const assessment = [...(adm?.assessments || [])]
      .filter(item => item.attendance !== 'cancelled')
      .sort((a, b) => `${String(b.scheduled_date).slice(0, 10)}T${String(b.scheduled_time || '').slice(0, 5)}`.localeCompare(`${String(a.scheduled_date).slice(0, 10)}T${String(a.scheduled_time || '').slice(0, 5)}`))[0]
    if (!assessment?.id || assessmentOutcomeBusy) {
      toast.error('No booked assessment is available to record a result')
      return
    }
    setAssessmentOutcomeBusy(true)
    try {
      const r = await api.patch(`/admissions/${admissionId}/assessments/${assessment.id}/outcome`, { outcome })
      toast.success(outcome === 'passed' ? 'Assessment passed. Document collection is now open.' : 'Assessment result recorded')
      if (r.data.parent_notification?.status === 'sent') toast.success('Parent notified by email')
      else if (r.data.parent_notification?.status === 'failed') toast.error(`Result saved, but parent email failed: ${r.data.parent_notification.reason}`)
      else if (r.data.parent_notification?.status === 'not_configured') toast.error('Result saved, but the email provider is not configured')
      await load()
      onUpdated?.()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not record assessment result')
    } finally {
      setAssessmentOutcomeBusy(false)
    }
  }

  const handleStaffDownload = async (doc) => {
    try {
      const r = await api.get(`/admissions/${admissionId}/documents/${doc.id}/download`)
      if (r.data?.url) window.open(r.data.url, '_blank', 'noopener,noreferrer')
      else toast.error('A secure download link was not returned')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not download document')
    }
  }

  const handleStageChange = async () => {
    if (targetStage === adm.stage || stageSaving) return
    setStageSaving(true)
    try {
      const response = await api.patch(`/admissions/${admissionId}/stage`, { stage: targetStage, note: stageNote || undefined })
      toast.success(`Stage updated to "${STAGE_LABELS[targetStage]}"`)
      if (response.data.parent_notification?.status === 'sent') {
        toast.success('Parent notification email sent')
      } else if (response.data.parent_notification?.status === 'failed') {
        toast.error(`Stage saved, but parent email failed: ${response.data.parent_notification.reason}`)
      } else if (response.data.parent_notification?.status === 'skipped') {
        toast.error('Stage saved, but no parent email address is recorded')
      } else if (response.data.parent_notification?.status === 'not_configured') {
        toast.error('Stage saved, but the email provider is not configured')
      }
      setStageNote('')
      stageSelectionDirty.current = false
      await load()
      onUpdated?.()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update stage')
    } finally {
      setStageSaving(false)
    }
  }

  const handleApprove = async () => {
    if (approving) return
    setApproving(true)
    try {
      const r = await api.put(`/admissions/${admissionId}/status`, {
        status: 'approved',
      })
      toast.success(r.data.student ? `Student record created: ${r.data.student?.student_number || r.data.student_number}` : 'Application approved')
      if (r.data.parent_notification?.status === 'sent') toast.success('Parent emailed: K1,000 registration fee is now due')
      else if (r.data.parent_notification?.status === 'failed') toast.error(`Approved, but parent email failed: ${r.data.parent_notification.reason}`)
      else if (r.data.parent_notification?.status === 'not_configured') toast.error('Approved, but the email provider is not configured')
      await load()
      onUpdated?.()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to approve')
    } finally {
      setApproving(false)
    }
  }

  const handleReject = async () => {
    try {
      const r = await api.put(`/admissions/${admissionId}/status`, { status: 'rejected' })
      toast.success('Application rejected')
      if (r.data.parent_notification?.status === 'sent') toast.success('Parent notified by email')
      else if (r.data.parent_notification?.status === 'failed') toast.error(`Application rejected, but parent email failed: ${r.data.parent_notification.reason}`)
      else if (r.data.parent_notification?.status === 'not_configured') toast.error('Application rejected, but the email provider is not configured')
      await load()
      onUpdated?.()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to reject')
    }
  }

  const handleEnrol = async () => {
    if (!enrolClassId) { toast.error('Select a class first'); return }
    if (enrolling) return
    setEnrolling(true)
    try {
      const r = await api.post(`/admissions/${admissionId}/enrol`, { class_id: enrolClassId })
      toast.success(`Student enrolled in class`)
      setEnrolClassId('')
      await load()
      onUpdated?.()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to enrol')
    } finally {
      setEnrolling(false)
    }
  }

  const handleAddNote = async () => {
    if (!noteText.trim() || noteSaving) return
    setNoteSaving(true)
    try {
      await api.post(`/admissions/${admissionId}/notes`, { note: noteText.trim(), visibility: noteVisibility })
      toast.success('Note added')
      setNoteText('')
      await load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to add note')
    } finally {
      setNoteSaving(false)
    }
  }

  const isTerminal = adm?.stage === 'enrolled' || adm?.stage === 'rejected'
  const isApproved = adm?.status === 'approved'
  const isEnrolmentPending = ['enrolment_pending', 'class_placement_pending'].includes(adm?.stage)
  const isPending = adm?.status === 'pending'
  const targetIntakeYear = String(adm?.academic_year_target || '').match(/(?:19|20|21)\d{2}/)?.[0] || ''
  const enrolmentClasses = targetIntakeYear
    ? classes.filter(c => !c.academic_year_id || String(c.academic_year_name || '').includes(targetIntakeYear))
    : classes

  // Keep the dropdown in the application's actual sequence. Parents, not
  // staff, create the assessment booking after the verified K300 payment.
  const activeDocumentRequests = documentRequests.filter(r => r.status !== 'cancelled')
  const documentRequestsComplete = activeDocumentRequests.length > 0 && activeDocumentRequests.every(r => r.status === 'fulfilled' && adm?.documents?.some(d => d.id === r.fulfilled_doc_id && d.review_status === 'approved'))
  const flow = deriveAdmissionsFlow({
    admission: adm || {},
    payments,
    documentRequests,
    documents: adm?.documents || [],
    audience: 'staff',
  })
  const stageOptions = STAGE_TRANSITIONS[adm?.stage] || []
  const availableStages = isApproved
    ? ['approved', 'enrolment_pending']
    : [...new Set([adm?.stage, ...stageOptions].filter(Boolean))]
      .filter(s => !(adm?.stage === 'documents_required' && s === 'decision_pending' && !documentRequestsComplete))
      .filter(s => s !== 'assessment_completed' || flow.action.key === 'staff_mark_assessment_completed')
  const nextStageOptions = availableStages.filter(stage => stage !== adm?.stage)
  const openDocumentTypes = new Set(documentRequests.filter(request => request.status === 'open').map(request => request.doc_type))
  const availableDocumentTypes = Object.entries(DOC_TYPE_LABELS).filter(([type]) => !openDocumentTypes.has(type))
  const allAvailableDocumentsSelected = availableDocumentTypes.length > 0 && availableDocumentTypes.every(([type]) => selectedDocumentTypes.includes(type))
  const toggleDocumentType = type => setSelectedDocumentTypes(current =>
    current.includes(type) ? current.filter(value => value !== type) : [...current, type]
  )
  const toggleAllAvailableDocuments = () => setSelectedDocumentTypes(
    allAvailableDocumentsSelected ? [] : availableDocumentTypes.map(([type]) => type)
  )
  const stageGuidance = STAGE_CONFIG[adm?.stage]?.staffNextAction || STAGE_CONFIG[adm?.stage]?.parentAction || ''
  const assessmentPaymentVerified = payments.some(p => p.fee_type === 'assessment' && p.verification_status === 'verified')
  const registrationPaymentVerified = payments.some(p => p.fee_type === 'registration' && p.verification_status === 'verified')
  return (
    <>
      {/* Backdrop */}
      <div
        className="admission-detail-backdrop"
        onClick={onClose}
        aria-hidden="true"
        style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.3)', zIndex: 100 }}
      />

      {/* Panel */}
      <div
        className="admission-detail-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Admission application details"
        style={{
        position: 'fixed', top: 0, right: 0, bottom: 0, zIndex: 101,
        width: 'min(560px, 100vw)',
        background: 'var(--surface)',
        boxShadow: '-4px 0 24px rgba(0,0,0,0.12)',
        display: 'flex', flexDirection: 'column',
        overflow: 'hidden',
      }}>

        {/* Header */}
        <div className="admission-detail-header" style={{ padding: '16px 20px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          {loading ? (
            <div style={{ color: 'var(--muted)', fontSize: 14 }}>Loading…</div>
          ) : adm ? (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 18, color: 'var(--ink)' }}>
                    {adm.first_name} {adm.last_name}
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    {adm.application_reference && (
                      <span style={{ fontSize: 12, color: 'var(--muted)', fontFamily: 'monospace', background: 'var(--bg)', padding: '2px 6px', borderRadius: 4, border: '1px solid var(--border)' }}>
                        {adm.application_reference}
                      </span>
                    )}
                    <span className={`badge ${STAGE_COLORS[STAGE_CONFIG[adm.stage]?.variant] || 'badge-gray'}`} style={{ textTransform: 'capitalize' }}>
                      {STAGE_LABELS[adm.stage] || adm.stage}
                    </span>
                    {adm.student_id && (
                      <Link to={`${basePath}/students/${adm.student_id}`} className="btn btn-ghost btn-sm" style={{ fontSize: 12, padding: '2px 8px' }}>
                        View student <ChevronRight size={11} />
                      </Link>
                    )}
                  </div>
                </div>
                <button className="btn btn-ghost btn-sm" onClick={onClose} style={{ marginLeft: 8, flexShrink: 0 }}>
                  <X size={16} strokeWidth={2} />
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {/* Tabs */}
        {adm && (
          <div className="admission-detail-tabs" style={{ display: 'flex', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
            {[
              { key: 'info',      label: 'Application' },
              ...(adm.assessments?.length ? [{ key: 'assessment', label: 'Assessment' }] : []),
              { key: 'documents', label: `Documents${adm.documents?.length ? ` (${adm.documents.length})` : ''}` },
              { key: 'payments',  label: `Payments${payments.length ? ` (${payments.length})` : ''}` },
              { key: 'activity',  label: `Activity${adm.activity?.length ? ` (${adm.activity.length})` : ''}` },
              { key: 'notes',     label: 'Notes' },
              ...((!isTerminal) ? [{ key: 'actions', label: 'Actions' }] : []),
            ].map(tab => (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                style={{
                  padding: '10px 16px',
                  fontSize: 13,
                  fontWeight: activeTab === tab.key ? 600 : 400,
                  color: activeTab === tab.key ? 'var(--accent)' : 'var(--muted)',
                  background: 'none',
                  border: 'none',
                  borderBottom: activeTab === tab.key ? '2px solid var(--accent)' : '2px solid transparent',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        {adm && <WorkflowProgress flow={flow} />}
        {adm && (
          <WorkflowActionCard
            flow={flow}
            onVerifyPayment={handlePaymentDecision}
            onRejectPayment={handlePaymentDecision}
            onOpenTab={setActiveTab}
            onMarkAssessmentCompleted={handleMarkAssessmentCompleted}
          />
        )}

        {/* Body */}
        <div className="admission-detail-body" style={{ flex: 1, overflowY: 'auto', padding: '20px' }}>
          {loading && <div style={{ color: 'var(--muted)', textAlign: 'center', paddingTop: 40 }}>Loading…</div>}

          {adm && activeTab === 'info' && (
            <>
              <Section icon={User} title="Child Information">
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
                  <Field label="First Name"    value={adm.first_name} />
                  <Field label="Last Name"     value={adm.last_name} />
                  <Field label="Date of Birth" value={fmt(adm.date_of_birth)} />
                  <Field label="Gender"        value={adm.gender} />
                  <Field label="Nationality"   value={adm.nationality} />
                </div>
              </Section>

              <Section icon={User} title="Parent / Guardian">
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
                  <Field label="Name"             value={adm.parent_name} />
                  <Field label="Relationship"      value={adm.relationship_to_child} />
                  <Field label="Phone"             value={adm.parent_phone} />
                  <Field label="Email"             value={adm.parent_email} />
                  <Field label="Alternate Contact" value={adm.alternate_contact} />
                </div>
              </Section>

              <Section icon={BookOpen} title="Academic Preferences">
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
                  <Field label="Grade Applied"       value={adm.grade_applied} />
                  <Field label="Academic Year"        value={adm.academic_year_target} />
                  <Field label="Campus"               value={adm.campus} />
                  <Field label="Preferred Start Date" value={fmt(adm.preferred_start_date)} />
                </div>
              </Section>

              <Section icon={School} title="Previous Education">
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
                  <Field label="Previous School"       value={adm.previous_school} />
                  <Field label="Previous Grade"        value={adm.previous_grade} />
                </div>
                {adm.previous_school_reason && (
                  <Field label="Reason for Leaving" value={adm.previous_school_reason} />
                )}
              </Section>

              {adm.documents?.length > 0 && (
                <Section icon={FileText} title={`Documents (${adm.documents.length})`}>
                  {adm.documents.map(d => (
                    <div key={d.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
                      <div>
                        <div style={{ fontSize: 13, color: 'var(--ink)', fontWeight: 500 }}>{d.original_filename || d.doc_type}</div>
                        <div style={{ fontSize: 11, color: 'var(--muted)' }}>{d.doc_type} · {fmt(d.uploaded_at)}</div>
                      </div>
                    </div>
                  ))}
                </Section>
              )}

              <Section icon={Clock} title="Timestamps">
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
                  <Field label="Applied"    value={fmtDateTime(adm.applied_at)} />
                  <Field label="Submitted"  value={fmtDateTime(adm.submitted_at)} />
                  <Field label="Reviewed"   value={fmtDateTime(adm.reviewed_at)} />
                </div>
              </Section>
            </>
          )}

          {adm && activeTab === 'assessment' && (
            <Section icon={Clock} title="Assessment Record">
              {!adm.assessments?.length && (
                <p style={{ color: 'var(--muted)', fontSize: 13 }}>No assessment has been booked yet.</p>
              )}
              {(adm.assessments || []).map(assessment => (
                <div key={assessment.id} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12, marginBottom: 12 }}>
                  <Field label="Format" value={assessment.delivery_mode === 'online' ? 'Online assessment' : 'At school'} />
                  <Field label="Scheduled date" value={fmt(assessment.scheduled_date)} />
                  <Field label="Scheduled time" value={String(assessment.scheduled_time || '').slice(0, 5)} />
                  {assessment.delivery_mode === 'online' ? (
                    <>
                      <Field label="Online joining link" value={assessment.meeting_url || 'Not shared with parent yet'} />
                      {assessment.meeting_url && (
                        <a href={assessment.meeting_url} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm" style={{ marginBottom: 10, display: 'inline-flex' }}>
                          Open online meeting
                        </a>
                      )}
                      {assessment.meeting_instructions && <Field label="Joining instructions" value={assessment.meeting_instructions} />}
                    </>
                  ) : (
                    <Field label="Location" value={assessment.location || 'Pebbles College International School'} />
                  )}
                  <Field label="Attendance" value={assessment.attendance || '—'} />
                  <Field label="Outcome" value={assessment.outcome || 'Awaiting result'} />
                </div>
              ))}
              {flow.assessment?.delivery_mode === 'online' && adm.stage === 'assessment_scheduled' && (
                <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 14, marginBottom: 18, background: 'var(--bg)' }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--ink)', marginBottom: 5 }}>
                    {flow.assessment.meeting_url ? 'Update online joining details' : 'Share online joining details'}
                  </div>
                  <p style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.5, marginBottom: 12 }}>
                    The parent selected an online assessment. Add a secure meeting link and optional instructions. Saving sends the joining details to the parent by email and displays them in their portal.
                  </p>
                  <label className="form-label" htmlFor="online-assessment-url">Secure meeting link (HTTPS)</label>
                  <input
                    id="online-assessment-url"
                    type="url"
                    className="form-control"
                    placeholder="https://meet.google.com/…"
                    value={onlineMeetingUrl || flow.assessment.meeting_url || ''}
                    onChange={e => setOnlineMeetingUrl(e.target.value)}
                    style={{ marginBottom: 10 }}
                  />
                  <label className="form-label" htmlFor="online-assessment-instructions">Joining instructions (optional)</label>
                  <textarea
                    id="online-assessment-instructions"
                    className="form-control"
                    rows={3}
                    maxLength={2000}
                    placeholder="For example: Join five minutes early. A parent or guardian should be present."
                    value={onlineMeetingInstructions || flow.assessment.meeting_instructions || ''}
                    onChange={e => setOnlineMeetingInstructions(e.target.value)}
                    style={{ marginBottom: 10, resize: 'vertical' }}
                  />
                  <button className="btn btn-primary" disabled={onlineMeetingSaving || !(onlineMeetingUrl.trim() || flow.assessment.meeting_url)} onClick={handleSaveOnlineMeetingDetails}>
                    {onlineMeetingSaving ? 'Sharing details…' : flow.assessment.meeting_url ? 'Update and email joining details' : 'Share joining details with parent'}
                  </button>
                </div>
              )}
              {adm.stage === 'assessment_completed' && flow.assessment && !flow.assessment.outcome && (
                <div>
                  <p style={{ color: 'var(--muted)', fontSize: 13, marginBottom: 12 }}>
                    Record the assessment result. Passing moves the application to Documents Requested and enables parent uploads. Not passing records the unsuccessful result.
                  </p>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button className="btn btn-primary" disabled={assessmentOutcomeBusy} onClick={() => handleAssessmentOutcome('passed')}>
                      {assessmentOutcomeBusy ? 'Saving…' : 'Passed'}
                    </button>
                    <button className="btn btn-danger" disabled={assessmentOutcomeBusy} onClick={() => handleAssessmentOutcome('failed')}>
                      {assessmentOutcomeBusy ? 'Saving…' : 'Not passed'}
                    </button>
                  </div>
                </div>
              )}
            </Section>
          )}
          {adm && activeTab === 'documents' && (
            <div>
              {adm.stage === 'documents_required' && (
                <Section icon={FileText} title="Request Supporting Documents">
                  <p style={{ color: 'var(--muted)', fontSize: 13, marginBottom: 12 }}>
                    Select all documents the parent needs. Each selection becomes its own upload checklist item, but the parent receives one combined email for this batch.
                  </p>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                    <strong style={{ fontSize: 12, color: 'var(--ink)' }}>
                      {selectedDocumentTypes.length} selected
                    </strong>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={toggleAllAvailableDocuments}
                      disabled={!availableDocumentTypes.length || documentRequestBusy}
                    >
                      {allAvailableDocumentsSelected ? 'Clear selection' : 'Select all available'}
                    </button>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, marginBottom: 14 }}>
                    {Object.entries(DOC_TYPE_LABELS).map(([value, label]) => {
                      const alreadyOpen = openDocumentTypes.has(value)
                      const selected = selectedDocumentTypes.includes(value)
                      return (
                        <label
                          key={value}
                          style={{
                            display: 'flex', alignItems: 'center', gap: 9,
                            padding: '10px 11px', minWidth: 0,
                            border: `1px solid ${selected ? 'var(--accent)' : 'var(--border)'}`,
                            borderRadius: 8,
                            background: selected ? 'var(--accent-soft, #eef3ff)' : 'var(--surface)',
                            cursor: alreadyOpen || documentRequestBusy ? 'not-allowed' : 'pointer',
                            opacity: alreadyOpen ? 0.6 : 1,
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={selected}
                            disabled={alreadyOpen || documentRequestBusy}
                            onChange={() => toggleDocumentType(value)}
                          />
                          <span style={{ minWidth: 0, flex: 1, fontSize: 12, fontWeight: 600, color: 'var(--ink)' }}>{label}</span>
                          {alreadyOpen && <span className="badge badge-gray" style={{ flexShrink: 0, fontSize: 9 }}>Already open</span>}
                        </label>
                      )
                    })}
                  </div>
                  <label className="form-label">Instructions for parent (optional)</label>
                  <textarea className="form-control" rows={2} value={documentNote} onChange={e => setDocumentNote(e.target.value)} placeholder="For example: Upload clear, readable copies of all requested documents." style={{ marginBottom: 10 }} />
                  <button className="btn btn-primary btn-sm" disabled={documentRequestBusy || !selectedDocumentTypes.length} onClick={handleRequestDocument}>
                    {documentRequestBusy
                      ? 'Creating requests and sending one email…'
                      : `Send one email for ${selectedDocumentTypes.length || 'selected'} document${selectedDocumentTypes.length === 1 ? '' : 's'}`}
                  </button>
                </Section>
              )}
              <Section icon={FileText} title="Document Requests">
                {documentRequests.length === 0 ? (
                  <p style={{ color: 'var(--muted)', fontSize: 13 }}>No supporting documents have been requested yet.</p>
                ) : documentRequests.map(request => (
                  <div key={request.id} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12, marginBottom: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <strong style={{ fontSize: 13, color: 'var(--ink)' }}>{DOC_TYPE_LABELS[request.doc_type] || request.doc_type}</strong>
                      <span className={request.status === 'fulfilled' ? 'badge badge-green' : request.status === 'open' ? 'badge badge-amber' : 'badge badge-gray'}>
                        {request.status === 'fulfilled'
                          ? (adm.documents?.find(d => d.id === request.fulfilled_doc_id)?.review_status === 'approved' ? 'Approved' : 'Uploaded · Awaiting review')
                          : request.status === 'open'
                            ? (adm.documents?.some(d => d.doc_type === request.doc_type && d.review_status === 'rejected') ? 'Replacement required' : 'Awaiting upload')
                            : 'Cancelled'}
                      </span>
                    </div>
                    {request.note && <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 6 }}>{request.note}</p>}
                    {request.fulfilled_at && <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>Uploaded {fmtDateTime(request.fulfilled_at)}</p>}
                    {request.status === 'open' && (
                      <button className="btn btn-ghost btn-sm" style={{ marginTop: 8 }} onClick={() => handleCancelDocumentRequest(request.id)}>Cancel request</button>
                    )}
                  </div>
                ))}
              </Section>
              <Section icon={FileText} title={`Uploaded Documents (${adm.documents?.length || 0})`}>
                {!adm.documents?.length ? (
                  <p style={{ color: 'var(--muted)', fontSize: 13 }}>No files have been uploaded yet.</p>
                ) : adm.documents.map(doc => (
                  <div key={doc.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 13, color: 'var(--ink)', fontWeight: 500 }}>{doc.original_filename || DOC_TYPE_LABELS[doc.doc_type] || doc.doc_type}</div>
                      <div style={{ fontSize: 11, color: 'var(--muted)' }}>{DOC_TYPE_LABELS[doc.doc_type] || doc.doc_type} · {fmtDateTime(doc.uploaded_at)}</div>
                      <div style={{ fontSize: 12, marginTop: 5, color: doc.review_status === 'approved' ? 'var(--success, #15803d)' : doc.review_status === 'rejected' ? 'var(--danger, #b91c1c)' : 'var(--muted)' }}>
                        {doc.review_status === 'approved' ? 'Approved by school' : doc.review_status === 'rejected' ? 'Replacement requested' : 'Awaiting school review'}
                      </div>
                      {doc.review_note && <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>Feedback: {doc.review_note}</div>}
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                      <button className="btn btn-ghost btn-sm" onClick={() => handleStaffDownload(doc)}>Download</button>
                      {doc.review_status === 'pending' && (
                        <>
                          <button className="btn btn-primary btn-sm" disabled={documentReviewingId === doc.id} onClick={() => handleDocumentReview(doc, 'approved')}>Approve</button>
                          <button className="btn btn-danger btn-sm" disabled={documentReviewingId === doc.id} onClick={() => handleDocumentReview(doc, 'rejected')}>Reject</button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </Section>
            </div>
          )}

          {adm && activeTab === 'payments' && (
            <Section icon={Wallet} title="Manual Fee Payments">
              <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 14 }}>
                Verify the payment against the school's cashbook, mobile-money statement or bank record before approving it.
              </div>
              {payments.length === 0 ? (
                <div style={{ color: 'var(--muted)', fontSize: 14 }}>No payment submissions recorded.</div>
              ) : payments.map(p => (
                <div key={p.id} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12, marginBottom: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                    <strong style={{ color: 'var(--ink)', fontSize: 14 }}>{p.fee_type === 'assessment' ? 'Assessment Fee · K300' : 'Registration Fee · K1,000'}</strong>
                    <span className={p.verification_status === 'verified' ? 'badge badge-green' : p.verification_status === 'rejected' ? 'badge badge-red' : 'badge badge-amber'}>{p.verification_status}</span>
                  </div>
                  <Field label="Method" value={String(p.payment_method || '').replace(/_/g, ' ')} />
                  <Field label="Transaction reference" value={p.transaction_reference} />
                  <Field label="Receipt number" value={p.receipt_number} />
                  <Field label="Amount submitted" value={`K${Number(p.amount_paid).toLocaleString('en-ZM')}`} />
                  <Field label="Submitted" value={fmtDateTime(p.created_at)} />
                  {p.rejection_reason && <Field label="Rejection reason" value={p.rejection_reason} />}

                </div>
              ))}
            </Section>
          )}

          {adm && activeTab === 'activity' && (
            <div>
              {(!adm.activity || adm.activity.length === 0) ? (
                <div style={{ color: 'var(--muted)', textAlign: 'center', paddingTop: 20, fontSize: 14 }}>No activity yet</div>
              ) : (
                <div style={{ position: 'relative' }}>
                  {[...adm.activity].reverse().map((act, i) => (
                    <div key={act.id} style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
                      <div style={{ flexShrink: 0, width: 28, height: 28, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14 }}>
                        {ACTION_ICONS[act.action] || '•'}
                      </div>
                      <div style={{ flex: 1, paddingTop: 2 }}>
                        <div style={{ fontSize: 13, color: 'var(--ink)', fontWeight: 500, textTransform: 'capitalize' }}>
                          {act.action.replace(/_/g, ' ')}
                        </div>
                        {act.note && (
                          <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 2, fontStyle: 'italic' }}>"{act.note}"</div>
                        )}
                        <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>
                          {act.actor_role} · {fmtDateTime(act.created_at)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {adm && activeTab === 'notes' && (
            <div>
              {/* Add note */}
              <div style={{ marginBottom: 24 }}>
                <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10, color: 'var(--ink)' }}>Add Note</div>
                <textarea
                  className="form-control"
                  rows={3}
                  placeholder="Write a note…"
                  value={noteText}
                  onChange={e => setNoteText(e.target.value)}
                  style={{ marginBottom: 8, resize: 'vertical' }}
                />
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <select className="form-control" value={noteVisibility} onChange={e => setNoteVisibility(e.target.value)} style={{ maxWidth: 160 }}>
                    <option value="internal">Internal only</option>
                    <option value="visible">Visible to parent</option>
                  </select>
                  <button className="btn btn-primary btn-sm" disabled={!noteText.trim() || noteSaving} onClick={handleAddNote}>
                    <MessageSquare size={13} strokeWidth={2} /> Add note
                  </button>
                </div>
              </div>

              {/* Existing notes */}
              {adm.activity?.filter(a => a.action === 'note_added' || a.action === 'internal_note').length === 0 ? (
                <div style={{ color: 'var(--muted)', fontSize: 14 }}>No notes yet</div>
              ) : (
                [...adm.activity].filter(a => a.action === 'note_added' || a.action === 'internal_note').reverse().map(act => (
                  <div key={act.id} style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 8, padding: '12px 14px', marginBottom: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                      <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                        {act.action === 'internal_note' ? '🔒 Internal' : '💬 Visible to parent'}
                      </span>
                      <span style={{ fontSize: 11, color: 'var(--muted)' }}>{fmtDateTime(act.created_at)}</span>
                    </div>
                    <div style={{ fontSize: 14, color: 'var(--ink)' }}>{act.note}</div>
                  </div>
                ))
              )}
            </div>
          )}

          {adm && activeTab === 'actions' && !isTerminal && (
            <div>
              {/* Approve / Reject for pending applications */}
              {isPending && adm.stage === 'decision_pending' && (
                <div style={{ marginBottom: 28 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 12, color: 'var(--ink)' }}>Approve Application</div>
                  <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 12 }}>
                    Approving records the decision and sends the parent the K1,000 registration instructions. Class placement is completed later, after the school verifies the registration payment.
                  </div>
                  {!assessmentPaymentVerified && (
                    <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 10 }}>
                      Approval is locked until the K300 non-refundable assessment fee is verified in the Payments tab.
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="btn btn-primary" disabled={approving || !assessmentPaymentVerified} onClick={handleApprove}>
                      <UserCheck size={14} strokeWidth={2} /> {approving ? 'Approving…' : 'Approve'}
                    </button>
                    <button className="btn btn-danger" onClick={handleReject}>Reject</button>
                  </div>
                </div>
              )}

              {/* Enrol pending students */}
              {isEnrolmentPending && (
                <div style={{ marginBottom: 28, padding: 16, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 8 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10, color: 'var(--ink)' }}>Assign Class & Enrol</div>
                  <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 12 }}>
                    {registrationPaymentVerified
                      ? 'The K1,000 registration payment is verified. Select the correct class for the intake year and complete enrolment.'
                      : 'This student has passed the assessment decision. The K1,000 registration payment must be verified before final enrolment and class placement.'}
                  </div>
                  <div className={registrationPaymentVerified ? 'badge badge-green' : 'badge badge-amber'} style={{ display: 'inline-block', marginBottom: 12 }}>
                    Registration payment {registrationPaymentVerified ? 'verified' : 'awaiting verification'}
                  </div>
                  <select className="form-control" value={enrolClassId} onChange={e => setEnrolClassId(e.target.value)} style={{ marginBottom: 10 }}>
                    <option value="">
                      {enrolmentClasses.length
                        ? 'Select a class…'
                        : targetIntakeYear
                          ? 'No classes configured for ' + targetIntakeYear + ' intake'
                          : 'No classes configured'}
                    </option>
                    {enrolmentClasses.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.name}{c.grade_name ? ` — ${c.grade_name}` : ''}{c.academic_year_name ? ` (${c.academic_year_name})` : ''}
                      </option>
                    ))}
                  </select>
                  {!enrolmentClasses.length && (
                    <div role="status" style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 12 }}>
                      {targetIntakeYear
                        ? 'There are no class sections configured for the ' + targetIntakeYear + ' intake. Set up that academic year and its class sections before enrolling.'
                        : 'There are no class sections configured for this school. Add classes in Academics before enrolling.'}
                    </div>
                  )}
                  <button className="btn btn-primary" disabled={!enrolmentClasses.length || !enrolClassId || enrolling || !registrationPaymentVerified} onClick={handleEnrol}>
                    {enrolling ? 'Enrolling…' : !registrationPaymentVerified ? 'Awaiting K1,000 verification' : 'Enrol Student'}
                  </button>
                </div>
              )}

              {isPending && adm.stage !== 'decision_pending' && <div style={{ padding: 12, borderRadius: 8, background: 'var(--bg)', color: 'var(--muted)', fontSize: 13, marginBottom: 20 }}>The admission decision unlocks after the assessment is passed, every requested document is approved, and the application reaches Decision Pending.</div>}

              {/* Stage controls show only actions that can move the shared application forward. */}
              {!isApproved && !isEnrolmentPending && nextStageOptions.length > 0 && (
                <div style={{ marginBottom: 28 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10, color: 'var(--ink)' }}>Advance Stage</div>
                  <select
                    className="form-control"
                    value={nextStageOptions.includes(targetStage) ? targetStage : ''}
                    onChange={e => {
                      stageSelectionDirty.current = true
                      setTargetStage(e.target.value)
                    }}
                    style={{ marginBottom: 8 }}
                  >
                    <option value="">Choose the next stage…</option>
                    {nextStageOptions.map(stage => (
                      <option key={stage} value={stage}>{STAGE_LABELS[stage] || stage}</option>
                    ))}
                  </select>
                  {stageGuidance && <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 10, lineHeight: 1.5 }}>{stageGuidance}</div>}
                  <textarea
                    className="form-control"
                    rows={2}
                    placeholder="Optional note for this stage change…"
                    value={stageNote}
                    onChange={e => setStageNote(e.target.value)}
                    style={{ marginBottom: 8, resize: 'vertical' }}
                  />
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={!nextStageOptions.includes(targetStage) || stageSaving}
                    onClick={handleStageChange}
                  >
                    {stageSaving ? 'Saving…' : 'Update Stage'}
                  </button>
                </div>
              )}
              {!isApproved && !isEnrolmentPending && nextStageOptions.length === 0 && stageGuidance && (
                <div style={{ marginBottom: 28, padding: 14, border: '1px solid var(--border)', borderRadius: 8, background: 'var(--bg)' }}>
                  <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink)', marginBottom: 5 }}>Next workflow action</div>
                  <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 }}>{stageGuidance}</div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  )
}
