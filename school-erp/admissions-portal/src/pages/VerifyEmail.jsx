import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import api from '../utils/api'
import { passwordStrength, STRENGTH_LABEL, STRENGTH_CLASS, validatePasswordPair } from '../utils/password'

// Registration no longer takes a password: the parent chooses it HERE, after
// proving control of the mailbox by opening the emailed single-use link. The
// token is consumed only when the password is submitted.
export default function VerifyEmail() {
  const [params]  = useSearchParams()
  const token     = params.get('token')
  const navigate  = useNavigate()
  const { login } = useAuth()
  const hasRun = useRef(false)

  // 'checking' | 'form' | 'success' | 'error'
  const [status, setStatus]   = useState('checking')
  const [error, setError]     = useState('')
  const [loginFailed, setLoginFailed] = useState(false)

  const [password, setPassword] = useState('')
  const [confirm, setConfirm]   = useState('')
  const [showPw, setShowPw]     = useState(false)
  const [fieldErrors, setFieldErrors] = useState({})
  const [formError, setFormError]     = useState('')
  const [submitting, setSubmitting]   = useState(false)

  useEffect(() => {
    if (hasRun.current) return
    hasRun.current = true
    if (!token) {
      setError('No verification token found in this link. Please check your email and try the link again.')
      setStatus('error')
      return
    }
    // Non-consuming check so expired/used links are reported before asking for a password.
    api.get('/auth/check-verification-token', { params: { token } })
      .then(() => setStatus('form'))
      .catch(err => {
        const msg = err.response?.data?.error
        if (err.response?.status === 400) {
          setError(msg || 'Verification link is invalid or has expired.')
        } else if (!err.response) {
          setError('We could not reach the admissions server. Please check your connection and reload this page.')
        } else {
          setError('We could not check this link right now. Please try again shortly.')
        }
        setStatus('error')
      })
  }, [token])

  const strength = passwordStrength(password)

  const handleSubmit = async e => {
    e.preventDefault()
    setFormError('')
    const errs = validatePasswordPair(password, confirm)
    setFieldErrors(errs)
    if (Object.keys(errs).length) return

    setSubmitting(true)
    try {
      const res = await api.post('/auth/complete-registration', { token, password })
      try {
        login(res.data.user, res.data.token)
        setStatus('success')
        setTimeout(() => navigate('/dashboard', { replace: true }), 1500)
      } catch {
        setStatus('success')
        setLoginFailed(true)
      }
    } catch (err) {
      const data = err.response?.data
      if (err.response?.status === 400 && data?.fields) {
        setFieldErrors(data.fields)
        setFormError('Please correct the highlighted fields.')
      } else if (err.response?.status === 400 && data?.error) {
        // link became invalid/used/expired while the form was open
        setError(data.error)
        setStatus('error')
      } else if (!err.response) {
        setFormError('We could not reach the admissions server. Please check your connection and try again.')
      } else {
        setFormError('We could not complete your registration right now. Please try again shortly.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  if (status === 'checking') {
    return (
      <div className="state-page">
        <div className="state-card">
          <div className="state-icon info">
            <span className="spinner dark" style={{ width: 32, height: 32, borderWidth: 3 }} />
          </div>
          <h2>Checking your link…</h2>
          <p>Please wait a moment.</p>
        </div>
      </div>
    )
  }

  if (status === 'form') {
    return (
      <div className="state-page">
        <div className="state-card" style={{ textAlign: 'left' }}>
          <h2>Choose your password</h2>
          <p>Your email address is confirmed. Choose a password to finish creating your admissions account.</p>

          {formError && <div className="alert alert-error" role="alert">{formError}</div>}

          <form onSubmit={handleSubmit} noValidate>
            <div className="form-group">
              <label className="form-label" htmlFor="password">Password</label>
              <input
                id="password"
                type={showPw ? 'text' : 'password'}
                className={`form-input${fieldErrors.password ? ' error' : ''}`}
                placeholder="At least 8 characters"
                value={password}
                onChange={e => { setPassword(e.target.value); setFieldErrors(f => ({ ...f, password: '' })) }}
                autoComplete="new-password"
                autoFocus
              />
              {password && (
                <>
                  <div className="pw-strength">
                    {[1, 2, 3].map(i => (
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
                value={confirm}
                onChange={e => { setConfirm(e.target.value); setFieldErrors(f => ({ ...f, confirm: '' })) }}
                autoComplete="new-password"
              />
              {fieldErrors.confirm && <p className="field-error">{fieldErrors.confirm}</p>}
            </div>

            <label style={{ display: 'block', fontSize: '0.8375rem', marginBottom: '1rem' }}>
              <input type="checkbox" checked={showPw} onChange={() => setShowPw(v => !v)} /> Show passwords
            </label>

            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? <><span className="spinner" /> Saving…</> : 'Set password and continue'}
            </button>
          </form>
        </div>
      </div>
    )
  }

  if (status === 'success') {
    return (
      <div className="state-page">
        <div className="state-card">
          <div className="state-icon success">✓</div>
          <h2>Email verified</h2>
          {loginFailed ? (
            <>
              <p>Your account is now active. Please sign in to continue.</p>
              <Link to="/login" className="btn btn-primary">Sign in to your account</Link>
            </>
          ) : (
            <p>Your account is now active. Redirecting you to your dashboard…</p>
          )}
        </div>
      </div>
    )
  }

  // error state
  const lower     = error.toLowerCase()
  const isExpired = lower.includes('expired')
  const isUsed    = lower.includes('already been used')
  const isInvalid = lower.includes('invalid') || lower.includes('too many')

  return (
    <div className="state-page">
      <div className="state-card">
        <div className="state-icon error">✕</div>
        <h2>Verification failed</h2>
        <p>{error}</p>

        {(isExpired || isUsed || isInvalid) ? (
          <Link to="/resend-verification" className="btn btn-primary">
            Request a new verification link
          </Link>
        ) : (
          <Link to="/login" className="btn btn-primary">
            Go to login
          </Link>
        )}

        <div className="form-footer mt-4">
          Need help? <a href="mailto:admissions@pebblescollege.edu.zm">Contact admissions</a>
        </div>
      </div>
    </div>
  )
}
