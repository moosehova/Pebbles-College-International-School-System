import { useState } from 'react'
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import AuthLayout from '../components/AuthLayout'
import { useAuth } from '../context/AuthContext'
import api from '../utils/api'

function EyeIcon({ open }) {
  return open
    ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
    : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
}

export default function Login() {
  const [form, setForm]       = useState({ email: '', password: '' })
  const [showPw, setShowPw]   = useState(false)
  const [error, setError]     = useState('')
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

    if (!form.email.trim()) return setError('Email is required.')
    if (!form.password)     return setError('Password is required.')

    setLoading(true)
    try {
      const res = await api.post('/auth/login', {
        email:    form.email.trim(),
        password: form.password,
      })

      const { user, token } = res.data

      // Role gate: admissions portal is for parents only
      if (user.role !== 'parent') {
        setError('This portal is for parents only. Please use the main staff portal.')
        return
      }

      login(user, token)
      navigate(from, { replace: true })
    } catch (err) {
      const msg = err.response?.data?.error || ''
      if (err.response?.status === 401 && msg === 'Account inactive') {
        // Could be unverified — guide them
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
      <h1>Welcome back</h1>
      <p className="auth-subtitle">Sign in to your admissions account</p>

      {params.get('session') === 'expired' && (
        <div className="alert alert-warning">Your session has expired. Please sign in again.</div>
      )}

      {error && <div className="alert alert-error" role="alert">{error}</div>}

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
            autoFocus
          />
        </div>

        <div className="form-group">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <label className="form-label" htmlFor="password">Password</label>
            <Link to="/forgot-password" style={{ fontSize: '0.8125rem' }}>Forgot password?</Link>
          </div>
          <div className="input-wrap">
            <input
              id="password"
              type={showPw ? 'text' : 'password'}
              className="form-input has-toggle"
              placeholder="••••••••"
              value={form.password}
              onChange={set('password')}
              autoComplete="current-password"
            />
            <button type="button" className="pw-toggle" onClick={() => setShowPw(v => !v)} aria-label={showPw ? 'Hide password' : 'Show password'}>
              <EyeIcon open={showPw} />
            </button>
          </div>
        </div>

        <button type="submit" className="btn btn-primary" disabled={loading} style={{ marginTop: '0.25rem' }}>
          {loading ? <><span className="spinner" /> Signing in…</> : 'Sign in'}
        </button>
      </form>

      <div className="form-footer">
        Don&apos;t have an account?{' '}
        <Link to="/register">Create one</Link>
      </div>
    </AuthLayout>
  )
}
