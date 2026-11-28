import { useState, useEffect } from 'react'
import { useParams, useNavigate, Link, Navigate } from 'react-router-dom'
import api from '../utils/api'
import ADMISSIONS_WORKFLOW from '../../../shared/admissions-workflow.json'
import { deriveAdmissionsFlow } from '../../../shared/admissions-flow.js'

const STAGE_CONFIG = ADMISSIONS_WORKFLOW.stages

const DOC_TYPE_LABELS = {
  birth_certificate:   'Birth Certificate',
  passport:            'Passport or National ID',
  school_report:       'Previous School Report',
  immunization_record: 'Immunization / Vaccination Records',
  proof_of_address:    'Proof of Address',
  national_id:         'National ID',
  guardian_id:         'Parent or Guardian ID',
  utility_bill:        'Proof of Address',
  recommendation_letter: 'Recommendation Letter',
  other:               'Other Document',
}

function getZambiaDateTimeParts(date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Lusaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date).map(part => [part.type, part.value])
  )
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  }
}

function getRequestErrorMessage(err, fallback) {
  const data = err.response?.data
  if (data?.error) return data.error
  if (Array.isArray(data?.errors) && data.errors.length) {
    return data.errors.map(item => item.msg || item.message).filter(Boolean).join(' ')
  }
  if (err.response?.status) return `${fallback} (HTTP ${err.response.status}). Please try again.`
  return fallback
}

function StageBadge({ stage }) {
  const cfg = STAGE_CONFIG[stage] || { label: stage, variant: 'neutral' }
  return <span className={`stage-badge stage-badge--${cfg.variant}`}>{cfg.label}</span>
}

function WorkflowProgress({ flow }) {
  return (
    <div className="detail-status-card" aria-label="Admissions progress" style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
        {flow.progressSteps.map((step, index) => {
          const complete = flow.currentIndex >= 0 && index < flow.currentIndex
          const active = index === flow.currentIndex
          return (
            <div key={step.key} style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <span style={{
                width: 23, height: 23, flexShrink: 0, borderRadius: '50%',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 11, fontWeight: 700,
                background: complete ? '#16834A' : active ? 'var(--accent)' : 'var(--border)',
                color: complete || active ? '#fff' : 'var(--muted)',
              }}>{complete ? '✓' : index + 1}</span>
              <span style={{ fontSize: 12, lineHeight: 1.2, fontWeight: active ? 700 : 500, color: active ? 'var(--ink)' : 'var(--muted)' }}>
                {step.label}
              </span>
            </div>
          )
        })}
      </div>
      {flow.substeps?.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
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
    </div>
  )
}

function WorkflowActionPanel({ flow, children }) {
  if (!flow?.action) return null
  const { action } = flow
  const waitingForSchool = action.owner === 'staff'
  const scheduled = action.owner === 'scheduled'
  const completed = action.owner === 'none'
  const payment = action.payment
  const appointment = action.assessment
  const appointmentDate = appointment?.scheduled_date
    ? new Date(`${String(appointment.scheduled_date).slice(0, 10)}T12:00:00+02:00`).toLocaleDateString('en-ZM', {
        timeZone: 'Africa/Lusaka', day: 'numeric', month: 'long', year: 'numeric',
      })
    : null
  return (
    <section className="workflow-action-panel" aria-labelledby="workflow-action-title">
      <div className="workflow-action-heading">
        <div>
          <span className="workflow-eyebrow">Current hand-off</span>
          <h2 id="workflow-action-title">{action.title}</h2>
        </div>
        <span className={`badge ${waitingForSchool || scheduled || completed ? 'badge-green' : 'badge-amber'}`}>
          {completed ? 'Complete' : waitingForSchool ? 'School action' : scheduled ? 'Booked' : 'Your action'}
        </span>
      </div>
      <p className="workflow-action-message">{action.message}</p>
      {appointment && (
        <div className="workflow-appointment-summary" role="group" aria-label="Booked assessment details">
          <div className="detail-row"><span className="detail-lbl">Format</span><strong className="detail-val">{appointment.delivery_mode === 'online' ? 'Online assessment' : 'At school'}</strong></div>
          <div className="detail-row"><span className="detail-lbl">Assessment date</span><strong className="detail-val">{appointmentDate || 'To be confirmed'}</strong></div>
          <div className="detail-row"><span className="detail-lbl">Time</span><strong className="detail-val">{String(appointment.scheduled_time || '').slice(0, 5)} (Zambia time)</strong></div>
          {appointment.delivery_mode === 'online' ? (
            appointment.meeting_url ? (
              <>
                {appointment.meeting_instructions && <div className="workflow-meeting-instructions">{appointment.meeting_instructions}</div>}
                <a className="workflow-join-link" href={appointment.meeting_url} target="_blank" rel="noopener noreferrer">
                  Join online assessment
                </a>
              </>
            ) : (
              <div className="workflow-meeting-pending">
                <strong>Joining link pending</strong>
                <span>The school will share the secure meeting link here and by email before the appointment.</span>
              </div>
            )
          ) : (
            <div className="detail-row"><span className="detail-lbl">Location</span><span className="detail-val">{appointment.location || 'Pebbles College International School'}</span></div>
          )}
        </div>
      )}
      {payment && (
        <div className="workflow-payment-summary">
          <div className="detail-row"><span className="detail-lbl">Amount submitted</span><strong className="detail-val">K{Number(payment.amount_paid).toLocaleString('en-ZM')}</strong></div>
          <div className="detail-row"><span className="detail-lbl">Method</span><span className="detail-val">{String(payment.payment_method || '').replace(/_/g, ' ')}</span></div>
          {payment.transaction_reference && <div className="detail-row"><span className="detail-lbl">Reference</span><span className="detail-val">{payment.transaction_reference}</span></div>}
          <div className="detail-row"><span className="detail-lbl">Payment status</span><strong className="detail-val">{payment.verification_status === 'verified' ? 'Verified' : payment.verification_status === 'rejected' ? 'Rejected' : 'Awaiting verification'}</strong></div>
          {payment.rejection_reason && <div className="callout callout--error" style={{ marginTop: 8 }}>School feedback: {payment.rejection_reason}</div>}
        </div>
      )}
      {children}
      {(waitingForSchool || scheduled) && (
        <p className="workflow-waiting-note">
          {scheduled
            ? appointment?.delivery_mode === 'online'
              ? (appointment?.meeting_url
                ? 'Join using the secure link above at your booked time. The school will record the assessment result after your appointment.'
                : 'Your online appointment is reserved. The joining link will appear here and be emailed to you when the school shares it.')
              : 'Please attend at the booked date and time. The school will record the assessment result after your appointment.'
            : 'No action is needed from you right now. This page will update when the school completes its step.'}
        </p>
      )}
    </section>
  )
}

function DetailRow({ label, value }) {
  if (!value) return null
  return (
    <div className="detail-row">
      <span className="detail-lbl">{label}</span>
      <span className="detail-val">{value}</span>
    </div>
  )
}

function DetailSection({ title, children }) {
  return (
    <div className="detail-section">
      <h3 className="detail-section-title">{title}</h3>
      {children}
    </div>
  )
}

export default function ApplicationDetail() {
  const { id }      = useParams()
  const navigate    = useNavigate()
  const [app, setApp]         = useState(null)
  const [docs, setDocs]       = useState([])
  const [docRequests, setDocRequests] = useState([])
  const [documentFiles, setDocumentFiles] = useState({})
  const [documentBusy, setDocumentBusy] = useState({})
  const [documentMessages, setDocumentMessages] = useState({})
  const [documentInputKey, setDocumentInputKey] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState(null)
  // Per-document download errors keyed by doc.id
  const [downloadErrors, setDownloadErrors] = useState({})
  const [payments, setPayments] = useState([])
  const [paymentMethod, setPaymentMethod] = useState('airtel_money')
  const [paymentReference, setPaymentReference] = useState('')
  const [paymentReceipt, setPaymentReceipt] = useState('')
  const [paymentBusy, setPaymentBusy] = useState(false)
  const [paymentError, setPaymentError] = useState('')
  const [paymentNotice, setPaymentNotice] = useState('')
  const [assessmentDate, setAssessmentDate] = useState('')
  const [assessmentTime, setAssessmentTime] = useState('')
  const [assessmentMode, setAssessmentMode] = useState('in_person')
  const [bookingBusy, setBookingBusy] = useState(false)
  const [bookingMessage, setBookingMessage] = useState('')
  const [bookingFeedbackType, setBookingFeedbackType] = useState('info')
  const [rescheduleOpen, setRescheduleOpen] = useState(false)
  const [rescheduleDate, setRescheduleDate] = useState('')
  const [rescheduleTime, setRescheduleTime] = useState('')
  const [rescheduleMode, setRescheduleMode] = useState('in_person')
  const [rescheduleBusy, setRescheduleBusy] = useState(false)
  const [rescheduleMessage, setRescheduleMessage] = useState('')
  const [rescheduleFeedbackType, setRescheduleFeedbackType] = useState('info')

  const flow = deriveAdmissionsFlow({
    admission: app || {},
    payments,
    documentRequests: docRequests,
    documents: docs,
  })
  const paymentActionKeys = [
    'parent_submit_assessment_payment',
    'parent_resubmit_assessment_payment',
    'parent_submit_registration_payment',
    'parent_resubmit_registration_payment',
  ]
  const showPaymentForm = paymentActionKeys.includes(flow.action.key)
  const zambiaNow = getZambiaDateTimeParts()
  const bookingSelectionIsFuture = Boolean(
    assessmentDate && assessmentTime &&
    (assessmentDate > zambiaNow.date ||
      (assessmentDate === zambiaNow.date && assessmentTime > zambiaNow.time))
  )

  async function refreshApplication(reportError = false) {
    try {
      const [application, paymentResponse, requestResponse] = await Promise.all([
        api.get(`/admissions/my/${id}`),
        api.get(`/admissions/my/${id}/payments`).catch(() => ({ data: [] })),
        api.get(`/admissions/my/${id}/document-requests`).catch(() => ({ data: [] })),
      ])
      setApp(application.data)
      setDocs(application.data.documents || [])
      setPayments(paymentResponse.data || [])
      setDocRequests(requestResponse.data || [])
      setError(null)
      return true
    } catch (err) {
      if (reportError) setError(err.response?.status === 404 ? 'not_found' : 'error')
      return false
    }
  }

  useEffect(() => {
    let mounted = true
    setLoading(true)
    refreshApplication(true).finally(() => { if (mounted) setLoading(false) })
    const refresh = () => {
      if (mounted && document.visibilityState === 'visible') refreshApplication(false)
    }
    const timer = window.setInterval(refresh, ADMISSIONS_WORKFLOW.refreshIntervalMs)
    window.addEventListener('focus', refresh)
    return () => {
      mounted = false
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [id])

  async function handlePaymentSubmit(e) {
    e.preventDefault()
    const feeType = flow.action.feeType
    if (!feeType) return setPaymentError('The current step does not require a payment.')
    setPaymentBusy(true); setPaymentError(''); setPaymentNotice('')
    try {
      await api.post(`/admissions/my/${id}/payments`, {
        fee_type: feeType, payment_method: paymentMethod,
        transaction_reference: paymentReference.trim() || undefined,
        receipt_number: paymentReceipt.trim() || undefined,
      })
      await refreshApplication()
      setPaymentReference(''); setPaymentReceipt('')
      setPaymentNotice('Payment details submitted. The school will verify your payment before the next step is unlocked.')
    } catch (err) {
      setPaymentError(getRequestErrorMessage(err, 'Could not submit payment details.'))
    } finally { setPaymentBusy(false) }
  }

  function openAssessmentReschedule() {
    const appointment = flow.action.assessment
    if (!appointment || !flow.canReschedule) return
    setRescheduleDate(String(appointment.scheduled_date || '').slice(0, 10))
    setRescheduleTime(String(appointment.scheduled_time || '').slice(0, 5))
    setRescheduleMode(appointment.delivery_mode || 'in_person')
    setRescheduleMessage('')
    setRescheduleOpen(true)
  }

  async function handleAssessmentReschedule(e) {
    e.preventDefault()
    const appointment = flow.action.assessment
    if (!appointment?.id || !flow.canReschedule) {
      setRescheduleFeedbackType('error')
      setRescheduleMessage('The rescheduling window has closed. Please contact the school for assistance.')
      return
    }
    const currentZambiaTime = getZambiaDateTimeParts()
    if (!rescheduleDate || !rescheduleTime ||
      rescheduleDate < currentZambiaTime.date ||
      (rescheduleDate === currentZambiaTime.date && rescheduleTime <= currentZambiaTime.time)) {
      setRescheduleFeedbackType('error')
      setRescheduleMessage('Choose a future date and time in Zambia.')
      return
    }
    setRescheduleBusy(true)
    setRescheduleMessage('')
    try {
      const { data } = await api.patch(
        `/admissions/my/${id}/assessment-booking/${appointment.id}`,
        {
          scheduled_date: rescheduleDate,
          scheduled_time: rescheduleTime,
          delivery_mode: rescheduleMode,
        }
      )
      await refreshApplication()
      setRescheduleOpen(false)
      setRescheduleFeedbackType('info')
      setRescheduleMessage(
        data.parent_notification?.status === 'failed'
          ? 'Your appointment has changed, but the confirmation email could not be sent. The updated details are saved in this portal.'
          : 'Your assessment appointment has been successfully changed. The school has been notified.'
      )
    } catch (err) {
      setRescheduleFeedbackType('error')
      setRescheduleMessage(getRequestErrorMessage(err, 'We could not change this assessment appointment.'))
    } finally {
      setRescheduleBusy(false)
    }
  }

  async function handleAssessmentBooking(e) {
    e.preventDefault()
    if (!assessmentDate || !assessmentTime) {
      setBookingFeedbackType('error')
      setBookingMessage('Choose both a date and a time before confirming your assessment.')
      return
    }
    const zambiaNow = getZambiaDateTimeParts()
    if (assessmentDate < zambiaNow.date || (assessmentDate === zambiaNow.date && assessmentTime <= zambiaNow.time)) {
      setBookingFeedbackType('error')
      setBookingMessage('Choose a future date and time in Zambia. The selected time has already passed.')
      return
    }
    setBookingBusy(true)
    setBookingMessage('')
    try {
      await api.post(`/admissions/my/${id}/assessment-booking`, {
        scheduled_date: assessmentDate,
        scheduled_time: assessmentTime,
        delivery_mode: assessmentMode,
      })
      setBookingFeedbackType('info')
      setBookingMessage(assessmentMode === 'online'
        ? 'Your online assessment is booked. The school will share the joining link before your appointment.'
        : 'Your in-person assessment is booked. The school has been notified.')
      await refreshApplication()
      setAssessmentDate('')
      setAssessmentTime('')
    } catch (err) {
      setBookingFeedbackType('error')
      setBookingMessage(getRequestErrorMessage(err, 'We could not save this assessment booking.'))
    } finally {
      setBookingBusy(false)
    }
  }

  async function handleDocumentUpload(request) {
    const file = documentFiles[request.id]
    if (!file) {
      setDocumentMessages(prev => ({ ...prev, [request.id]: { type: 'error', text: 'Choose a PDF, JPG or PNG file first.' } }))
      return
    }
    setDocumentBusy(prev => ({ ...prev, [request.id]: true }))
    setDocumentMessages(prev => ({ ...prev, [request.id]: null }))
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('doc_type', request.doc_type)
      await api.post(`/admissions/my/${id}/documents`, formData)
      await refreshApplication()
      setDocumentFiles(prev => ({ ...prev, [request.id]: null }))
      setDocumentInputKey(prev => prev + 1)
      setDocumentMessages(prev => ({ ...prev, [request.id]: { type: 'success', text: 'Document uploaded successfully. The school can now review it.' } }))
    } catch (err) {
      setDocumentMessages(prev => ({
        ...prev,
        [request.id]: { type: 'error', text: err.response?.data?.error || 'Upload failed. Please try again.' },
      }))
    } finally {
      setDocumentBusy(prev => ({ ...prev, [request.id]: false }))
    }
  }

  async function handleDownload(doc) {
    setDownloadErrors(prev => ({ ...prev, [doc.id]: null }))
    // Pre-open synchronously (before the await) so the browser treats this as a
    // direct user-gesture response and does not block the popup.
    let targetWin = null
    // Do NOT pass noopener/noreferrer here — those flags cause window.open to return
    // null in several browsers, making the pre-opened window unusable.
    try { targetWin = window.open('', '_blank') } catch { /* ignored */ }
    if (targetWin) targetWin.opener = null
    try {
      const res = await api.get(`/admissions/my/${id}/documents/${doc.id}/download`, {
        responseType: 'blob',
      })
      const ct = res.headers['content-type'] || ''
      if (ct.includes('application/json')) {
        // Firebase: response is a JSON blob containing { url, expires_in_seconds }
        const json = JSON.parse(await res.data.text())
        if (targetWin) {
          targetWin.location.href = json.url
        } else {
          const a = document.createElement('a')
          a.href = json.url; a.target = '_blank'; a.rel = 'noopener noreferrer'
          document.body.appendChild(a); a.click(); document.body.removeChild(a)
        }
      } else {
        // Local dev: stream as blob download — close the pre-opened blank tab
        if (targetWin) targetWin.close()
        const url = URL.createObjectURL(res.data)
        const a = document.createElement('a')
        a.href = url; a.download = doc.original_filename
        document.body.appendChild(a); a.click(); document.body.removeChild(a)
        URL.revokeObjectURL(url)
      }
    } catch {
      if (targetWin) targetWin.close()
      setDownloadErrors(prev => ({ ...prev, [doc.id]: 'Download failed. Please try again.' }))
    }
  }

  if (loading) {
    return (
      <div className="dashboard-page">
        <div className="page-loading"><span className="spinner dark" /></div>
      </div>
    )
  }

  if (error === 'not_found') {
    return (
      <div className="dashboard-page">
        <div className="dash-section">
          <p>Application not found.</p>
          <Link to="/applications" className="btn btn-primary">Back to applications</Link>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="dashboard-page">
        <div className="dash-section">
          <p>Could not load this application.</p>
          <Link to="/applications" className="btn btn-primary">Back to applications</Link>
        </div>
      </div>
    )
  }

  // Draft: redirect to wizard
  if (app.stage === 'draft') {
    return <Navigate to={`/applications/${id}/edit`} replace />
  }

  const latestDocumentForRequest = request => docs.find(doc => doc.doc_type === request.doc_type) || null

  return (
    <div className="dashboard-page">
      <div className="page-header">
        <Link to="/applications" className="page-back">← Back to applications</Link>
        <div className="page-header-row">
          <h1 className="page-title">
            {app.first_name} {app.last_name}
          </h1>
          <StageBadge stage={app.stage} />
        </div>
        {app.application_reference && (
          <p className="page-ref">Ref: {app.application_reference}</p>
        )}
      </div>

      <div className={`detail-layout ${app.assessments?.length || payments.length ? '' : 'detail-layout--single'}`}>
        <div className="detail-main">
          <DetailSection title="Child Information">
            <DetailRow label="Name"          value={`${app.first_name} ${app.last_name}`} />
            <DetailRow label="Date of birth" value={app.date_of_birth?.split('T')[0]} />
            <DetailRow label="Gender"        value={app.gender} />
            <DetailRow label="Nationality"   value={app.nationality} />
          </DetailSection>

          <DetailSection title="Parent / Guardian">
            <DetailRow label="Name"           value={app.parent_name} />
            <DetailRow label="Relationship"   value={app.relationship_to_child} />
            <DetailRow label="Phone"          value={app.parent_phone} />
            <DetailRow label="Email"          value={app.parent_email} />
            <DetailRow label="Alt. contact"   value={app.alternate_contact} />
          </DetailSection>

          <DetailSection title="Academic Preferences">
            <DetailRow label="Year level"     value={app.grade_applied} />
            <DetailRow label="Intake year"    value={app.academic_year_target} />
            <DetailRow label="Campus"         value={app.campus} />
            <DetailRow label="Preferred start" value={app.preferred_start_date?.split('T')[0]} />
          </DetailSection>

          {(app.previous_school || app.previous_grade || app.previous_school_reason) && (
            <DetailSection title="Previous Education">
              <DetailRow label="Previous school" value={app.previous_school} />
              <DetailRow label="Current grade"   value={app.previous_grade} />
              <DetailRow label="Reason"          value={app.previous_school_reason} />
            </DetailSection>
          )}

          {app.stage === 'documents_required' && (
            <DetailSection title="Documents Requested by the School">
              <p className="detail-help">
                Your child has passed the admissions assessment. Upload each document requested below. Files must be PDF, JPG or PNG and no larger than 10 MB.
              </p>
              {docRequests.length === 0 ? (
                <div className="callout callout--info">
                  The assessment has been passed. The school is preparing the document checklist. Your requested documents will appear here when they are ready.
                </div>
              ) : docRequests.map(request => {
                const latestDoc = latestDocumentForRequest(request)
                const statusLabel = request.status === 'fulfilled'
                  ? (latestDoc?.review_status === 'approved' ? 'Approved' : 'Received · Awaiting review')
                  : request.status === 'cancelled'
                    ? 'Cancelled'
                    : latestDoc?.review_status === 'rejected' ? 'Replacement required' : 'Required'
                return (
                <div key={request.id} className="detail-status-card" style={{ marginBottom: 12 }}>
                  <div className="detail-row">
                    <span className="detail-lbl">{DOC_TYPE_LABELS[request.doc_type] || request.doc_type}</span>
                    <strong className="detail-val">
                      {statusLabel}
                    </strong>
                  </div>
                  {request.note && <p>{request.note}</p>}
                  {request.status === 'open' && latestDoc?.review_status === 'rejected' && latestDoc.review_note && (
                    <div className="callout callout--error" role="status">
                      School feedback: {latestDoc.review_note}
                    </div>
                  )}
                  {request.status === 'open' && (
                    <div>
                      <label className="form-label" htmlFor={`document-${request.id}`}>Choose document</label>
                      <input
                        key={`${request.id}-${documentInputKey}`}
                        id={`document-${request.id}`}
                        type="file"
                        className="form-control"
                        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                        onChange={e => setDocumentFiles(prev => ({ ...prev, [request.id]: e.target.files?.[0] || null }))}
                      />
                      {documentFiles[request.id] && <p className="detail-help">Selected: {documentFiles[request.id].name}</p>}
                      {documentMessages[request.id] && (
                        <div className={documentMessages[request.id].type === 'success' ? 'callout callout--info' : 'callout callout--error'} role="status">
                          {documentMessages[request.id].text}
                        </div>
                      )}
                      <button
                        className="btn btn-primary"
                        type="button"
                        disabled={!!documentBusy[request.id]}
                        onClick={() => handleDocumentUpload(request)}
                      >
                        {documentBusy[request.id] ? 'Uploading…' : 'Upload document'}
                      </button>
                    </div>
                  )}
                </div>
                )
              })}
            </DetailSection>
          )}

          {docs.length > 0 && (
            <DetailSection title="Supporting Documents">
              <table className="doc-table">
                <thead>
                  <tr><th>Type</th><th>Filename</th><th>Review status</th><th>School feedback</th><th></th></tr>
                </thead>
                <tbody>
                  {docs.map(doc => (
                    <tr key={doc.id}>
                      <td>{DOC_TYPE_LABELS[doc.doc_type] || doc.doc_type}</td>
                      <td className="doc-filename">{doc.original_filename}</td>
                      <td>{doc.review_status === 'approved' ? 'Approved' : doc.review_status === 'rejected' ? 'Replacement required' : 'Awaiting school review'}</td>
                      <td>{doc.review_note || '—'}</td>
                      <td>
                        <button className="btn-link" onClick={() => handleDownload(doc)}>
                          Download
                        </button>
                        {downloadErrors[doc.id] && (
                          <span className="form-error doc-download-error" role="alert">
                            {downloadErrors[doc.id]}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DetailSection>
          )}
        </div>

        <div className="detail-sidebar">


          {payments.length > 0 && (
            <div className="detail-status-card">
              <h3>Payment history</h3>
              {payments.map(payment => (
                <div key={payment.id} className="detail-row">
                  <span className="detail-lbl">{payment.fee_type === 'assessment' ? 'Assessment · K300' : 'Registration · K1,000'}</span>
                  <span className="detail-val">{payment.verification_status === 'verified' ? 'Verified' : payment.verification_status === 'rejected' ? 'Rejected' : 'Awaiting verification'}</span>
                </div>
              ))}
            </div>
          )}

        </div>
      </div>

      <section className="workflow-summary" aria-label="Admissions progress and next step">
        <div className="workflow-progress-heading">
          <div>
            <span className="workflow-eyebrow">Application journey</span>
            <h2>Where you are in the admissions process</h2>
          </div>
        </div>
        <WorkflowProgress flow={flow} />
        <WorkflowActionPanel flow={flow}>
          {flow.action.key === 'parent_book_assessment' && (
            <form className="workflow-form" onSubmit={handleAssessmentBooking}>
              <fieldset className="workflow-mode-fieldset">
                <legend>Choose your assessment format</legend>
                <div className="workflow-mode-options">
                  <label className={`workflow-mode-option ${assessmentMode === 'in_person' ? 'is-selected' : ''}`}>
                    <input
                      type="radio"
                      name="assessment-mode"
                      value="in_person"
                      checked={assessmentMode === 'in_person'}
                      onChange={() => { setAssessmentMode('in_person'); setBookingMessage('') }}
                    />
                    <span className="workflow-mode-icon" aria-hidden="true">🏫</span>
                    <span className="workflow-mode-copy">
                      <strong>At school</strong>
                      <small>Attend at Pebbles College International School</small>
                    </span>
                    <span className="workflow-mode-check" aria-hidden="true">{assessmentMode === 'in_person' ? '✓' : ''}</span>
                  </label>
                  <label className={`workflow-mode-option ${assessmentMode === 'online' ? 'is-selected' : ''}`}>
                    <input
                      type="radio"
                      name="assessment-mode"
                      value="online"
                      checked={assessmentMode === 'online'}
                      onChange={() => { setAssessmentMode('online'); setBookingMessage('') }}
                    />
                    <span className="workflow-mode-icon" aria-hidden="true">💻</span>
                    <span className="workflow-mode-copy">
                      <strong>Online</strong>
                      <small>Join remotely using a secure meeting link shared by the school</small>
                    </span>
                    <span className="workflow-mode-check" aria-hidden="true">{assessmentMode === 'online' ? '✓' : ''}</span>
                  </label>
                </div>
                <p className="workflow-form-hint">
                  {assessmentMode === 'online'
                    ? 'The school will add your joining link to this application and email it to you before the assessment.'
                    : 'Your assessment will take place at Pebbles College International School.'}
                </p>
              </fieldset>
              <div className="workflow-form-grid">
                <label className="workflow-form-field" htmlFor="assessment-date">
                  <span>Preferred date</span>
                  <input
                    id="assessment-date"
                    type="date"
                    className="form-control"
                    min={zambiaNow.date}
                    value={assessmentDate}
                    onChange={e => { setAssessmentDate(e.target.value); setBookingMessage('') }}
                    required
                  />
                </label>
                <label className="workflow-form-field" htmlFor="assessment-time">
                  <span>Preferred time</span>
                  <input
                    id="assessment-time"
                    type="time"
                    className="form-control"
                    min={assessmentDate === zambiaNow.date ? zambiaNow.time : undefined}
                    value={assessmentTime}
                    onChange={e => { setAssessmentTime(e.target.value); setBookingMessage('') }}
                    required
                  />
                </label>
              </div>
              <p className="workflow-form-hint">Times are in Zambia local time (Africa/Lusaka). Choose a future date and time.</p>
              {bookingMessage && (
                <div className={`callout ${bookingFeedbackType === 'error' ? 'callout--error' : 'callout--info'}`} role={bookingFeedbackType === 'error' ? 'alert' : 'status'}>
                  {bookingMessage}
                </div>
              )}
              <div className="workflow-form-actions">
                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={bookingBusy || !bookingSelectionIsFuture}
                >
                  {bookingBusy ? 'Booking assessment…' : 'Confirm assessment booking'}
                </button>
              </div>
            </form>
          )}

          {flow.action.key === 'parent_attend_assessment' && flow.canReschedule && (
            <div className="workflow-reschedule">
              {!rescheduleOpen ? (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={openAssessmentReschedule}
                >
                  Change assessment appointment
                </button>
              ) : (
                <form className="workflow-form" onSubmit={handleAssessmentReschedule}>
                  <div>
                    <strong>Change your assessment appointment</strong>
                    <p className="workflow-form-hint">You can change the date, time or format until the currently booked appointment begins.</p>
                  </div>
                  <fieldset className="workflow-mode-fieldset">
                    <legend>Assessment format</legend>
                    <div className="workflow-mode-options">
                      <label className={`workflow-mode-option ${rescheduleMode === 'in_person' ? 'is-selected' : ''}`}>
                        <input type="radio" name="reschedule-mode" value="in_person" checked={rescheduleMode === 'in_person'} onChange={() => setRescheduleMode('in_person')} />
                        <span className="workflow-mode-icon" aria-hidden="true">🏫</span>
                        <span className="workflow-mode-copy"><strong>At school</strong><small>Pebbles College International School</small></span>
                        <span className="workflow-mode-check" aria-hidden="true">{rescheduleMode === 'in_person' ? '✓' : ''}</span>
                      </label>
                      <label className={`workflow-mode-option ${rescheduleMode === 'online' ? 'is-selected' : ''}`}>
                        <input type="radio" name="reschedule-mode" value="online" checked={rescheduleMode === 'online'} onChange={() => setRescheduleMode('online')} />
                        <span className="workflow-mode-icon" aria-hidden="true">💻</span>
                        <span className="workflow-mode-copy"><strong>Online</strong><small>The school will share a new secure joining link</small></span>
                        <span className="workflow-mode-check" aria-hidden="true">{rescheduleMode === 'online' ? '✓' : ''}</span>
                      </label>
                    </div>
                  </fieldset>
                  <div className="workflow-form-grid">
                    <label className="workflow-form-field" htmlFor="reschedule-date">
                      <span>New preferred date</span>
                      <input id="reschedule-date" type="date" className="form-control" min={zambiaNow.date} value={rescheduleDate} onChange={e => setRescheduleDate(e.target.value)} required />
                    </label>
                    <label className="workflow-form-field" htmlFor="reschedule-time">
                      <span>New preferred time</span>
                      <input id="reschedule-time" type="time" className="form-control" min={rescheduleDate === zambiaNow.date ? zambiaNow.time : undefined} value={rescheduleTime} onChange={e => setRescheduleTime(e.target.value)} required />
                    </label>
                  </div>
                  {flow.action.assessment?.delivery_mode === 'online' && (
                    <p className="workflow-form-hint">Changing the appointment clears the previous online joining link. The school will share updated joining details if you keep or switch to online.</p>
                  )}
                  {rescheduleMessage && (
                    <div className={`callout ${rescheduleFeedbackType === 'error' ? 'callout--error' : 'callout--info'}`} role={rescheduleFeedbackType === 'error' ? 'alert' : 'status'}>
                      {rescheduleMessage}
                    </div>
                  )}
                  <div className="workflow-form-actions">
                    <button type="submit" className="btn btn-primary" disabled={rescheduleBusy || !rescheduleDate || !rescheduleTime}>
                      {rescheduleBusy ? 'Updating appointment…' : 'Confirm new appointment'}
                    </button>
                    <button type="button" className="btn btn-ghost" disabled={rescheduleBusy} onClick={() => setRescheduleOpen(false)}>
                      Cancel
                    </button>
                  </div>
                </form>
              )}
              {!rescheduleOpen && rescheduleMessage && (
                <div className={`callout ${rescheduleFeedbackType === 'error' ? 'callout--error' : 'callout--info'}`} role="status">{rescheduleMessage}</div>
              )}
            </div>
          )}
          {flow.action.key === 'parent_attend_assessment' && !flow.canReschedule && (
            <p className="workflow-waiting-note">The rescheduling window has closed because the appointment has started. Contact the school if you need help.</p>
          )}

          {showPaymentForm && (
            <form className="workflow-form" onSubmit={handlePaymentSubmit}>
              <div className="workflow-form-grid">
                <label className="workflow-form-field" htmlFor="payment-method">
                  <span>Payment method</span>
                  <select id="payment-method" className="form-control" value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)}>
                    <option value="airtel_money">Airtel Money</option>
                    <option value="mtn_momo">MTN MoMo</option>
                    <option value="zamtel_kwacha">Zamtel Kwacha</option>
                    <option value="cash">Cash at school</option>
                    <option value="bank_transfer">Bank transfer</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <label className="workflow-form-field" htmlFor="payment-reference">
                  <span>Transaction reference</span>
                  <input id="payment-reference" className="form-control" value={paymentReference} onChange={e => setPaymentReference(e.target.value)} maxLength={120} placeholder="Enter transaction reference" required />
                </label>
                <label className="workflow-form-field" htmlFor="payment-receipt">
                  <span>Receipt number <em>(optional)</em></span>
                  <input id="payment-receipt" className="form-control" value={paymentReceipt} onChange={e => setPaymentReceipt(e.target.value)} maxLength={80} />
                </label>
              </div>
              {paymentError && <div className="callout callout--error" role="alert">{paymentError}</div>}
              {paymentNotice && <div className="callout callout--info" role="status">{paymentNotice}</div>}
              <div className="workflow-form-actions">
                <button className="btn btn-primary" type="submit" disabled={paymentBusy}>
                  {paymentBusy ? 'Submitting payment…' : 'Submit payment details'}
                </button>
              </div>
            </form>
          )}
        </WorkflowActionPanel>
      </section>
    </div>
  )
}
