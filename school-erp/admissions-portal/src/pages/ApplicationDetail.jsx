import { useState, useEffect } from 'react'
import { useParams, useNavigate, Link, Navigate } from 'react-router-dom'
import api from '../utils/api'

const STAGE_LABELS = {
  draft:                 { label: 'Draft',              variant: 'draft' },
  enquiry:               { label: 'Enquiry Received',   variant: 'info' },
  submitted:             { label: 'Submitted',          variant: 'info' },
  under_review:          { label: 'Under Review',       variant: 'info' },
  documents_required:    { label: 'Documents Needed',   variant: 'warning' },
  assessment_invited:    { label: 'Assessment Invited', variant: 'warning' },
  assessment_scheduled:  { label: 'Assessment Scheduled', variant: 'info' },
  assessment_completed:  { label: 'Assessment Done',    variant: 'info' },
  decision_pending:      { label: 'Decision Pending',   variant: 'info' },
  approved:              { label: 'Approved',           variant: 'success' },
  rejected:              { label: 'Rejected',           variant: 'error' },
  waitlisted:            { label: 'Waitlisted',         variant: 'neutral' },
  registration_pending:  { label: 'Registration Pending', variant: 'warning' },
  enrolment_pending:     { label: 'Enrolment Pending',  variant: 'warning' },
  enrolled:              { label: 'Enrolled',           variant: 'success' },
}

const DOC_TYPE_LABELS = {
  birth_certificate:   'Birth Certificate',
  passport:            'Passport or National ID',
  school_report:       'Previous School Report',
  immunization_record: 'Immunization / Vaccination Records',
  proof_of_address:    'Proof of Address',
  other:               'Other Document',
}

function StageBadge({ stage }) {
  const cfg = STAGE_LABELS[stage] || { label: stage, variant: 'neutral' }
  return (
    <span className={`stage-badge stage-badge--${cfg.variant}`}>{cfg.label}</span>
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
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState(null)
  // Per-document download errors keyed by doc.id
  const [downloadErrors, setDownloadErrors] = useState({})

  useEffect(() => {
    api.get(`/admissions/my/${id}`)
      .then(res => {
        setApp(res.data)
        setDocs(res.data.documents || [])
        setLoading(false)
      })
      .catch(err => {
        setError(err.response?.status === 404 ? 'not_found' : 'error')
        setLoading(false)
      })
  }, [id])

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

  const submittedDate = app.submitted_at
    ? new Date(app.submitted_at).toLocaleDateString('en-ZM', {
        day: 'numeric', month: 'long', year: 'numeric',
      })
    : null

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

      <div className="detail-layout">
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

          {docs.length > 0 && (
            <DetailSection title="Supporting Documents">
              <table className="doc-table">
                <thead>
                  <tr><th>Type</th><th>Filename</th><th></th></tr>
                </thead>
                <tbody>
                  {docs.map(doc => (
                    <tr key={doc.id}>
                      <td>{DOC_TYPE_LABELS[doc.doc_type] || doc.doc_type}</td>
                      <td className="doc-filename">{doc.original_filename}</td>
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
          <div className="detail-status-card">
            <h3>Application Status</h3>
            <StageBadge stage={app.stage} />
            {submittedDate && (
              <p className="detail-submitted">Submitted {submittedDate}</p>
            )}
            {app.application_reference && (
              <p className="detail-ref-num">
                <span>Reference</span>
                <strong>{app.application_reference}</strong>
              </p>
            )}
          </div>

          {app.stage === 'documents_required' && (
            <div className="callout callout--warning">
              <strong>Action required:</strong> The admissions team has requested
              additional documents. Please contact the school.
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
