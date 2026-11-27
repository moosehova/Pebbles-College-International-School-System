import { useState } from 'react'
import { Link } from 'react-router-dom'
import AuthLayout from '../components/AuthLayout'
import api from '../utils/api'

export default function ForgotPassword() {
  const [email,   setEmail]   = useState('')
  const [loading, setLoading] = useState(false)
  const [sent,    setSent]    = useState(false)
  const [error,   setError]   = useState('')

  const handleSubmit = async e => {
    e.preventDefault()
    setError('')
    if (!email.trim()) return setError('Email address is required.')

    setLoading(true)
    try {
      // source: 'admissions' routes the reset link to this portal (ADMISSIONS_URL)
      // rather than the ERP or parent portal.
      await api.post('/auth/forgot-password', {
        email:  email.trim().toLowerCase(),
        source: 'admissions',
      })
      setSent(true)
    } catch {
      setError('Something went wrong. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  if (sent) {
    return (
      <div className="state-page">
        <div className="state-card">
          <div className="state-icon success">✉️</div>
          <h2>Check your email</h2>
          <p>
            If <strong>{email}</strong> is registered, a password reset link has been sent.
            The link expires in 30 minutes.
          </p>
          <p style={{ fontSize: '0.8375rem', marginBottom: '1.5rem' }}>
            Check your spam folder if you don&apos;t see it within a few minutes.
          </p>
          <Link to="/login" className="btn btn-primary">Back to login</Link>
        </div>
      </div>
    )
  }

  return (
    <AuthLayout>
      <h1>Reset password</h1>
      <p className="auth-subtitle">
        Enter your email and we&apos;ll send a reset link.
      </p>

      {error && <div className="alert alert-error" role="alert">{error}</div>}

      <form onSubmit={handleSubmit} noValidate>
        <div className="form-group">
          <label className="form-label" htmlFor="email">Email address</label>
          <input
            id="email"
            type="email"
            className="form-input"
            placeholder="you@example.com"
            value={email}
            onChange={e => setEmail(e.target.value)}
            autoFocus
            autoComplete="email"
          />
        </div>

        <button type="submit" className="btn btn-primary" disabled={loading}>
          {loading ? <><span className="spinner" /> Sending…</> : 'Send reset link'}
        </button>
      </form>

      <div className="form-footer">
        Remembered it? <Link to="/login">Back to login</Link>
      </div>
    </AuthLayout>
  )
}
