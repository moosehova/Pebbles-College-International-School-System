import { useState, useEffect, useRef } from 'react'
import { useParams, useNavigate, Link, Navigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import api from '../utils/api'
import useAppDraft from '../hooks/useAppDraft'

// ── Constants ─────────────────────────────────────────────────────────────────

const STEPS = [
  { number: 1, label: 'Child',       title: 'Child Information' },
  { number: 2, label: 'Parent',      title: 'Parent / Guardian' },
  { number: 3, label: 'Academics',   title: 'Academic Preferences' },
  { number: 4, label: 'Background',  title: 'Previous Education' },
  { number: 5, label: 'Documents',   title: 'Supporting Documents' },
  { number: 6, label: 'Review',      title: 'Review & Submit' },
]

const CURRENT_YEAR = new Date().getFullYear()
const YEAR_OPTIONS = [0, 1, 2, 3, 4].map(n => String(CURRENT_YEAR + n))

const GRADE_OPTIONS = [
  'Reception', 'Year 1', 'Year 2', 'Year 3', 'Year 4', 'Year 5', 'Year 6',
  'Year 7', 'Year 8', 'Year 9', 'Year 10', 'Year 11', 'Year 12',
]

// doc_type is VARCHAR(50) with no CHECK constraint on the backend (admissions-parent.js line 375:
// `const doc_type = req.body.doc_type || 'other'`). Any string is accepted; these values are
// display labels only. Do not add a DB enum or server-side validation without a migration plan.
const DOC_TYPES = [
  { value: 'birth_certificate',   label: 'Birth Certificate' },
  { value: 'passport',            label: 'Passport or National ID' },
  { value: 'school_report',       label: 'Previous School Report' },
  { value: 'immunization_record', label: 'Immunization / Vaccination Records' },
  { value: 'proof_of_address',    label: 'Proof of Address' },
  { value: 'other',               label: 'Other Document' },
]

const EMPTY_FORM = {
  first_name: '', last_name: '', date_of_birth: '', gender: '', nationality: '',
  parent_name: '', relationship_to_child: '', parent_phone: '', parent_email: '', alternate_contact: '',
  grade_applied: '', academic_year_target: '', campus: '', preferred_start_date: '',
  previous_school: '', previous_grade: '', previous_school_reason: '',
  declaration_accepted: false,
}

// Fields PATCHed per step (Step 5 handles documents separately)
const STEP_FIELDS = {
  1: ['first_name','last_name','date_of_birth','gender','nationality'],
  2: ['parent_name','relationship_to_child','parent_phone','parent_email','alternate_contact'],
  3: ['grade_applied','academic_year_target','campus','preferred_start_date'],
  4: ['previous_school','previous_grade','previous_school_reason'],
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function validateStep(step, data) {
  const e = {}
  if (step === 1) {
    if (!data.first_name?.trim())  e.first_name  = "Child's first name is required"
    if (!data.last_name?.trim())   e.last_name   = "Child's last name is required"
    if (!data.date_of_birth)       e.date_of_birth = 'Date of birth is required'
    if (!data.gender)              e.gender      = 'Gender is required'
  }
  if (step === 2) {
    if (!data.parent_name?.trim())          e.parent_name           = 'Parent / guardian name is required'
    if (!data.relationship_to_child)        e.relationship_to_child = 'Relationship is required'
    if (!data.parent_phone?.trim())         e.parent_phone          = 'Phone number is required'
    if (!data.parent_email?.trim())         e.parent_email          = 'Email address is required'
  }
  if (step === 3) {
    if (!data.grade_applied)         e.grade_applied        = 'Year level is required'
    if (!data.academic_year_target)  e.academic_year_target = 'Academic year is required'
  }
  return e
}

function draftToFormData(d) {
  return {
    first_name:            d.first_name            || '',
    last_name:             d.last_name             || '',
    date_of_birth:         d.date_of_birth         ? d.date_of_birth.split('T')[0] : '',
    gender:                d.gender                || '',
    nationality:           d.nationality           || '',
    parent_name:           d.parent_name           || '',
    relationship_to_child: d.relationship_to_child || '',
    parent_phone:          d.parent_phone          || '',
    parent_email:          d.parent_email          || '',
    alternate_contact:     d.alternate_contact     || '',
    grade_applied:         d.grade_applied         || '',
    academic_year_target:  d.academic_year_target  || '',
    campus:                d.campus                || '',
    preferred_start_date:  d.preferred_start_date  ? d.preferred_start_date.split('T')[0] : '',
    previous_school:       d.previous_school       || '',
    previous_grade:        d.previous_grade        || '',
    previous_school_reason: d.previous_school_reason || '',
    declaration_accepted:  false,
  }
}

function pickStepFields(step, data) {
  const keys = STEP_FIELDS[step] || []
  return Object.fromEntries(keys.map(k => [k, data[k] || null]))
}

// Start at the first incomplete required section
function inferStartStep(draft) {
  if (!draft) return 1
  if (!draft.first_name || !draft.last_name || !draft.date_of_birth || !draft.gender) return 1
  if (!draft.parent_name || !draft.relationship_to_child || !draft.parent_phone) return 2
  if (!draft.grade_applied || !draft.academic_year_target) return 3
  return 5
}

// ── Sub-components ────────────────────────────────────────────────────────────

function SaveStatus({ status }) {
  const map = {
    unsaved: { text: 'Unsaved changes', cls: 'save-status--unsaved' },
    saving:  { text: 'Saving…',         cls: 'save-status--saving'  },
    saved:   { text: 'Saved',           cls: 'save-status--saved'   },
    error:   { text: 'Save failed',     cls: 'save-status--error'   },
  }
  const s = map[status]
  if (!s) return null
  return (
    <span className={`save-status ${s.cls}`} aria-live="polite">
      {s.text}
    </span>
  )
}

function WizardProgress({ currentStep }) {
  return (
    <nav className="wizard-progress" aria-label="Application steps">
      {STEPS.map((s, i) => (
        <div
          key={s.number}
          className={`wiz-step ${s.number < currentStep ? 'wiz-step--done' : ''} ${s.number === currentStep ? 'wiz-step--active' : ''}`}
        >
          {i > 0 && <div className={`wiz-connector ${s.number <= currentStep ? 'wiz-connector--done' : ''}`} />}
          <div className="wiz-circle">
            {s.number < currentStep ? '✓' : s.number}
          </div>
          <span className="wiz-label">{s.label}</span>
        </div>
      ))}
    </nav>
  )
}

function Field({ label, required, children, error, hint, htmlFor }) {
  return (
    <div className={`form-group${error ? ' form-group--error' : ''}`}>
      <label className="form-label" htmlFor={htmlFor}>
        {label}{required && <span className="req-mark" aria-hidden="true"> *</span>}
      </label>
      {hint && <span className="form-hint">{hint}</span>}
      {children}
      {error && <span className="form-error" role="alert">{error}</span>}
    </div>
  )
}

// ── Step 1: Child Information ─────────────────────────────────────────────────

function Step1({ data, onChange, errors }) {
  const today = new Date().toISOString().split('T')[0]
  return (
    <div className="wizard-step-body">
      <p className="step-desc">Tell us about the child applying for admission.</p>
      <div className="form-row">
        <Field label="First name" required htmlFor="first_name" error={errors.first_name}>
          <input id="first_name" className="form-control" value={data.first_name}
            onChange={e => onChange('first_name', e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Last name" required htmlFor="last_name" error={errors.last_name}>
          <input id="last_name" className="form-control" value={data.last_name}
            onChange={e => onChange('last_name', e.target.value)} autoComplete="off" />
        </Field>
      </div>
      <div className="form-row">
        <Field label="Date of birth" required htmlFor="date_of_birth" error={errors.date_of_birth}>
          <input type="date" id="date_of_birth" className="form-control" value={data.date_of_birth}
            max={today} onChange={e => onChange('date_of_birth', e.target.value)} />
        </Field>
        <Field label="Gender" required htmlFor="gender" error={errors.gender}>
          <select id="gender" className="form-control" value={data.gender}
            onChange={e => onChange('gender', e.target.value)}>
            <option value="">Select…</option>
            <option value="Male">Male</option>
            <option value="Female">Female</option>
            <option value="Other">Other</option>
            <option value="Prefer not to say">Prefer not to say</option>
          </select>
        </Field>
      </div>
      <Field label="Nationality" htmlFor="nationality">
        <input id="nationality" className="form-control" value={data.nationality}
          onChange={e => onChange('nationality', e.target.value)} placeholder="e.g. Zambian" />
      </Field>
    </div>
  )
}

// ── Step 2: Parent / Guardian ─────────────────────────────────────────────────

function Step2({ data, onChange, errors }) {
  return (
    <div className="wizard-step-body">
      <p className="step-desc">Please provide parent or guardian contact details.</p>
      <div className="form-row">
        <Field label="Full name" required htmlFor="parent_name" error={errors.parent_name}>
          <input id="parent_name" className="form-control" value={data.parent_name}
            onChange={e => onChange('parent_name', e.target.value)} />
        </Field>
        <Field label="Relationship to child" required htmlFor="relationship_to_child"
          error={errors.relationship_to_child}>
          <select id="relationship_to_child" className="form-control" value={data.relationship_to_child}
            onChange={e => onChange('relationship_to_child', e.target.value)}>
            <option value="">Select…</option>
            <option value="Parent">Parent</option>
            <option value="Guardian">Guardian</option>
            <option value="Other">Other</option>
          </select>
        </Field>
      </div>
      <div className="form-row">
        <Field label="Phone number" required htmlFor="parent_phone" error={errors.parent_phone}>
          <input type="tel" id="parent_phone" className="form-control" value={data.parent_phone}
            onChange={e => onChange('parent_phone', e.target.value)} placeholder="+260…" />
        </Field>
        <Field label="Email address" required htmlFor="parent_email" error={errors.parent_email}>
          <input type="email" id="parent_email" className="form-control" value={data.parent_email}
            onChange={e => onChange('parent_email', e.target.value)} />
        </Field>
      </div>
      <Field label="Alternate contact" htmlFor="alternate_contact"
        hint="Secondary phone number or email (optional)">
        <input id="alternate_contact" className="form-control" value={data.alternate_contact}
          onChange={e => onChange('alternate_contact', e.target.value)} />
      </Field>
    </div>
  )
}

// ── Step 3: Academic Preferences ─────────────────────────────────────────────

function Step3({ data, onChange, errors }) {
  return (
    <div className="wizard-step-body">
      <p className="step-desc">Which year level and intake are you applying for?</p>
      <div className="form-row">
        <Field label="Year level applying for" required htmlFor="grade_applied" error={errors.grade_applied}>
          <select id="grade_applied" className="form-control" value={data.grade_applied}
            onChange={e => onChange('grade_applied', e.target.value)}>
            <option value="">Select…</option>
            {GRADE_OPTIONS.map(g => <option key={g} value={g}>{g}</option>)}
          </select>
        </Field>
        <Field label="Academic year (intake)" required htmlFor="academic_year_target"
          error={errors.academic_year_target}>
          <select id="academic_year_target" className="form-control" value={data.academic_year_target}
            onChange={e => onChange('academic_year_target', e.target.value)}>
            <option value="">Select…</option>
            {YEAR_OPTIONS.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </Field>
      </div>
      <div className="form-row">
        <Field label="Campus" htmlFor="campus" hint="If the school has multiple campuses">
          <input id="campus" className="form-control" value={data.campus}
            onChange={e => onChange('campus', e.target.value)} placeholder="e.g. Main Campus" />
        </Field>
        <Field label="Preferred start date" htmlFor="preferred_start_date">
          <input type="date" id="preferred_start_date" className="form-control"
            value={data.preferred_start_date}
            onChange={e => onChange('preferred_start_date', e.target.value)} />
        </Field>
      </div>
    </div>
  )
}

// ── Step 4: Previous Education ────────────────────────────────────────────────

function Step4({ data, onChange }) {
  return (
    <div className="wizard-step-body">
      <p className="step-desc">Tell us about the child's current or most recent school. All fields are optional.</p>
      <Field label="Previous school name" htmlFor="previous_school">
        <input id="previous_school" className="form-control" value={data.previous_school}
          onChange={e => onChange('previous_school', e.target.value)}
          placeholder="Name of current or most recent school" />
      </Field>
      <Field label="Current year level" htmlFor="previous_grade">
        <input id="previous_grade" className="form-control" value={data.previous_grade}
          onChange={e => onChange('previous_grade', e.target.value)} placeholder="e.g. Year 5" />
      </Field>
      <Field label="Reason for changing schools" htmlFor="previous_school_reason">
        <textarea id="previous_school_reason" className="form-control" rows={4}
          value={data.previous_school_reason}
          onChange={e => onChange('previous_school_reason', e.target.value)}
          placeholder="Optional — why is the child moving schools?" />
      </Field>
    </div>
  )
}

// ── Step 5: Documents ─────────────────────────────────────────────────────────

function Step5Documents({ draftId }) {
  const [docs, setDocs]                   = useState([])
  const [docsLoading, setDocsLoading]     = useState(!!draftId)
  const [selectedDocType, setDocType]     = useState('birth_certificate')
  const [selectedFile, setSelectedFile]   = useState(null)
  const [fileError, setFileError]         = useState(null)
  const [uploading, setUploading]         = useState(false)
  const [uploadProgress, setProgress]     = useState(0)
  const [uploadError, setUploadError]     = useState(null)
  // Per-document download errors keyed by doc.id
  const [downloadErrors, setDownloadErrors] = useState({})
  const fileInputRef                      = useRef(null)

  useEffect(() => {
    if (!draftId) { setDocsLoading(false); return }
    api.get(`/admissions/my/${draftId}/documents`)
      .then(res => { setDocs(res.data); setDocsLoading(false) })
      .catch(() => setDocsLoading(false))
  }, [draftId])

  function handleFileSelect(e) {
    setFileError(null)
    const file = e.target.files[0]
    if (!file) return
    const ext = file.name.split('.').pop().toLowerCase()
    if (!['pdf', 'jpg', 'jpeg', 'png'].includes(ext)) {
      setFileError('Only PDF, JPG, or PNG files are allowed.')
      e.target.value = ''
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      setFileError('File must be 10 MB or smaller.')
      e.target.value = ''
      return
    }
    setSelectedFile(file)
  }

  async function handleUpload() {
    if (!selectedFile || !draftId) return
    setUploading(true)
    setUploadError(null)
    setProgress(0)
    const fd = new FormData()
    fd.append('file', selectedFile)
    fd.append('doc_type', selectedDocType)
    try {
      const res = await api.post(`/admissions/my/${draftId}/documents`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: ev => {
          if (ev.total) setProgress(Math.round((ev.loaded / ev.total) * 100))
        },
      })
      setDocs(prev => [res.data, ...prev])
      setSelectedFile(null)
      setProgress(0)
      if (fileInputRef.current) fileInputRef.current.value = ''
    } catch (err) {
      setUploadError(err.response?.data?.error || 'Upload failed. Please try again.')
    } finally {
      setUploading(false)
    }
  }

  async function handleDownload(doc) {
    setDownloadErrors(prev => ({ ...prev, [doc.id]: null }))
    // Pre-open the target window synchronously (before the await) so the browser
    // treats it as a direct user-gesture response and does not block the popup.
    let targetWin = null
    // Do NOT pass noopener/noreferrer here — those flags cause window.open to return
    // null in several browsers, making the pre-opened window unusable.
    try { targetWin = window.open('', '_blank') } catch { /* ignored */ }
    if (targetWin) targetWin.opener = null
    try {
      const res = await api.get(`/admissions/my/${draftId}/documents/${doc.id}/download`, {
        responseType: 'blob',
      })
      const ct = res.headers['content-type'] || ''
      if (ct.includes('application/json')) {
        // Firebase: response is a JSON blob containing { url, expires_in_seconds }
        const json = JSON.parse(await res.data.text())
        if (targetWin) {
          targetWin.location.href = json.url
        } else {
          // Pre-open was blocked — navigate anchor as fallback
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

  function fmtSize(b) {
    if (!b) return ''
    if (b < 1024) return `${b} B`
    if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`
    return `${(b / (1024 * 1024)).toFixed(1)} MB`
  }

  return (
    <div className="wizard-step-body">
      <p className="step-desc">
        Upload supporting documents. You can add more after submission if requested.
      </p>

      {!draftId ? (
        <div className="callout callout--info">
          Complete step 1 first, then return here to upload documents.
        </div>
      ) : (
        <>
          <div className="doc-upload-panel">
            <h3 className="doc-upload-title">Upload a document</h3>
            <div className="form-row">
              <Field label="Document type" htmlFor="doc_type">
                <select id="doc_type" className="form-control" value={selectedDocType}
                  onChange={e => setDocType(e.target.value)}>
                  {DOC_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </Field>
              <Field label="File" htmlFor="doc_file" hint="PDF, JPG or PNG · Max 10 MB"
                error={fileError}>
                <input ref={fileInputRef} id="doc_file" type="file" className="form-control"
                  accept=".pdf,.jpg,.jpeg,.png" onChange={handleFileSelect} />
              </Field>
            </div>
            {uploading && (
              <div className="upload-progress-wrap" role="progressbar"
                aria-valuenow={uploadProgress} aria-valuemin={0} aria-valuemax={100}
                aria-label="Upload progress">
                <div className="upload-progress-bar" style={{ width: `${uploadProgress}%` }} />
              </div>
            )}
            {uploadError && <p className="form-error">{uploadError}</p>}
            <button className="btn btn-secondary" onClick={handleUpload}
              disabled={!selectedFile || uploading} aria-disabled={!selectedFile || uploading}>
              {uploading ? 'Uploading…' : 'Upload document'}
            </button>
          </div>

          <div className="doc-list">
            <h3 className="doc-list-title">Uploaded documents ({docs.length})</h3>
            {docsLoading ? (
              <p>Loading…</p>
            ) : docs.length === 0 ? (
              <p className="doc-list-empty">
                No documents uploaded. Documents are optional for initial submission.
              </p>
            ) : (
              <table className="doc-table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Filename</th>
                    <th>Size</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {docs.map(doc => (
                    <tr key={doc.id}>
                      <td>{DOC_TYPES.find(t => t.value === doc.doc_type)?.label || doc.doc_type}</td>
                      <td className="doc-filename">{doc.original_filename}</td>
                      <td>{fmtSize(doc.file_size)}</td>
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
            )}
          </div>
        </>
      )}
    </div>
  )
}

// ── Step 6: Review & Submit ───────────────────────────────────────────────────

function Step6Review({ data, draft, errors, submitError, onDeclarationChange, onGoToStep }) {
  const docCount = draft?.document_count ?? 0
  const submissionRequired = ['first_name','last_name','date_of_birth','gender','grade_applied','academic_year_target']
  const missing = submissionRequired.filter(f => !data[f])

  function Section({ title, step, children }) {
    return (
      <div className="review-section">
        <div className="review-section-hd">
          <h3>{title}</h3>
          <button className="btn-link" onClick={() => onGoToStep(step)}>Edit</button>
        </div>
        {children}
      </div>
    )
  }

  function Row({ label, value }) {
    return (
      <div className="review-row">
        <span className="review-lbl">{label}</span>
        <span className="review-val">{value || <em className="review-empty">Not provided</em>}</span>
      </div>
    )
  }

  return (
    <div className="wizard-step-body">
      <p className="step-desc">Review your application before submitting.</p>

      {missing.length > 0 && (
        <div className="callout callout--warning" role="alert">
          <strong>Missing required information:</strong>{' '}
          {missing.map(f => f.replace(/_/g, ' ')).join(', ')}.{' '}
          Please go back and complete these fields.
        </div>
      )}

      <Section title="Child Information" step={1}>
        <Row label="Name"          value={`${data.first_name} ${data.last_name}`.trim()} />
        <Row label="Date of birth" value={data.date_of_birth} />
        <Row label="Gender"        value={data.gender} />
        <Row label="Nationality"   value={data.nationality} />
      </Section>

      <Section title="Parent / Guardian" step={2}>
        <Row label="Name"             value={data.parent_name} />
        <Row label="Relationship"     value={data.relationship_to_child} />
        <Row label="Phone"            value={data.parent_phone} />
        <Row label="Email"            value={data.parent_email} />
        <Row label="Alt. contact"     value={data.alternate_contact} />
      </Section>

      <Section title="Academic Preferences" step={3}>
        <Row label="Year level"    value={data.grade_applied} />
        <Row label="Intake year"   value={data.academic_year_target} />
        <Row label="Campus"        value={data.campus} />
        <Row label="Preferred start" value={data.preferred_start_date} />
      </Section>

      <Section title="Previous Education" step={4}>
        <Row label="Previous school" value={data.previous_school} />
        <Row label="Current grade"   value={data.previous_grade} />
        <Row label="Reason"          value={data.previous_school_reason} />
      </Section>

      <div className="review-section">
        <div className="review-section-hd">
          <h3>Supporting Documents</h3>
          <button className="btn-link" onClick={() => onGoToStep(5)}>Manage</button>
        </div>
        <p className="review-doc-count">
          {docCount} document{docCount !== 1 ? 's' : ''} uploaded.
        </p>
        {docCount === 0 && (
          <p className="review-doc-hint">
            Documents are not required for initial submission but may be requested later.
          </p>
        )}
      </div>

      <div className="declaration-box">
        <h3>Declaration</h3>
        <p>
          By submitting this application, I confirm that the information provided is accurate
          and complete to the best of my knowledge. I understand that providing false information
          may result in the withdrawal of any offer made.
        </p>
        <label className="declaration-label">
          <input type="checkbox" id="declaration_accepted"
            checked={!!data.declaration_accepted}
            onChange={e => onDeclarationChange(e.target.checked)} />
          <span>I confirm the information is accurate and accept the terms above.</span>
        </label>
        {errors.declaration_accepted && (
          <p className="form-error" role="alert">{errors.declaration_accepted}</p>
        )}
      </div>

      {submitError && (
        <div className="callout callout--error" role="alert">
          <strong>Submission failed:</strong> {submitError.message}
          {submitError.missing?.length > 0 && (
            <p>Missing: {submitError.missing.map(f => f.replace(/_/g, ' ')).join(', ')}</p>
          )}
        </div>
      )}
    </div>
  )
}

// ── Submission confirmation ───────────────────────────────────────────────────

function SubmissionConfirmation({ application }) {
  return (
    <div className="confirm-screen">
      <div className="confirm-icon" aria-hidden="true">✓</div>
      <h1>Enquiry Received!</h1>
      <p>Your enquiry reference number is:</p>
      <div className="confirm-ref">{application.application_reference}</div>
      <p className="confirm-sub">
        Our admissions team will review your enquiry and contact you about the next steps.
      </p>
      <div className="confirm-actions">
        <Link to="/dashboard" className="btn btn-primary">Back to dashboard</Link>
        <Link to="/applications" className="btn btn-secondary">View all applications</Link>
      </div>
    </div>
  )
}

// ── Error state ───────────────────────────────────────────────────────────────

function WizardError({ message }) {
  return (
    <div className="wizard-layout">
      <div className="wizard-error-state">
        <p>{message}</p>
        <Link to="/dashboard" className="btn btn-primary">Back to dashboard</Link>
      </div>
    </div>
  )
}

// ── Main wizard ───────────────────────────────────────────────────────────────

export default function ApplicationWizard() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()

  const [currentStep, setCurrentStep]       = useState(1)
  const [draftId, setDraftId]               = useState(id || null)
  const [formData, setFormData]             = useState(EMPTY_FORM)
  const [stepErrors, setStepErrors]         = useState({})
  const [saveStepError, setSaveStepError]   = useState(null)
  const [submitted, setSubmitted]           = useState(null)
  const [submitError, setSubmitError]       = useState(null)
  const [duplicateId, setDuplicateId]       = useState(null)
  const [creating, setCreating]             = useState(false)
  const [formInitialized, setFormInitialized] = useState(false)
  // Prevents step-inference from overwriting the step set during draft creation
  const draftCreatedRef = useRef(false)

  const { draft, loading, saveStatus, loadError, scheduleSave, saveNow, create, submit } =
    useAppDraft(draftId)

  // Warn on browser-close / tab-close while there are pending unsaved changes.
  // Note: full in-app navigation blocking requires upgrading to createBrowserRouter
  // (useBlocker only works with data routers). Deferred — out of scope here.
  useEffect(() => {
    if (saveStatus !== 'unsaved') return
    const handler = e => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [saveStatus])

  // Initialize form from draft once — on first load or after creation.
  // Skipped on subsequent PATCH responses so user's mid-edit input isn't clobbered.
  useEffect(() => {
    if (!draft || formInitialized) return
    if (draft.stage !== 'draft') {
      navigate(`/applications/${draft.id}`, { replace: true })
      return
    }
    setFormData(draftToFormData(draft))
    if (!draftCreatedRef.current) {
      const inferred = inferStartStep(draft)
      if (inferred > 1) setCurrentStep(inferred)
    }
    draftCreatedRef.current = false
    setFormInitialized(true)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, formInitialized])

  // Pre-fill parent name and email from auth user for new applications
  useEffect(() => {
    if (!id && user) {
      setFormData(prev => ({
        ...prev,
        parent_name:  [user.first_name, user.last_name].filter(Boolean).join(' ') || prev.parent_name,
        parent_email: user.email || prev.parent_email,
      }))
    }
  }, [id, user])

  function handleChange(field, value) {
    setSaveStepError(null)
    const next = { ...formData, [field]: value }
    setFormData(next)
    if (draftId) scheduleSave(draftId, { [field]: value })
  }

  async function handleContinue() {
    const errors = validateStep(currentStep, formData)
    if (Object.keys(errors).length) {
      setStepErrors(errors)
      return
    }
    setStepErrors({})
    setDuplicateId(null)

    if (currentStep === 1 && !draftId) {
      // First step and no draft yet — create it now
      setCreating(true)
      try {
        const created = await create(pickStepFields(1, formData))
        draftCreatedRef.current = true
        setDraftId(created.id)
        navigate(`/applications/${created.id}/edit`, { replace: true })
        setCurrentStep(2)
        window.scrollTo(0, 0)
      } catch (err) {
        if (err.response?.status === 409) {
          setDuplicateId(err.response.data.existing_id)
        }
      } finally {
        setCreating(false)
      }
      return
    }

    // Save current step fields before advancing (steps 1–4 have form data to persist).
    // A failed save blocks navigation — the user must retry or fix connectivity.
    if (draftId && currentStep < 5) {
      setSaveStepError(null)
      try {
        await saveNow(draftId, pickStepFields(currentStep, formData))
      } catch {
        setSaveStepError('Could not save your progress. Check your connection and try again.')
        return
      }
    }

    setSaveStepError(null)
    setCurrentStep(s => s + 1)
    window.scrollTo(0, 0)
  }

  function handleBack() {
    setStepErrors({})
    setSaveStepError(null)
    setSubmitError(null)
    setCurrentStep(s => s - 1)
    window.scrollTo(0, 0)
  }

  async function handleSubmit() {
    if (!formData.declaration_accepted) {
      setStepErrors({ declaration_accepted: 'You must accept the declaration to submit.' })
      return
    }
    setStepErrors({})
    setSubmitError(null)
    try {
      const result = await submit(draftId)
      setSubmitted(result)
    } catch (err) {
      const msg = err.response?.data?.errors?.[0]?.msg
        || err.response?.data?.error
        || 'Submission failed. Please check your details and try again.'
      const missing = err.response?.data?.missing
      setSubmitError({ message: msg, missing })
    }
  }

  // ── Render guards ────────────────────────────────────────────────────────────

  if (submitted) return <SubmissionConfirmation application={submitted} />

  if (loadError === 'not_found') {
    return <WizardError message="Application not found." />
  }
  if (loadError) {
    return <WizardError message="Could not load this application. Please try again." />
  }

  if (loading) {
    return (
      <div className="wizard-layout">
        <div className="wizard-loading"><span className="spinner dark" /></div>
      </div>
    )
  }

  const step = STEPS[currentStep - 1]
  const isLastStep = currentStep === 6

  return (
    <div className="wizard-layout">
      <div className="wizard-header">
        <Link to="/dashboard" className="wizard-back-link">← Dashboard</Link>
        <h1 className="wizard-title">{id ? 'Resume Application' : 'New Application'}</h1>
        <SaveStatus status={saveStatus} />
      </div>

      <WizardProgress currentStep={currentStep} />

      <div className="wizard-card">
        <h2 className="wizard-step-title">{step.title}</h2>

        {currentStep === 1 && (
          <Step1 data={formData} onChange={handleChange} errors={stepErrors} />
        )}
        {currentStep === 2 && (
          <Step2 data={formData} onChange={handleChange} errors={stepErrors} />
        )}
        {currentStep === 3 && (
          <Step3 data={formData} onChange={handleChange} errors={stepErrors} />
        )}
        {currentStep === 4 && (
          <Step4 data={formData} onChange={handleChange} />
        )}
        {currentStep === 5 && (
          <Step5Documents draftId={draftId} />
        )}
        {currentStep === 6 && (
          <Step6Review
            data={formData}
            draft={draft}
            errors={stepErrors}
            submitError={submitError}
            onDeclarationChange={v => setFormData(prev => ({ ...prev, declaration_accepted: v }))}
            onGoToStep={setCurrentStep}
          />
        )}

        {duplicateId && (
          <div className="callout callout--warning">
            An active application for this child already exists.{' '}
            <Link to={`/applications/${duplicateId}/edit`}>Resume that application →</Link>
          </div>
        )}

        {saveStepError && (
          <div className="callout callout--error" role="alert" aria-live="assertive" aria-label="Save failed">
            <strong>Save failed:</strong> {saveStepError}
          </div>
        )}

        <div className="wizard-nav">
          {currentStep > 1 && (
            <button className="btn btn-secondary" onClick={handleBack}>
              ← Previous
            </button>
          )}
          {!isLastStep ? (
            <button className="btn btn-primary" onClick={handleContinue}
              disabled={creating} aria-disabled={creating}>
              {creating ? 'Creating…' : 'Continue →'}
            </button>
          ) : (
            <button className="btn btn-primary" onClick={handleSubmit}>
              Submit Application
            </button>
          )}
        </div>
      </div>

    </div>
  )
}
