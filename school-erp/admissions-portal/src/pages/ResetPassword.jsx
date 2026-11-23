import { useState, useEffect } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import AuthLayout from '../components/AuthLayout'
import api from '../utils/api'

function EyeIcon({ open }) {
  return open
    ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
    : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
}

export default function ResetPassword() {
  const [params]   = useSearchParams()
  const token      = params.get('token')
  const navigate   = useNavigate()

  // 'checking' | 'ready' | 'invalid' | 'success'
  const [pageState, setPageState] = useState('checking')
  const [tokenError, setTokenError] = useState('')

  const [form, setForm]       = useState({ password: '', confirm: '' })
  const [showPw, setShowPw]   = useState(false)
  const [fieldErrors, setFieldErrors] = useState({})
  const [error,   setError]   = useState('')
  const [loading, setLoading] = useState(false)

  // Validate token before showing the form
  useEffect(() => {
    if (!token) {
      setTokenError('No reset token found. Please use the link from your email.')
      setPageState('invalid')
      return
    }
    api.get(`/auth/check-reset-token?token=${encodeURIComponent(token)}`)
      .then(res => {
        if (res.data.valid) setPageState('ready')
        else {
          setTokenError(res.data.error || 'This reset link is invalid or has expired.')
          setPageState('invalid')
        }
      })
      .catch(() => {
        setTokenError('Could not validate the reset link. Please request a new one.')
        setPageState('invalid')
      })
  // Run only once on mount
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const set = key => e => {
    setForm(f => ({ ...f, [key]: e.target.value }))
    if (fieldErrors[key]) setFieldErrors(fe => ({ ...fe, [key]: '' }))
  }

  const validate = () => {
    const errs = {}
    if (!form.password)              errs.password = 'Password is required.'
    else if (form.password.length < 8) errs.password = 'Password must be at least 8 characters.'
    if (form.confirm !== form.password) errs.confirm = 'Passwords do not match.'
    return errs
  }

  const handleSubmit = async e => {
    e.preventDefault()
    setError('')
    const errs = validate()
    if (Object.keys(errs).length) { setFieldErrors(errs); return }

    setLoading(true)
    try {
      await api.post('/auth/reset-password', {
        token,
        new_password: form.password,
      })
      setPageState('success')
    } catch (err) {
      const msg = err.response?.data?.error || ''
      if (msg.toLowerCase().includes('expired') || msg.toLowerCase().includes('invalid')) {
        setPageState('invalid')
        setTokenError(msg)
      } else {
        setError(msg || 'Password reset failed. Please try again.')
      }
    } finally {
      setLoading(false)
    }
  }

  if (pageState === 'checking') {
    return (
      <div className="state-page">
        <div className="state-card">
          <div className="state-icon info">
            <span className="spinner dark" style={{ width: 32, height: 32, borderWidth: 3 }} />
          </div>
          <h2>Validating link…</h2>
          <p>Please wait a moment.</p>
        </div>
      </div>
    )
  }

  if (pageState === 'invalid') {
    return (
      <div className="state-page">
        <div className="state-card">
          <div className="state-icon error">✕</div>
          <h2>Link invalid or expired</h2>
          <p>{tokenError}</p>
          <Link to="/forgot-password" className="btn btn-primary">Request a new link</Link>
          <div className="form-footer mt-4">
            <Link to="/login">Back to login</Link>
          </div>
        </div>
      </div>
    )
  }

  if (pageState === 'success') {
    return (
      <div className="state-page">
        <div className="state-card">
          <div className="state-icon success">✓</div>
          <h2>Password updated</h2>
          <p>Your password has been reset successfully. You can now sign in with your new password.</p>
          <button className="btn btn-primary" onClick={() => navigate('/login', { replace: true })}>
            Sign in
          </button>
        </div>
      </div>
    )
  }

  return (
    <AuthLayout>
      <h1>Set new password</h1>
      <p className="auth-subtitle">Choose a strong password for your account.</p>

      {error && <div className="alert alert-error" role="alert">{error}</div>}

      <form onSubmit={handleSubmit} noValidate>
        <div className="form-group">
          <label className="form-label" htmlFor="password">New password</label>
          <div className="input-wrap">
            <input
              id="password"
              type={showPw ? 'text' : 'password'}
              className={`form-input has-toggle${fieldErrors.password ? ' error' : ''}`}
              placeholder="At least 8 characters"
              value={form.password}
              onChange={set('password')}
              autoFocus
              autoComplete="new-password"
            />
            <button type="button" className="pw-toggle" onClick={() => setShowPw(v => !v)} aria-label={showPw ? 'Hide password' : 'Show password'}>
              <EyeIcon open={showPw} />
            </button>
          </div>
          {fieldErrors.password && <p className="field-error">{fieldErrors.password}</p>}
        </div>

        <div className="form-group">
          <label className="form-label" htmlFor="confirm">Confirm new password</label>
          <input
            id="confirm"
            type={showPw ? 'text' : 'password'}
            className={`form-input${fieldErrors.confirm ? ' error' : ''}`}
            placeholder="Re-enter your new password"
            value={form.confirm}
            onChange={set('confirm')}
            autoComplete="new-password"
          />
          {fieldErrors.confirm && <p className="field-error">{fieldErrors.confirm}</p>}
        </div>

        <button type="submit" className="btn btn-primary" disabled={loading}>
          {loading ? <><span className="spinner" /> Updating password…</> : 'Update password'}
        </button>
      </form>

      <div className="form-footer">
        <Link to="/login">Back to login</Link>
      </div>
    </AuthLayout>
  )
}
