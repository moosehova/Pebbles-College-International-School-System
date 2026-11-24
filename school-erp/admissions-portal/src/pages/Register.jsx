import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import AuthLayout from '../components/AuthLayout'
import api from '../utils/api'
import { classifyRegistrationError, isApiJson, ERROR_KIND } from '../utils/apiErrors'

function EyeIcon({ open }) {
  return open
    ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
    : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
}

function passwordStrength(pw) {
  if (!pw) return 0
  let score = 0
  if (pw.length >= 8)  score++
  if (pw.length >= 12) score++
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++
  if (/[0-9]/.test(pw)) score++
  if (/[^A-Za-z0-9]/.test(pw)) score++
  if (score <= 2) return 1
  if (score <= 3) return 2
  return 3
}

const STRENGTH_LABEL = { 0: '', 1: 'Weak', 2: 'Fair', 3: 'Strong' }
const STRENGTH_CLASS = { 1: 'filled-weak', 2: 'filled-fair', 3: 'filled-strong' }

export default function Register() {
  const [form, setForm] = useState({
    first_name: '', last_name: '', email: '', phone: '', password: '', confirm: '',
  })
  const [showPw, setShowPw]       = useState(false)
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

  const strength = passwordStrength(form.password)

  const validate = () => {
    const errs = {}
    if (!form.first_name.trim()) errs.first_name = 'First name is required.'
    if (!form.last_name.trim())  errs.last_name  = 'Last name is required.'
    if (!form.email.trim())      errs.email      = 'Email address is required.'
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) errs.email = 'Enter a valid email address.'
    if (!form.password)          errs.password   = 'Password is required.'
    else if (form.password.length < 8) errs.password = 'Password must be at least 8 characters.'
    else if (form.password.length > 72) errs.password = 'Password must be 72 characters or fewer.'
    if (form.password && form.confirm !== form.password) errs.confirm = 'Passwords do not match.'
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
        password:   form.password,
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
                Click the link in the email to activate your account.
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
      <p className="auth-subtitle">Register to start your child&apos;s admissions application</p>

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

        <div className="form-group">
          <label className="form-label" htmlFor="password">Password</label>
          <div className="input-wrap">
            <input
              id="password"
              type={showPw ? 'text' : 'password'}
              className={`form-input has-toggle${fieldErrors.password ? ' error' : ''}`}
              placeholder="At least 8 characters"
              value={form.password}
              onChange={set('password')}
              autoComplete="new-password"
            />
            <button type="button" className="pw-toggle" onClick={() => setShowPw(v => !v)} aria-label={showPw ? 'Hide password' : 'Show password'}>
              <EyeIcon open={showPw} />
            </button>
          </div>
          {form.password && (
            <>
              <div className="pw-strength">
                {[1,2,3].map(i => (
                  <div key={i} className={`pw-strength-bar${strength >= i ? ` ${STRENGTH_CLASS[strength]}` : ''}`} />
                ))}
              </div>
              <div className="pw-strength-label">{STRENGTH_LABEL[strength]}</div>
            </>
          )}
          {fieldErrors.password && <p className="field-error">{fieldErrors.password}</p>}
        </div>

        <div className="form-group">
          <label className="form-label" htmlFor="confirm">Confirm password</label>
          <input
            id="confirm"
            type={showPw ? 'text' : 'password'}
            className={`form-input${fieldErrors.confirm ? ' error' : ''}`}
            placeholder="Re-enter your password"
            value={form.confirm}
            onChange={set('confirm')}
            autoComplete="new-password"
          />
          {fieldErrors.confirm && <p className="field-error">{fieldErrors.confirm}</p>}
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
