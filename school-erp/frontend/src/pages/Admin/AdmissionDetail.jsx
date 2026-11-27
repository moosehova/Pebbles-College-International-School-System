import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { X, ChevronRight, FileText, User, BookOpen, School, Clock, MessageSquare, UserCheck, Wallet } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { useAuth } from '../../context/AuthContext'

// ── Constants ─────────────────────────────────────────────────────────────────

const STAGE_LABELS = {
  enquiry:              'Enquiry Received',
  submitted:            'Submitted',
  under_review:         'Under Review',
  documents_required:   'Documents Required',
  assessment_invited:   'Assessment Invited',
  assessment_scheduled: 'Assessment Scheduled',
  assessment_completed: 'Assessment Completed',
  decision_pending:     'Decision Pending',
  approved:             'Approved',
  registration_pending: 'Registration Pending',
  enrolment_pending:    'Registration Pending',
  enrolled:             'Enrolled',
  rejected:             'Rejected',
  waitlisted:           'Waitlisted',
}

const STAGE_COLORS = {
  enquiry:              'badge-blue',
  submitted:            'badge-gray',
  under_review:         'badge-blue',
  documents_required:   'badge-amber',
  assessment_invited:   'badge-amber',
  assessment_scheduled: 'badge-blue',
  assessment_completed: 'badge-blue',
  decision_pending:     'badge-amber',
  approved:             'badge-green',
  registration_pending: 'badge-amber',
  enrolment_pending:    'badge-amber',
  enrolled:             'badge-green',
  rejected:             'badge-red',
  waitlisted:           'badge-blue',
}

const STATUS_COLORS = {
  pending:    'badge-amber',
  approved:   'badge-green',
  rejected:   'badge-red',
  waitlisted: 'badge-blue',
}

// Only show valid next steps for the current workflow stage. Assessment
// scheduling is triggered by the parent after the K300 payment is verified.
const STAGE_TRANSITIONS = {
  enquiry:              ['under_review', 'documents_required', 'assessment_invited'],
  submitted:            ['under_review', 'documents_required', 'assessment_invited'],
  pending:              ['under_review', 'documents_required', 'assessment_invited'],
  under_review:         ['documents_required', 'assessment_invited'],
  documents_required:   ['under_review', 'assessment_invited'],
  assessment_invited:   [],
  assessment_scheduled: ['assessment_completed'],
  assessment_completed: ['decision_pending'],
  decision_pending:     [],
}

const ENQUIRY_REVIEW_STAGES = new Set(['enquiry', 'submitted', 'pending', 'under_review', 'documents_required'])
const ASSESSMENT_STAGES = new Set(['assessment_invited', 'assessment_scheduled', 'assessment_completed'])
const DECISION_STAGES = new Set(['decision_pending'])

const ACTION_ICONS = {
  stage_changed_to_submitted:            '📥',
  stage_changed_to_under_review:         '🔍',
  stage_changed_to_documents_required:   '📄',
  stage_changed_to_assessment_scheduled: '📅',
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
  const [approveClassId, setApproveClassId] = useState('')
  const [approving, setApproving] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const r = await api.get(`/admissions/${admissionId}`)
      setAdm(r.data)
      setTargetStage(r.data.stage)
      const pay = await api.get(`/admissions/${admissionId}/payments`).catch(() => ({ data: [] }))
      setPayments(pay.data || [])
    } catch {
      toast.error('Could not load application')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { if (admissionId) load() }, [admissionId])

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
        class_id: approveClassId || undefined,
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
  const isEnrolmentPending = adm?.stage === 'enrolment_pending'
  const isPending = adm?.status === 'pending'

  // Keep the dropdown in the application's actual sequence. Parents, not
  // staff, create the assessment booking after the verified K300 payment.
  const availableStages = isApproved
    ? ['approved', 'enrolment_pending']
    : [...new Set([adm?.stage, ...(STAGE_TRANSITIONS[adm?.stage] || [])].filter(Boolean))]
  const assessmentPaymentVerified = payments.some(p => p.fee_type === 'assessment' && p.verification_status === 'verified')
  const registrationPaymentVerified = payments.some(p => p.fee_type === 'registration' && p.verification_status === 'verified')
  const stageGuidance = {
    enquiry: 'Enquiry is free. No payment is due at this stage.',
    submitted: 'Enquiry is free. Review the application before sending an assessment invitation.',
    under_review: 'Review the application. When ready, send an assessment invitation. The parent will then be asked to pay the K300 non-refundable assessment fee.',
    documents_required: 'Request the missing documents. Once received, return the application to review or send the assessment invitation.',
    assessment_invited: 'The parent has been invited. They must submit the K300 non-refundable assessment fee. Assessment booking opens only after the school verifies the payment.',
    assessment_scheduled: 'The parent has booked an assessment after payment verification. Mark it completed after the booked date.',
    assessment_completed: 'Assessment completed. Move the application to Decision Pending before approving or declining it.',
    decision_pending: 'Record the assessment decision. Approval opens the K1,000 registration step.',
  }[adm?.stage] || ''

  return (
    <>
      {/* Backdrop */}
      <div
        onClick={onClose}
        style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.3)', zIndex: 100 }}
      />

      {/* Panel */}
      <div style={{
        position: 'fixed', top: 0, right: 0, bottom: 0, zIndex: 101,
        width: 'min(560px, 100vw)',
        background: 'var(--surface)',
        boxShadow: '-4px 0 24px rgba(0,0,0,0.12)',
        display: 'flex', flexDirection: 'column',
        overflow: 'hidden',
      }}>

        {/* Header */}
        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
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
                    <span className={`badge ${STAGE_COLORS[adm.stage] || 'badge-gray'}`} style={{ textTransform: 'capitalize' }}>
                      {STAGE_LABELS[adm.stage] || adm.stage}
                    </span>
                    {adm.status !== adm.stage && (
                      <span className={`badge ${STATUS_COLORS[adm.status] || 'badge-gray'}`} style={{ textTransform: 'capitalize' }}>
                        {adm.status}
                      </span>
                    )}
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
          <div style={{ display: 'flex', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
            {[
              { key: 'info',     label: 'Application' },
              { key: 'payments', label: `Payments${payments.length ? ` (${payments.length})` : ''}` },
              { key: 'activity', label: `Activity${adm.activity?.length ? ` (${adm.activity.length})` : ''}` },
              { key: 'notes',    label: 'Notes' },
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

        {/* Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '20px' }}>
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
                  {p.verification_status === 'pending' && (
                    <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                      <button className="btn btn-primary btn-sm" onClick={() => handlePaymentDecision(p.id, 'verified')}>Verify payment</button>
                      <button className="btn btn-danger btn-sm" onClick={() => handlePaymentDecision(p.id, 'rejected')}>Reject</button>
                    </div>
                  )}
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
              {isPending && ['assessment_completed','decision_pending'].includes(adm.stage) && (
                <div style={{ marginBottom: 28 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 12, color: 'var(--ink)' }}>Approve Application</div>
                  <div style={{ marginBottom: 10 }}>
                    <label className="form-label">Assign to class (optional)</label>
                    <select className="form-control" value={approveClassId} onChange={e => setApproveClassId(e.target.value)}>
                      <option value="">No class yet — set stage to Enrolment Pending</option>
                      {classes.map(c => <option key={c.id} value={c.id}>{c.name}{c.grade_name ? ` — ${c.grade_name}` : ''}</option>)}
                    </select>
                    <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>
                      {approveClassId ? 'Student will be enrolled in the selected class immediately after approval.' : 'You can assign a class later.'}
                      {' '}Approval sends the parent the K1,000 registration instructions. Final enrolment remains locked until that payment is verified.
                    </div>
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
                    This student has passed the assessment decision. The K1,000 registration payment must be verified before final enrolment and class placement.
                  </div>
                  <div className={registrationPaymentVerified ? 'badge badge-green' : 'badge badge-amber'} style={{ display: 'inline-block', marginBottom: 12 }}>
                    Registration payment {registrationPaymentVerified ? 'verified' : 'awaiting verification'}
                  </div>
                  <select className="form-control" value={enrolClassId} onChange={e => setEnrolClassId(e.target.value)} style={{ marginBottom: 10 }}>
                    <option value="">Select a class…</option>
                    {classes.map(c => <option key={c.id} value={c.id}>{c.name}{c.grade_name ? ` — ${c.grade_name}` : ''}</option>)}
                  </select>
                  <button className="btn btn-primary" disabled={!enrolClassId || enrolling || !registrationPaymentVerified} onClick={handleEnrol}>
                    {enrolling ? 'Enrolling…' : !registrationPaymentVerified ? 'Awaiting K1,000 verification' : 'Enrol Student'}
                  </button>
                </div>
              )}

              {isPending && !['assessment_completed','decision_pending'].includes(adm.stage) && <div style={{ padding: 12, borderRadius: 8, background: 'var(--bg)', color: 'var(--muted)', fontSize: 13, marginBottom: 20 }}>Approval is locked until the assessment has been completed and recorded.</div>}

              {/* Stage progression for pre-decision stages */}
              {!isApproved && !isEnrolmentPending && (
                <div style={{ marginBottom: 28 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10, color: 'var(--ink)' }}>Advance Stage</div>
                  <select
                    className="form-control"
                    value={targetStage}
                    onChange={e => setTargetStage(e.target.value)}
                    style={{ marginBottom: 8 }}
                  >
                    {availableStages.some(s => ENQUIRY_REVIEW_STAGES.has(s)) && (
                      <optgroup label="1. Enquiry & application review">
                        {availableStages.filter(s => ENQUIRY_REVIEW_STAGES.has(s)).map(s => (
                          <option key={s} value={s}>{STAGE_LABELS[s]}</option>
                        ))}
                      </optgroup>
                    )}
                    {availableStages.some(s => ASSESSMENT_STAGES.has(s)) && (
                      <optgroup label="2. Assessment">
                        {availableStages.filter(s => ASSESSMENT_STAGES.has(s)).map(s => (
                          <option key={s} value={s}>{STAGE_LABELS[s]}</option>
                        ))}
                      </optgroup>
                    )}
                    {availableStages.some(s => DECISION_STAGES.has(s)) && (
                      <optgroup label="3. Decision">
                        {availableStages.filter(s => DECISION_STAGES.has(s)).map(s => (
                          <option key={s} value={s}>{STAGE_LABELS[s]}</option>
                        ))}
                      </optgroup>
                    )}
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
                    disabled={targetStage === adm.stage || stageSaving}
                    onClick={handleStageChange}
                  >
                    {stageSaving ? 'Saving…' : 'Update Stage'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  )
}
