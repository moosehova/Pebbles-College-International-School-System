import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Plus, Check, X, FileText, CalendarDays, Download,
  Mail, ClipboardCheck,
} from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { useAuth } from '../../context/AuthContext'

const ASSESSMENT_LABELS = {
  not_scheduled: 'Not scheduled',
  scheduled: 'Scheduled',
  passed: 'Passed',
  failed: 'Not passed',
}
const ASSESSMENT_BADGE = {
  not_scheduled: 'badge-gray',
  scheduled: 'badge-blue',
  passed: 'badge-green',
  failed: 'badge-red',
}
const ADMISSION_BADGE = {
  pending: 'badge-amber',
  approved: 'badge-green',
  rejected: 'badge-red',
  waitlisted: 'badge-blue',
}
const DOCUMENT_LABELS = {
  birth_certificate: 'Birth certificate',
  immunisation_record: 'Immunisation records',
  parent_guardian_id: 'Parent/guardian ID',
  latest_school_report: 'Previous school report(s)',
  transfer_certificate: 'Transfer/leaving certificate',
  passport_photo: 'Passport-size photograph',
  exam_results: 'Grade 9/12 examination results',
  other: 'Other supporting document',
}
const emptyForm = () => ({
  first_name: '', last_name: '', date_of_birth: '', gender: '',
  grade_applied: '', parent_name: '', parent_phone: '', parent_email: '',
  previous_school: '',
})

function formatDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString()
}
function formatDateTime(value) {
  if (!value) return 'Not set'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Not set' : date.toLocaleString()
}
function displayBytes(size) {
  if (!size) return ''
  return size < 1024 * 1024 ? `${Math.ceil(size / 1024)} KB` : `${(size / (1024 * 1024)).toFixed(1)} MB`
}

export default function Admissions() {
  const { user } = useAuth()
  const basePath = user?.role === 'admin_officer' ? '/admin-officer' : '/admin'
  const [admissions, setAdmissions] = useState([])
  const [classes, setClasses] = useState([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('all')
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(emptyForm())
  const [saving, setSaving] = useState(false)
  const [assessmentAdmission, setAssessmentAdmission] = useState(null)
  const [assessmentForm, setAssessmentForm] = useState({ assessment_status: 'scheduled', assessment_at: '', assessment_notes: '' })
  const [assessmentSaving, setAssessmentSaving] = useState(false)
  const [documentsAdmission, setDocumentsAdmission] = useState(null)
  const [documents, setDocuments] = useState([])
  const [requiredDocumentTypes, setRequiredDocumentTypes] = useState([])
  const [documentsLoading, setDocumentsLoading] = useState(false)
  const [documentBusy, setDocumentBusy] = useState(null)
  const [approvingId, setApprovingId] = useState(null)
  const [approveClassId, setApproveClassId] = useState('')
  const [approving, setApproving] = useState(false)

  const load = async () => {
    try {
      const response = await api.get('/admissions')
      setAdmissions(response.data)
    } catch {
      setAdmissions([])
      toast.error('Unable to load admission applications')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])
  useEffect(() => {
    api.get('/classes').then(r => setClasses(r.data)).catch(() => setClasses([]))
  }, [])

  const filtered = useMemo(
    () => filter === 'all' ? admissions : admissions.filter(a => a.status === filter),
    [admissions, filter]
  )
  const pendingAssessment = admissions.filter(a => a.status === 'pending' && a.assessment_status === 'not_scheduled').length
  const awaitingDocuments = admissions.filter(a => a.assessment_status === 'passed' && !a.documents_complete).length
  const pendingReview = admissions.reduce((sum, a) => sum + Number(a.pending_documents || 0), 0)

  const updateParentEmail = async (admission) => {
    const value = window.prompt('Parent / guardian email address:', admission.parent_email || '')
    if (value === null) return
    try {
      await api.put(`/admissions/${admission.id}/parent-email`, { parent_email: value })
      toast.success('Parent email updated')
      await load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Unable to update parent email')
    }
  }

  const startAssessment = (admission) => {
    const date = admission.assessment_at ? new Date(admission.assessment_at) : null
    const localValue = date && !Number.isNaN(date.getTime())
      ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      : ''
    setAssessmentAdmission(admission)
    setAssessmentForm({
      assessment_status: admission.assessment_status === 'passed' ? 'passed'
        : admission.assessment_status === 'failed' ? 'failed' : 'scheduled',
      assessment_at: localValue,
      assessment_notes: admission.assessment_notes || '',
    })
  }

  const saveAssessment = async (event) => {
    event.preventDefault()
    if (!assessmentAdmission || assessmentSaving) return
    if (assessmentForm.assessment_status === 'scheduled' && !assessmentForm.assessment_at) {
      toast.error('Choose the assessment date and time')
      return
    }
    setAssessmentSaving(true)
    try {
      const payload = {
        ...assessmentForm,
        assessment_at: assessmentForm.assessment_at
          ? new Date(assessmentForm.assessment_at).toISOString()
          : null,
      }
      const response = await api.put(`/admissions/${assessmentAdmission.id}/assessment`, payload)
      toast.success(response.data.email_sent
        ? 'Assessment updated and parent email sent'
        : 'Assessment updated. Parent email could not be sent; check mail settings and the address.')
      setAssessmentAdmission(null)
      await load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Unable to update assessment')
    } finally {
      setAssessmentSaving(false)
    }
  }

  const openDocuments = async (admission) => {
    setDocumentsAdmission(admission)
    setDocuments([])
    setRequiredDocumentTypes([])
    setDocumentsLoading(true)
    try {
      const response = await api.get(`/admissions/${admission.id}/documents`)
      setDocuments(response.data.documents || [])
      setRequiredDocumentTypes(response.data.required_document_types || [])
    } catch (err) {
      toast.error(err.response?.data?.error || 'Unable to load documents')
    } finally {
      setDocumentsLoading(false)
    }
  }

  const reviewDocument = async (document, review_status) => {
    if (!documentsAdmission) return
    const key = `${document.id}-${review_status}`
    setDocumentBusy(key)
    try {
      const review_notes = review_status === 'rejected'
        ? window.prompt('Reason for requesting a replacement (this will be emailed to the parent):', document.review_notes || '') || ''
        : ''
      if (review_status === 'rejected' && !review_notes.trim()) {
        setDocumentBusy(null)
        return
      }
      const reviewResponse = await api.put(`/admissions/${documentsAdmission.id}/documents/${document.id}/review`, {
        review_status,
        review_notes,
      })
      if (reviewResponse.data.email_sent) {
        toast.success(review_status === 'accepted' ? 'Document accepted and parent emailed' : 'Replacement requested and parent notified')
      } else if (reviewResponse.data.documents_complete || review_status === 'rejected') {
        toast.error('Document review saved, but the parent email was not delivered. Check the email service configuration.')
      } else {
        toast.success(review_status === 'accepted' ? 'Document accepted' : 'Replacement requested')
      }
      const response = await api.get(`/admissions/${documentsAdmission.id}/documents`)
      setDocuments(response.data.documents || [])
      setRequiredDocumentTypes(response.data.required_document_types || [])
      await load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Unable to update document')
    } finally {
      setDocumentBusy(null)
    }
  }

  const downloadDocument = async (document) => {
    try {
      const response = await api.get(
        `/admissions/${documentsAdmission.id}/documents/${document.id}/download`,
        { responseType: 'blob' }
      )
      const url = URL.createObjectURL(response.data)
      const link = window.document.createElement('a')
      link.href = url
      link.download = document.file_name || 'admission-document'
      window.document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
    } catch {
      toast.error('Unable to download this document')
    }
  }

  const resendLink = async (admission) => {
    if (!window.confirm(`Send a new secure document upload link to ${admission.parent_email || 'the parent'}?`)) return
    try {
      const response = await api.post(`/admissions/${admission.id}/documents/request`)
      toast.success(response.data.email_sent
        ? 'New upload link emailed to parent'
        : 'New link generated, but email could not be sent. Check mail settings.')
      await load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Unable to send document link')
    }
  }

  const confirmApprove = async (id) => {
    if (approving) return
    setApproving(true)
    try {
      const response = await api.put(`/admissions/${id}/status`, {
        status: 'approved',
        class_id: approveClassId || undefined,
      })
      if (response.data.email_sent) {
        toast.success(response.data.student
          ? `Enrolled as ${response.data.student.student_number}; parent notified`
          : 'Application approved and parent emailed')
      } else {
        toast.error(response.data.student
          ? `Student enrolled as ${response.data.student.student_number}, but parent email was not delivered. Check email settings.`
          : 'Application approved, but parent email was not delivered. Check email settings.')
      }
      setApprovingId(null)
      setApproveClassId('')
      await load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Unable to approve application')
    } finally {
      setApproving(false)
    }
  }

  const handleReject = async (admission) => {
    if (!window.confirm(`Reject the application for ${admission.first_name} ${admission.last_name}?`)) return
    try {
      const response = await api.put(`/admissions/${admission.id}/status`, { status: 'rejected' })
      if (response.data.email_sent) toast.success('Application rejected and parent emailed')
      else toast.error('Application rejected, but parent email was not delivered. Check email settings.')
      await load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to reject application')
    }
  }

  const handleCreate = async (event) => {
    event.preventDefault()
    setSaving(true)
    try {
      await api.post('/admissions', form)
      toast.success('Application added. Schedule an assessment as the next step.')
      setShowForm(false)
      setForm(emptyForm())
      await load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to submit application')
    } finally {
      setSaving(false)
    }
  }

  const requiredAccepted = requiredDocumentTypes.length > 0
    && requiredDocumentTypes.every(type => documents.some(doc => doc.document_type === type && doc.review_status === 'accepted'))
    && documents.every(doc => doc.review_status === 'accepted')

  return (
    <div>
      <div className="page-header flex justify-between items-center" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h1 className="page-title">Admissions</h1>
          <p className="page-subtitle">Application → assessment → documents → enrolment</p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}>
          <Plus size={15} strokeWidth={2} /> New Application
        </button>
      </div>

      <div className="stat-grid" style={{ marginBottom: 18 }}>
        <div className="stat-card"><div className="stat-label">Awaiting assessment</div><div className="stat-value">{pendingAssessment}</div></div>
        <div className="stat-card"><div className="stat-label">Awaiting documents</div><div className="stat-value">{awaitingDocuments}</div></div>
        <div className="stat-card"><div className="stat-label">Documents to review</div><div className="stat-value">{pendingReview}</div></div>
      </div>

      {showForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">New Admission Application</span></div>
          <div className="card-body">
            <form onSubmit={handleCreate}>
              <p style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 14 }}>
                Capture the application details first. Do not request documents at this stage. The parent will receive the document upload link only after the assessment is passed.
              </p>
              <div className="form-row">
                <div className="form-group"><label className="form-label">First Name *</label><input className="form-control" required value={form.first_name} onChange={e => setForm({ ...form, first_name: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Last Name *</label><input className="form-control" required value={form.last_name} onChange={e => setForm({ ...form, last_name: e.target.value })} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Grade Applied</label>
                  <select className="form-control" value={form.grade_applied} onChange={e => setForm({ ...form, grade_applied: e.target.value })}>
                    <option value="">Select grade</option>
                    {['ECD - Nursery', 'ECD - Reception', ...Array.from({ length: 12 }, (_, i) => `Grade ${i + 1}`)].map(g => <option key={g}>{g}</option>)}
                  </select>
                </div>
                <div className="form-group"><label className="form-label">Date of Birth</label><input className="form-control" type="date" value={form.date_of_birth} onChange={e => setForm({ ...form, date_of_birth: e.target.value })} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Gender</label><select className="form-control" value={form.gender} onChange={e => setForm({ ...form, gender: e.target.value })}><option value="">Select</option><option value="male">Male</option><option value="female">Female</option></select></div>
                <div className="form-group"><label className="form-label">Previous School</label><input className="form-control" value={form.previous_school} onChange={e => setForm({ ...form, previous_school: e.target.value })} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Parent / Guardian Name *</label><input className="form-control" required value={form.parent_name} onChange={e => setForm({ ...form, parent_name: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Parent Phone *</label><input className="form-control" required placeholder="+260 9XX XXX XXX" value={form.parent_phone} onChange={e => setForm({ ...form, parent_phone: e.target.value })} /></div>
              </div>
              <div className="form-group"><label className="form-label">Parent Email</label><input className="form-control" type="email" required value={form.parent_email} onChange={e => setForm({ ...form, parent_email: e.target.value })} /></div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Create application'}</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="flex gap-2 mb-4" style={{ flexWrap: 'wrap' }}>
        {['all', 'pending', 'approved', 'rejected', 'waitlisted'].map(s => (
          <button key={s} className={`btn ${filter === s ? 'btn-primary' : 'btn-ghost'} btn-sm`} onClick={() => setFilter(s)} style={{ textTransform: 'capitalize' }}>{s}</button>
        ))}
      </div>

      <div className="card">
        <div className="table-wrap">
          <table style={{ minWidth: 980 }}>
            <thead>
              <tr><th>Applicant</th><th>Parent / Guardian</th><th>Applied</th><th>Assessment</th><th>Documents</th><th>Admission</th><th>Next Action</th></tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading…</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No applications</td></tr>
              ) : filtered.map(a => (
                <tr key={a.id}>
                  <td>
                    <div style={{ fontWeight: 700, color: 'var(--ink)' }}>{a.first_name} {a.last_name}</div>
                    <div style={{ fontSize: 11, color: 'var(--muted)' }}>{a.grade_applied || 'Grade not selected'}</div>
                  </td>
                  <td>
                    <div>{a.parent_name || '—'}</div>
                    <div style={{ fontSize: 11, color: 'var(--muted)' }}>{a.parent_email || a.parent_phone || 'No contact details'}</div>
                    <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 4, padding: '2px 7px', fontSize: 10 }} onClick={() => updateParentEmail(a)}>
                      {a.parent_email ? 'Edit email' : 'Add email'}
                    </button>
                  </td>
                  <td style={{ fontSize: 12 }}>{formatDate(a.applied_at)}</td>
                  <td>
                    <span className={`badge ${ASSESSMENT_BADGE[a.assessment_status] || 'badge-gray'}`}>{ASSESSMENT_LABELS[a.assessment_status] || 'Not scheduled'}</span>
                    {a.assessment_at && <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>{formatDateTime(a.assessment_at)}</div>}
                  </td>
                  <td>
                    <div style={{ fontSize: 12, fontWeight: 700 }}>{a.documents_count || 0} uploaded</div>
                    <div style={{ fontSize: 11, color: Number(a.pending_documents) > 0 ? 'var(--amber)' : 'var(--muted)' }}>
                      {a.documents_complete ? 'All required accepted' : `${a.pending_documents || 0} awaiting review`}
                      {Number(a.rejected_documents) > 0 ? ` · ${a.rejected_documents} replacement needed` : ''}
                    </div>
                  </td>
                  <td><span className={`badge ${ADMISSION_BADGE[a.status] || 'badge-gray'}`} style={{ textTransform: 'capitalize' }}>{a.status}</span></td>
                  <td>
                    <div className="flex gap-2" style={{ flexWrap: 'wrap', minWidth: 230 }}>
                      {a.status === 'pending' && <>
                        <button className="btn btn-secondary btn-sm" onClick={() => startAssessment(a)}><CalendarDays size={13} /> Assessment</button>
                        {a.assessment_status === 'passed' && (
                          <>
                            <button className="btn btn-ghost btn-sm" onClick={() => openDocuments(a)}><FileText size={13} /> Documents</button>
                            {!a.documents_complete && <button className="btn btn-ghost btn-sm" onClick={() => resendLink(a)} title="Send a new upload link"><Mail size={13} /></button>}
                          </>
                        )}
                        {a.assessment_status === 'passed' && a.documents_complete && (
                          approvingId === a.id ? (
                            <div className="flex gap-2 items-center">
                              <select className="form-control" style={{ maxWidth: 150 }} value={approveClassId} onChange={e => setApproveClassId(e.target.value)}>
                                <option value="">No class yet</option>
                                {classes.map(c => <option key={c.id} value={c.id}>{c.name} — {c.grade_name}</option>)}
                              </select>
                              <button className="btn btn-primary btn-sm" disabled={approving} onClick={() => confirmApprove(a.id)}><Check size={12} /></button>
                              <button className="btn btn-ghost btn-sm" onClick={() => { setApprovingId(null); setApproveClassId('') }}><X size={12} /></button>
                            </div>
                          ) : <button className="btn btn-primary btn-sm" onClick={() => { setApprovingId(a.id); setApproveClassId('') }}>Approve & enrol</button>
                        )}
                        <button className="btn btn-danger btn-sm" onClick={() => handleReject(a)}>Reject</button>
                      </>}
                      {a.student_id && <Link to={`${basePath}/students/${a.student_id}`} className="btn btn-ghost btn-sm">View student</Link>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {assessmentAdmission && (
        <div style={modalOverlay} onMouseDown={e => { if (e.target === e.currentTarget) setAssessmentAdmission(null) }}>
          <section className="card" style={modalCard}>
            <div className="card-header">
              <span className="card-title">Assessment outcome</span>
              <button className="btn btn-ghost btn-sm" onClick={() => setAssessmentAdmission(null)}><X size={15} /></button>
            </div>
            <div className="card-body">
              <p style={{ fontWeight: 700, marginBottom: 4 }}>{assessmentAdmission.first_name} {assessmentAdmission.last_name}</p>
              <p style={{ color: 'var(--muted)', fontSize: 12, marginBottom: 18 }}>The parent will be notified by email when the assessment status changes. Passing releases the secure document upload link.</p>
              <form onSubmit={saveAssessment}>
                <div className="form-group">
                  <label className="form-label">Assessment status</label>
                  <select className="form-control" value={assessmentForm.assessment_status} onChange={e => setAssessmentForm({ ...assessmentForm, assessment_status: e.target.value })}>
                    <option value="scheduled">Scheduled</option>
                    <option value="passed">Passed</option>
                    <option value="failed">Not passed</option>
                  </select>
                </div>
                {assessmentForm.assessment_status === 'scheduled' && (
                  <div className="form-group">
                    <label className="form-label">Assessment date and time</label>
                    <input className="form-control" type="datetime-local" required value={assessmentForm.assessment_at} onChange={e => setAssessmentForm({ ...assessmentForm, assessment_at: e.target.value })} />
                  </div>
                )}
                <div className="form-group">
                  <label className="form-label">Internal notes (optional)</label>
                  <textarea className="form-control" rows={3} value={assessmentForm.assessment_notes} onChange={e => setAssessmentForm({ ...assessmentForm, assessment_notes: e.target.value })} />
                </div>
                {assessmentForm.assessment_status === 'passed' && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: 12, background: '#ECFDF5', color: '#065F46', borderRadius: 9, fontSize: 12, marginBottom: 16 }}>
                    <Check size={16} /> The parent will receive a secure document upload link valid for 14 days.
                  </div>
                )}
                <div className="flex gap-2">
                  <button type="submit" className="btn btn-primary" disabled={assessmentSaving}>{assessmentSaving ? 'Saving…' : 'Save assessment & notify parent'}</button>
                  <button type="button" className="btn btn-ghost" onClick={() => setAssessmentAdmission(null)}>Cancel</button>
                </div>
              </form>
            </div>
          </section>
        </div>
      )}

      {documentsAdmission && (
        <div style={modalOverlay} onMouseDown={e => { if (e.target === e.currentTarget) setDocumentsAdmission(null) }}>
          <section className="card" style={{ ...modalCard, maxWidth: 820 }}>
            <div className="card-header">
              <div>
                <span className="card-title">Admission documents</span>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 3 }}>{documentsAdmission.first_name} {documentsAdmission.last_name}</div>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => setDocumentsAdmission(null)}><X size={15} /></button>
            </div>
            <div className="card-body">
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9, padding: 12, background: '#EFF6FF', color: '#1E40AF', borderRadius: 9, marginBottom: 16, fontSize: 12 }}>
                <ClipboardCheck size={17} />
                <span>Accept each required document after checking it. The enrolment approval button is unlocked only after all three required documents are accepted.</span>
              </div>
              {documentsLoading ? <div className="loading">Loading documents…</div> : documents.length === 0 ? (
                <div style={{ textAlign: 'center', padding: 24, color: 'var(--muted)' }}>No documents uploaded yet. Use “Resend link” if the parent needs another email.</div>
              ) : (
                <div className="table-wrap">
                  <table style={{ minWidth: 640 }}>
                    <thead><tr><th>Document</th><th>File</th><th>Status</th><th>Review</th></tr></thead>
                    <tbody>
                      {documents.map(doc => (
                        <tr key={doc.id}>
                          <td>
                            <div style={{ fontWeight: 700 }}>{DOCUMENT_LABELS[doc.document_type] || doc.document_label || doc.document_type}</div>
                            {requiredDocumentTypes.includes(doc.document_type) && <span style={{ color: 'var(--amber)', fontSize: 10, fontWeight: 800 }}>REQUIRED</span>}
                          </td>
                          <td>
                            <div style={{ fontSize: 12 }}>{doc.file_name}</div>
                            <div style={{ fontSize: 11, color: 'var(--muted)' }}>{displayBytes(doc.size_bytes)} · {formatDate(doc.uploaded_at)}</div>
                            <button className="btn btn-ghost btn-sm" style={{ marginTop: 5 }} onClick={() => downloadDocument(doc)}><Download size={12} /> Download</button>
                          </td>
                          <td><span className={`badge ${doc.review_status === 'accepted' ? 'badge-green' : doc.review_status === 'rejected' ? 'badge-red' : 'badge-amber'}`}>{doc.review_status}</span>{doc.review_notes && <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>{doc.review_notes}</div>}</td>
                          <td>
                            <div className="flex gap-1">
                              <button className="btn btn-primary btn-sm" disabled={doc.review_status === 'accepted' || !!documentBusy} onClick={() => reviewDocument(doc, 'accepted')} title="Accept document"><Check size={12} /></button>
                              <button className="btn btn-danger btn-sm" disabled={!!documentBusy} onClick={() => reviewDocument(doc, 'rejected')} title="Request replacement"><X size={12} /></button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14, marginTop: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                  {requiredAccepted ? 'All required documents are accepted.' : 'Required checklist: {requiredDocumentTypes.map(type => DOCUMENT_LABELS[type] || type).join(', ')}.'}
                </div>
                <span className={`badge ${requiredAccepted ? 'badge-green' : 'badge-amber'}`}>{requiredAccepted ? 'Ready for enrolment approval' : 'Review outstanding'}</span>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}

const modalOverlay = {
  position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15,23,42,.55)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
}
const modalCard = {
  width: '100%', maxWidth: 620, maxHeight: '90vh', overflowY: 'auto',
  boxShadow: '0 20px 60px rgba(0,0,0,.22)',
}
