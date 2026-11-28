import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CheckCircle2, Clock3, FileText, LockKeyhole, UploadCloud, AlertCircle } from 'lucide-react'
import api from '../utils/api'

const STATUS_LABELS = {
  pending: 'Awaiting review',
  accepted: 'Accepted',
  rejected: 'Replacement needed',
}

const STATUS_CLASS = {
  pending: 'badge-amber',
  accepted: 'badge-green',
  rejected: 'badge-red',
}

const DOCUMENT_OPTIONS = [
  { value: 'birth_certificate', label: 'Birth certificate' },
  { value: 'immunisation_record', label: 'Immunisation records' },
  { value: 'parent_guardian_id', label: 'Parent/guardian ID' },
  { value: 'latest_school_report', label: 'Previous school report(s)' },
  { value: 'transfer_certificate', label: 'Transfer/leaving certificate' },
  { value: 'passport_photo', label: 'Passport-size photograph' },
  { value: 'exam_results', label: 'Grade 9/12 examination results' },
  { value: 'other', label: 'Other supporting document' },
]

export default function AdmissionDocuments() {
  const [searchParams] = useSearchParams()
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  const token = searchParams.get('token') || hashParams.get('token') || ''
  const [application, setApplication] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [documentType, setDocumentType] = useState('birth_certificate')
  const [file, setFile] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [notice, setNotice] = useState('')

  const documentsByType = useMemo(() => {
    const map = new Map()
    for (const doc of application?.documents || []) map.set(doc.document_type, doc)
    return map
  }, [application])

  const checklistOptions = useMemo(() => {
    const schoolChecklist = application?.required_documents || []
    const visibleTypes = new Set(schoolChecklist.map(item => item.type))
    const optional = DOCUMENT_OPTIONS
      .filter(item => !visibleTypes.has(item.value) && item.value === 'other')
      .map(item => ({ type: item.value, label: item.label, required: false }))
    return [...schoolChecklist, ...optional]
  }, [application])

  const load = async () => {
    if (!/^[a-f0-9]{64}$/i.test(token)) {
      setError('This document upload link is missing or invalid. Please use the latest link sent by Pebbles College.')
      setLoading(false)
      return
    }
    try {
      const response = await api.get(`/public/admission-documents/${token}`)
      setApplication(response.data)
      setError('')
    } catch (err) {
      setError(err.response?.data?.error || 'We could not open this secure upload link. Please contact the school.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [token])

  const handleUpload = async (event) => {
    event.preventDefault()
    const formElement = event.currentTarget
    if (!file || uploading) return
    setUploading(true)
    setNotice('')
    setError('')
    try {
      const body = new FormData()
      body.append('document_type', documentType)
      body.append('file', file)
      const response = await api.post(`/public/admission-documents/${token}`, body)
      setNotice(response.data.message || 'Document uploaded securely.')
      setFile(null)
      formElement.reset()
      await load()
    } catch (err) {
      setError(err.response?.data?.error || 'The document could not be uploaded. Please try again.')
    } finally {
      setUploading(false)
    }
  }

  const requiredReady = (application?.required_documents || [])
    .filter(item => item.required)
    .every(item => documentsByType.get(item.type)?.review_status === 'accepted')

  if (loading) {
    return <main className="admission-doc-page"><div className="admission-doc-card"><div className="loading">Opening your secure document link…</div></div></main>
  }

  return (
    <main className="admission-doc-page">
      <style>{`
        .admission-doc-page{min-height:100vh;background:linear-gradient(180deg,#eff6ff 0%,#f8fafc 360px);padding:36px 16px 56px;color:#0f172a}
        .admission-doc-wrap{max-width:760px;margin:0 auto}
        .admission-doc-brand{font-weight:800;font-size:14px;letter-spacing:.08em;text-transform:uppercase;color:#1e40af;margin-bottom:18px}
        .admission-doc-card{background:#fff;border:1px solid #e2e8f0;border-radius:18px;box-shadow:0 14px 40px rgba(15,23,42,.07);overflow:hidden}
        .admission-doc-head{padding:28px 30px 22px;border-bottom:1px solid #e2e8f0}
        .admission-doc-head h1{font-size:26px;line-height:1.2;margin:0 0 8px;font-weight:800}
        .admission-doc-head p{color:#64748b;font-size:14px;margin:0}
        .admission-doc-body{padding:24px 30px 30px}
        .admission-doc-security{display:flex;gap:10px;align-items:center;padding:11px 13px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;color:#1e40af;font-size:12px;margin-bottom:20px}
        .admission-doc-file{display:flex;align-items:center;justify-content:space-between;gap:14px;border:1px solid #e2e8f0;border-radius:12px;padding:14px;margin-bottom:10px}
        .admission-doc-file-title{font-weight:700;font-size:14px}
        .admission-doc-file-meta{color:#64748b;font-size:12px;margin-top:3px;overflow-wrap:anywhere}
        .admission-doc-form{margin-top:24px;padding:18px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px}
        .admission-doc-note{font-size:12px;color:#64748b;line-height:1.6;margin-top:8px}
        .admission-doc-alert{display:flex;gap:9px;align-items:flex-start;border-radius:10px;padding:12px 14px;font-size:13px;margin-bottom:14px}
        .admission-doc-alert.error{background:#fef2f2;border:1px solid #fecaca;color:#991b1b}
        .admission-doc-alert.success{background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46}
        .admission-doc-empty{font-size:13px;color:#64748b;padding:8px 0}
        .admission-doc-required{font-size:11px;font-weight:700;color:#b45309;margin-left:5px}
        .admission-doc-footer{text-align:center;color:#64748b;font-size:12px;margin-top:18px}
        .admission-doc-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;background:#1c4ed8;color:#fff;border:0;border-radius:10px;padding:11px 18px;font-size:13px;font-weight:700;cursor:pointer}
        .admission-doc-btn:disabled{opacity:.55;cursor:not-allowed}
        @media(max-width:600px){.admission-doc-page{padding:20px 12px 40px}.admission-doc-head,.admission-doc-body{padding:20px}.admission-doc-head h1{font-size:22px}.admission-doc-file{align-items:flex-start;flex-direction:column}}
      `}</style>
      <div className="admission-doc-wrap">
        <div className="admission-doc-brand">Pebbles College International School</div>
        <section className="admission-doc-card">
          <header className="admission-doc-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 9, color: '#1d4ed8', fontSize: 12, fontWeight: 800, marginBottom: 10 }}>
              <LockKeyhole size={16} /> SECURE ADMISSION DOCUMENTS
            </div>
            <h1>Complete your child’s documents</h1>
            {application && <p>Application for <strong>{application.student_name}</strong>{application.grade_applied ? ` · ${application.grade_applied}` : ''}</p>}
          </header>
          <div className="admission-doc-body">
            <div className="admission-doc-security">
              <LockKeyhole size={17} />
              <span>This private link is for your family only. It expires on {application?.expires_at ? new Date(application.expires_at).toLocaleDateString() : 'the date stated in your email'}.</span>
            </div>

            {error && <div className="admission-doc-alert error"><AlertCircle size={17} /><span>{error}</span></div>}
            {notice && <div className="admission-doc-alert success"><CheckCircle2 size={17} /><span>{notice}</span></div>}

            {application && <>
              <h2 style={{ fontSize: 16, margin: '0 0 5px' }}>Required documents</h2>
              <p style={{ color: '#64748b', fontSize: 13, margin: '0 0 15px' }}>Upload clear, readable scans or photographs. PDF, JPG and PNG files up to 5 MB are accepted.</p>

              {checklistOptions.map(option => {
                const doc = documentsByType.get(option.type)
                return (
                  <div className="admission-doc-file" key={option.type}>
                    <div style={{ display: 'flex', gap: 11, minWidth: 0 }}>
                      <FileText size={20} color="#64748b" style={{ flexShrink: 0, marginTop: 2 }} />
                      <div style={{ minWidth: 0 }}>
                        <div className="admission-doc-file-title">
                          {option.label}
                          {option.required && <span className="admission-doc-required">REQUIRED</span>}
                        </div>
                        <div className="admission-doc-file-meta">
                          {doc ? doc.file_name : 'Not uploaded yet'}
                          {doc?.review_notes ? ` · ${doc.review_notes}` : ''}
                        </div>
                      </div>
                    </div>
                    {doc
                      ? <span className={`badge ${STATUS_CLASS[doc.review_status] || 'badge-gray'}`}>{STATUS_LABELS[doc.review_status] || doc.review_status}</span>
                      : <span className="badge badge-gray">Outstanding</span>}
                  </div>
                )
              })}

              {application.documents_complete ? (
                <div className="admission-doc-alert success" style={{ marginTop: 20, marginBottom: 0 }}>
                  <CheckCircle2 size={18} />
                  <span><strong>All required documents have been accepted.</strong> The Admissions team will contact you about enrolment.</span>
                </div>
              ) : (
                <form className="admission-doc-form" onSubmit={handleUpload}>
                  <h2 style={{ fontSize: 15, margin: '0 0 14px' }}>Upload a document</h2>
                  <div className="form-group">
                    <label className="form-label" htmlFor="document-type">Document type</label>
                    <select id="document-type" className="form-control" value={documentType} onChange={e => setDocumentType(e.target.value)}>
                      {DOCUMENT_OPTIONS.map(option => <option value={option.value} key={option.value}>{option.label}</option>)}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label" htmlFor="document-file">Choose file</label>
                    <input
                      id="document-file"
                      className="form-control"
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                      required
                      onChange={e => setFile(e.target.files?.[0] || null)}
                    />
                  </div>
                  <div className="admission-doc-note">For a rejected document, select the same document type and upload a clearer replacement. The latest upload will be reviewed by the school.</div>
                  <button className="admission-doc-btn" type="submit" disabled={!file || uploading} style={{ marginTop: 16 }}>
                    <UploadCloud size={16} /> {uploading ? 'Uploading securely…' : 'Upload document'}
                  </button>
                </form>
              )}

              <p className="admission-doc-footer">
                <Clock3 size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                {requiredReady ? 'Required files are accepted.' : 'Your documents will be reviewed by the Admissions team.'}
              </p>
            </>}
          </div>
        </section>
        <p className="admission-doc-footer">Need help? Contact Pebbles College through the school office.</p>
      </div>
    </main>
  )
}
