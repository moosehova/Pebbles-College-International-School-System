import { useState } from 'react'
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import AuthLayout from '../components/AuthLayout'
import { useAuth } from '../context/AuthContext'
import api from '../utils/api'

const STAFF_PORTAL_URL = 'https://crm.pebbleseducation.com.au/login'

function EyeIcon({ open }) {
  return open
    ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
    : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
}

export default function Login() {
  const [form, setForm]       = useState({ email: '', password: '' })
  const [showPw, setShowPw]   = useState(false)
  const [error, setError]     = useState('')
  const [wrongPortal, setWrongPortal] = useState(false)
  const [loading, setLoading] = useState(false)

  const { login } = useAuth()
  const navigate  = useNavigate()
  const location  = useLocation()
  const [params]  = useSearchParams()

  const from = location.state?.from?.pathname || '/dashboard'

  const set = key => e => setForm(f => ({ ...f, [key]: e.target.value }))

  const handleSubmit = async e => {
    e.preventDefault()
    setError('')
    setWrongPortal(false)

    if (!form.email.trim()) return setError('Email is required.')
    if (!form.password)     return setError('Password is required.')

    setLoading(true)
    try {
      const res = await api.post('/auth/login', {
        email:    form.email.trim(),
        password: form.password,
        portal:   'parent',
      })

      const { user, token } = res.data

      // Role gate: admissions portal is for parents only
      if (user.role !== 'parent') {
        setWrongPortal(true)
        setError('This account is active, but it is a school staff account. The admissions portal is reserved for parents and guardians.')
        return
      }

      login(user, token)
      navigate(from, { replace: true })
    } catch (err) {
      const msg = err.response?.data?.error || ''
      if (err.response?.status === 401 && msg === 'Account inactive') {
        setError('Your account is not yet verified. Please check your email or request a new verification link.')
      } else {
        setError(msg || 'Login failed. Please check your credentials and try again.')
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthLayout>
      <div className="auth-form-heading">
        <span className="auth-form-eyebrow">PARENT &amp; GUARDIAN ACCESS</span>
        <h1>Welcome back</h1>
        <p className="auth-subtitle">Sign in to continue your child&apos;s admissions journey.</p>
      </div>

      {params.get('session') === 'expired' && (
        <div className="alert alert-warning">Your session has expired. Please sign in again.</div>
      )}

      {error && (
        <div className={`alert alert-error ${wrongPortal ? 'alert-role-mismatch' : ''}`} role="alert">
          <span>{error}</span>
          {wrongPortal && (
            <a className="alert-staff-link" href={STAFF_PORTAL_URL}>
              Open staff portal <span aria-hidden="true">↗</span>
            </a>
          )}
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate>
        <div className="form-group">
          <label className="form-label" htmlFor="email">Email address</label>
          <input
            id="email"
            type="email"
            className="form-input"
            placeholder="you@example.com"
            value={form.email}
            onChange={set('email')}
            autoComplete="email"
            autoCapitalize="none"
            spellCheck="false"
          />
        </div>

        <div className="form-group">
          <div className="auth-password-heading">
            <label className="form-label" htmlFor="password">Password</label>
            <Link to="/forgot-password">Forgot password?</Link>
          </div>
          <div className="input-wrap">
            <input
              id="password"
              type={showPw ? 'text' : 'password'}
              className="form-input has-toggle"
              placeholder="Enter your password"
              value={form.password}
              onChange={set('password')}
              autoComplete="current-password"
            />
            <button type="button" className="pw-toggle" onClick={() => setShowPw(v => !v)} aria-label={showPw ? 'Hide password' : 'Show password'}>
              <EyeIcon open={showPw} />
            </button>
          </div>
        </div>

        <button type="submit" className="btn btn-primary auth-submit" disabled={loading}>
          {loading ? <><span className="spinner" /> Signing in…</> : 'Sign in'}
          {!loading && <span className="auth-submit-arrow" aria-hidden="true">→</span>}
        </button>
      </form>

      <div className="auth-new-account">
        <div>
          <strong>New to Pebbles?</strong>
          <span>Create a parent account to begin an application.</span>
        </div>
        <Link to="/register" className="auth-create-link">
          Create account <span aria-hidden="true">↗</span>
        </Link>
      </div>

      <p className="auth-form-footnote">
        You can return at any time to check your application&apos;s progress and see what happens next.
      </p>
    </AuthLayout>
  )
}
