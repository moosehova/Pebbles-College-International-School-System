import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import api from '../utils/api'

const CURRENT_YEAR = new Date().getFullYear()
const YEAR_OPTIONS = [0, 1, 2, 3, 4].map(n => String(CURRENT_YEAR + n))
const EMPTY_FORM = {
  first_name: '', last_name: '', date_of_birth: '', gender: '', nationality: '',
  parent_name: '', relationship_to_child: 'Parent', parent_phone: '',
  parent_email: '', grade_applied: '', academic_year_target: '',
}

function Field({ label, required, children, hint }) {
  return <div className="form-group">
    <label className="form-label">{label}{required && <span className="req-mark"> *</span>}</label>
    {hint && <span className="form-hint">{hint}</span>}
    {children}
  </div>
}

function SubmissionConfirmation({ application }) {
  return <div className="confirm-screen">
    <div className="confirm-icon" aria-hidden="true">✓</div>
    <h1>Enquiry Received!</h1>
    <p>Your enquiry reference number is:</p>
    <div className="confirm-ref">{application.application_reference}</div>
    <p className="confirm-sub">Thank you. Our admissions team will review your enquiry and contact you about assessment arrangements. There is no payment due at this enquiry stage.</p>
    <div className="confirm-actions">
      <Link to="/dashboard" className="btn btn-primary">Back to dashboard</Link>
      <Link to="/applications" className="btn btn-secondary">View enquiries</Link>
    </div>
  </div>
}

export default function ApplicationWizard() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const [form, setForm] = useState(EMPTY_FORM)
  const [loading, setLoading] = useState(false)
  const [initialLoading, setInitialLoading] = useState(!!id)
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [submitted, setSubmitted] = useState(null)
  const [schoolClasses, setSchoolClasses] = useState([])
  const [classesLoading, setClassesLoading] = useState(true)
  const [classesError, setClassesError] = useState('')

  useEffect(() => {
    let active = true
    setSchoolClasses([])
    setClassesError('')

    if (!form.academic_year_target) {
      setClassesLoading(false)
      return () => { active = false }
    }

    setClassesLoading(true)
    api.get('/admissions/my/classes', {
      params: { academic_year: form.academic_year_target },
    }).then(({ data }) => {
      if (!active) return
      const available = (Array.isArray(data) ? data : []).filter(item => item && item.id && item.name)
      setSchoolClasses(available)
      if (!available.length) {
        setClassesError(`No classes are currently available for ${form.academic_year_target}. Please contact admissions.`)
      }
    }).catch(() => {
      if (active) setClassesError('We could not load classes for this academic year. Please refresh and try again.')
    }).finally(() => {
      if (active) setClassesLoading(false)
    })

    return () => { active = false }
  }, [form.academic_year_target])

  useEffect(() => {
    if (!id) {
      setForm(prev => ({
        ...prev,
        parent_name: [user?.first_name, user?.last_name].filter(Boolean).join(' ') || prev.parent_name,
        parent_email: user?.email || prev.parent_email,
      }))
      return
    }
    api.get(`/admissions/my/${id}`).then(({ data }) => {
      if (data.stage !== 'draft') {
        navigate(`/applications/${data.id}`, { replace: true })
        return
      }
      setForm(prev => ({
        ...prev, ...Object.fromEntries(Object.keys(EMPTY_FORM).map(k => [k, data[k] ?? prev[k]])),
        date_of_birth: data.date_of_birth ? data.date_of_birth.split('T')[0] : '',
      }))
    }).catch(() => setError('We could not load this enquiry draft. Please return to your enquiries and try again.'))
      .finally(() => setInitialLoading(false))
  }, [id, user, navigate])

  function change(field, value) {
    setForm(prev => ({
      ...prev,
      [field]: value,
      ...(field === 'academic_year_target' ? { grade_applied: '' } : {}),
    }))
    setFieldErrors(prev => ({
      ...prev,
      [field]: '',
      ...(field === 'academic_year_target' ? { grade_applied: '' } : {}),
    }))
    setError('')
  }

  async function handleSubmit(e) {
    e.preventDefault()
    const required = ['first_name','last_name','date_of_birth','gender','parent_name','parent_phone','parent_email','grade_applied','academic_year_target']
    const errors = {}
    required.forEach(k => { if (!String(form[k] || '').trim()) errors[k] = 'This field is required.' })
    if (form.parent_email && !/^\S+@\S+\.\S+$/.test(form.parent_email)) errors.parent_email = 'Enter a valid email address.'
    if (Object.keys(errors).length) {
      setFieldErrors(errors)
      setError('Please complete the required fields before sending your enquiry.')
      return
    }

    if (!schoolClasses.some(item => item.name === form.grade_applied)) {
      setFieldErrors(prev => ({ ...prev, grade_applied: 'Please select a current class from the school list.' }))
      setError('Select a class from the school’s recorded classes before submitting.')
      return
    }

    setLoading(true)
    setError('')
    try {
      let draftId = id
      const fields = {
        first_name: form.first_name.trim(), last_name: form.last_name.trim(),
        date_of_birth: form.date_of_birth, gender: form.gender,
        nationality: form.nationality.trim() || null,
        parent_name: form.parent_name.trim(), relationship_to_child: form.relationship_to_child,
        parent_phone: form.parent_phone.trim(), parent_email: form.parent_email.trim(),
        grade_applied: form.grade_applied, academic_year_target: form.academic_year_target,
      }
      if (!draftId) {
        const created = await api.post('/admissions/my', fields)
        draftId = created.data.id
      } else {
        await api.patch(`/admissions/my/${draftId}`, fields)
      }
      const result = await api.post(`/admissions/my/${draftId}/submit`, { declaration_accepted: 'true' })
      setSubmitted(result.data)
    } catch (err) {
      const missing = err.response?.data?.missing || []
      const msg = err.response?.data?.error || 'We could not submit your enquiry. Please try again.'
      setError(missing.length ? `${msg} Missing: ${missing.join(', ')}.` : msg)
    } finally {
      setLoading(false)
    }
  }

  if (submitted) return <SubmissionConfirmation application={submitted} />
  if (initialLoading) return <div className="wizard-layout"><div className="wizard-loading"><span className="spinner dark" /></div></div>

  return <div className="wizard-layout">
    <div className="wizard-header">
      <Link to="/dashboard" className="wizard-back-link">← Dashboard</Link>
      <h1 className="wizard-title">{id ? 'Edit Enquiry' : 'New Enquiry'}</h1>
    </div>

    <div className="wizard-card">
      <h2 className="wizard-step-title">Enquiry Form</h2>
      <p className="step-desc">Tell us a little about your child and the place you are interested in. The admissions team will review your enquiry and contact you about the assessment process.</p>
      <form onSubmit={handleSubmit}>
        <h3 className="doc-upload-title">Child information</h3>
        <div className="form-row">
          <Field label="First name" required><input className="form-control" value={form.first_name} onChange={e => change('first_name',e.target.value)} />{fieldErrors.first_name && <span className="form-error">{fieldErrors.first_name}</span>}</Field>
          <Field label="Last name" required><input className="form-control" value={form.last_name} onChange={e => change('last_name',e.target.value)} />{fieldErrors.last_name && <span className="form-error">{fieldErrors.last_name}</span>}</Field>
        </div>
        <div className="form-row">
          <Field label="Date of birth" required><input type="date" className="form-control" max={new Date().toISOString().split('T')[0]} value={form.date_of_birth} onChange={e => change('date_of_birth',e.target.value)} />{fieldErrors.date_of_birth && <span className="form-error">{fieldErrors.date_of_birth}</span>}</Field>
          <Field label="Gender" required><select className="form-control" value={form.gender} onChange={e => change('gender',e.target.value)}><option value="">Select…</option><option>Male</option><option>Female</option><option>Other</option><option>Prefer not to say</option></select>{fieldErrors.gender && <span className="form-error">{fieldErrors.gender}</span>}</Field>
        </div>
        <Field label="Nationality"><input className="form-control" value={form.nationality} placeholder="e.g. Zambian" onChange={e => change('nationality',e.target.value)} /></Field>

        <h3 className="doc-upload-title">Enquiry details</h3>
        <div className="form-row">
          <Field label="Intended academic year" required><select className="form-control" value={form.academic_year_target} onChange={e => change('academic_year_target',e.target.value)}><option value="">Select…</option>{YEAR_OPTIONS.map(y => <option key={y}>{y}</option>)}</select>{fieldErrors.academic_year_target && <span className="form-error">{fieldErrors.academic_year_target}</span>}</Field>
          <Field label="Class interested in" required hint="Classes are filtered by the intended academic year."><select className="form-control premium-select" value={form.grade_applied} onChange={e => change('grade_applied',e.target.value)} disabled={!form.academic_year_target || classesLoading || schoolClasses.length === 0}><option value="">{!form.academic_year_target ? 'Select an academic year first' : classesLoading ? 'Loading classes…' : 'Select a class'}</option>{[...schoolClasses].sort((a, b) => {
              const getSectionRank = value => {
                const section = String(value || '').trim().toLowerCase().replace(/\\s+/g, ' ')
                if (section.includes('early learning') || section.includes('pre - prep') || section.includes('pre-prep')) return 0
                if (section.includes('lower section')) return 1
                if (section.includes('lower primary')) return 2
                if (section.includes('upper primary')) return 3
                return 4
              }
              const rankA = getSectionRank(a.grade_name)
              const rankB = getSectionRank(b.grade_name)
              if (rankA !== rankB) return rankA - rankB

              const wordNumbers = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }
              const getGradeNumber = value => {
                const text = String(value || '').toLowerCase()
                const digit = text.match(/\\((\\d+)\\)/) || text.match(/\\b(\\d+)\\b/)
                if (digit) return Number(digit[1])
                const word = text.match(/\\b(one|two|three|four|five|six|seven|eight|nine|ten)\\b/)
                return word ? wordNumbers[word[1]] : Number.MAX_SAFE_INTEGER
              }
              const numberDifference = getGradeNumber(a.name) - getGradeNumber(b.name)
              if (numberDifference !== 0) return numberDifference
              return String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true, sensitivity: 'base' })
            }).map(item => <option key={item.id} value={item.name}>{item.grade_name ? item.grade_name + ' · ' : ''}{item.name}</option>)}</select>{classesError && <span className="form-hint form-hint--warning">{classesError}</span>}{fieldErrors.grade_applied && <span className="form-error">{fieldErrors.grade_applied}</span>}</Field>
        </div>

        <h3 className="doc-upload-title">Parent / guardian contact</h3>
        <div className="form-row">
          <Field label="Full name" required><input className="form-control" value={form.parent_name} onChange={e => change('parent_name',e.target.value)} />{fieldErrors.parent_name && <span className="form-error">{fieldErrors.parent_name}</span>}</Field>
          <Field label="Relationship to child"><select className="form-control" value={form.relationship_to_child} onChange={e => change('relationship_to_child',e.target.value)}><option>Parent</option><option>Guardian</option><option>Other</option></select></Field>
        </div>
        <div className="form-row">
          <Field label="Phone number" required hint="Include country code, e.g. +260"><input type="tel" className="form-control" value={form.parent_phone} onChange={e => change('parent_phone',e.target.value)} />{fieldErrors.parent_phone && <span className="form-error">{fieldErrors.parent_phone}</span>}</Field>
          <Field label="Email address" required><input type="email" className="form-control" value={form.parent_email} onChange={e => change('parent_email',e.target.value)} />{fieldErrors.parent_email && <span className="form-error">{fieldErrors.parent_email}</span>}</Field>
        </div>

        <div className="callout callout--info">
          <strong>What happens next?</strong>
          <ol>
            <li>Submit this free enquiry.</li>
            <li>Our admissions team reviews it and contacts you.</li>
            <li>If invited, pay the non-refundable K300 assessment fee and book an assessment date.</li>
            <li>If the assessment is successful, you will be invited to complete registration and pay K1,000.</li>
          </ol>
          <p>No payment is required to submit this enquiry.</p>
        </div>
        {error && <div className="callout callout--error" role="alert">{error}</div>}
        <div className="wizard-nav">
          <button type="submit" className="btn btn-primary" disabled={loading}>
            {loading ? 'Submitting enquiry…' : 'Submit Enquiry'}
          </button>
        </div>
      </form>
    </div>
  </div>
}
