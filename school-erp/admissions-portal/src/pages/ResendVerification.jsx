import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import AuthLayout from '../components/AuthLayout'
import api from '../utils/api'

export default function ResendVerification() {
  const location = useLocation()
  const prefill  = location.state?.email || ''

  const [email,   setEmail]   = useState(prefill)
  const [loading, setLoading] = useState(false)
  const [sent,    setSent]    = useState(false)
  const [error,   setError]   = useState('')

  const handleSubmit = async e => {
    e.preventDefault()
    setError('')
    if (!email.trim()) return setError('Email address is required.')

    setLoading(true)
    try {
      // The backend always returns a generic message to prevent account enumeration.
      await api.post('/auth/resend-verification', { email: email.trim().toLowerCase() })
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
          <h2>Request received</h2>
          <p>
            If <strong>{email}</strong> belongs to a parent account awaiting verification,
            a fresh link may be sent or an existing link may still be active. Check your
            inbox and spam folder. If no link arrives, make sure you used the same address
            as your parent registration. Staff and student accounts cannot use parent
            email verification.
          </p>
          <Link to="/login" className="btn btn-primary">Back to login</Link>
        </div>
      </div>
    )
  }

  return (
    <AuthLayout>
      <h1>Resend verification</h1>
      <p className="auth-subtitle">
        Enter your email and we&apos;ll send a new verification link.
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
          {loading ? <><span className="spinner" /> Sending…</> : 'Send verification link'}
        </button>
      </form>

      <div className="form-footer">
        <Link to="/login">Back to login</Link>
      </div>
    </AuthLayout>
  )
}
