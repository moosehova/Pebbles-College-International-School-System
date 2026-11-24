import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import AuthLayout from '../components/AuthLayout'
import api from '../utils/api'
import { classifyRegistrationError, isApiJson, ERROR_KIND } from '../utils/apiErrors'

export default function Register() {
  const [form, setForm] = useState({
    first_name: '', last_name: '', email: '', phone: '',
  })
  const [fieldErrors, setFieldErrors] = useState({})
  const [error, setError]         = useState('')
  const [loading, setLoading]     = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [emailDelayed, setEmailDelayed] = useState(false)

  const navigate = useNavigate()

  const set = key => e => {
    setForm(f => ({ ...f, [key]: e.target.value }))
    if (fieldErrors[key]) setFieldErrors(fe => ({ ...fe, [key]: '' }))
  }

  const validate = () => {
    const errs = {}
    if (!form.first_name.trim()) errs.first_name = 'First name is required.'
    if (!form.last_name.trim())  errs.last_name  = 'Last name is required.'
    if (!form.email.trim())      errs.email      = 'Email address is required.'
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) errs.email = 'Enter a valid email address.'
    return errs
  }

  const handleSubmit = async e => {
    e.preventDefault()
    setError('')
    const errs = validate()
    if (Object.keys(errs).length) { setFieldErrors(errs); return }

    setFieldErrors({})
    setLoading(true)
    try {
      const res = await api.post('/auth/register-parent', {
        first_name: form.first_name.trim(),
        last_name:  form.last_name.trim(),
        email:      form.email.trim().toLowerCase(),
        phone:      form.phone.trim() || undefined,
      })
      if (!isApiJson(res?.data)) {
        // e.g. the host returned index.html for /api — not a real registration.
        setError(classifyRegistrationError({ response: { status: 404, data: '' } }).message)
        return
      }
      // Account exists, but the verification email could not be sent right now.
      setEmailDelayed(res.data.emailSent === false)
      setSubmitted(true)
    } catch (err) {
      const { kind, message, fieldErrors: serverFieldErrors } = classifyRegistrationError(err)
      if (kind === ERROR_KIND.VALIDATION && Object.keys(serverFieldErrors).length) {
        setFieldErrors(fe => ({ ...fe, ...serverFieldErrors }))
      }
      setError(message)
    } finally {
      setLoading(false)
    }
  }

  if (submitted) {
    return (
      <div className="state-page">
        <div className="state-card">
          <div className="state-icon success">✉️</div>
          <h2>Check your email</h2>
          {emailDelayed ? (
            <>
              <p>
                Your account for <strong>{form.email}</strong> has been created, but we
                couldn&apos;t send the verification email just now.
              </p>
              <p style={{ fontSize: '0.8375rem', marginBottom: '1.5rem' }}>
                You don&apos;t need to register again. Wait a few minutes, then use
                &ldquo;Resend verification email&rdquo; below.
              </p>
            </>
          ) : (
            <>
              <p>
                We&apos;ve sent a verification link to <strong>{form.email}</strong>.
                Open the link in that email to confirm your address and choose your password.
              </p>
              <p style={{ fontSize: '0.8375rem', marginBottom: '1.5rem' }}>
                The link expires in 24 hours. Check your spam folder if you don&apos;t see it.
              </p>
            </>
          )}
          <button className="btn btn-primary" onClick={() => navigate('/resend-verification', { state: { email: form.email } })}>
            Resend verification email
          </button>
          <div className="form-footer mt-4">
            Already verified? <Link to="/login">Sign in</Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <AuthLayout>
      <h1>Create account</h1>
      <p className="auth-subtitle">Register to start your child&apos;s admissions application. You&apos;ll choose your password after confirming your email address.</p>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
          {error.includes('already exists') && (
            <> <Link to="/login">Sign in instead</Link> or <Link to="/forgot-password">reset your password</Link>.</>
          )}
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate>
        <div className="form-row-2">
          <div className="form-group">
            <label className="form-label" htmlFor="first_name">First name</label>
            <input
              id="first_name"
              type="text"
              className={`form-input${fieldErrors.first_name ? ' error' : ''}`}
              value={form.first_name}
              onChange={set('first_name')}
              autoComplete="given-name"
              autoFocus
            />
            {fieldErrors.first_name && <p className="field-error">{fieldErrors.first_name}</p>}
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="last_name">Last name</label>
            <input
              id="last_name"
              type="text"
              className={`form-input${fieldErrors.last_name ? ' error' : ''}`}
              value={form.last_name}
              onChange={set('last_name')}
              autoComplete="family-name"
            />
            {fieldErrors.last_name && <p className="field-error">{fieldErrors.last_name}</p>}
          </div>
        </div>

        <div className="form-group">
          <label className="form-label" htmlFor="email">Email address</label>
          <input
            id="email"
            type="email"
            className={`form-input${fieldErrors.email ? ' error' : ''}`}
            placeholder="you@example.com"
            value={form.email}
            onChange={set('email')}
            autoComplete="email"
          />
          {fieldErrors.email && <p className="field-error">{fieldErrors.email}</p>}
        </div>

        <div className="form-group">
          <label className="form-label" htmlFor="phone">
            Phone <span className="optional">(optional)</span>
          </label>
          <input
            id="phone"
            type="tel"
            className={`form-input${fieldErrors.phone ? ' error' : ''}`}
            placeholder="+260 97 000 0000"
            value={form.phone}
            onChange={set('phone')}
            autoComplete="tel"
            maxLength={20}
          />
          {fieldErrors.phone && <p className="field-error">{fieldErrors.phone}</p>}
        </div>

        <button type="submit" className="btn btn-primary" disabled={loading} style={{ marginTop: '0.25rem' }}>
          {loading ? <><span className="spinner" /> Creating account…</> : 'Create account'}
        </button>
      </form>

      <div className="form-footer">
        Already have an account? <Link to="/login">Sign in</Link>
      </div>
    </AuthLayout>
  )
}
