import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import api from '../utils/api'

export default function VerifyEmail() {
  const [params]  = useSearchParams()
  const token     = params.get('token')
  const navigate  = useNavigate()
  const { login } = useAuth()

  // 'pending' | 'success' | 'error'
  const [status, setStatus] = useState('pending')
  const [error,  setError]  = useState('')

  useEffect(() => {
    if (!token) {
      setError('No verification token found in this link. Please check your email and try the link again.')
      setStatus('error')
      return
    }

    api.post('/auth/verify-email', { token })
      .then(res => {
        const { user, token: jwt } = res.data
        // Auto-login after verification
        try {
          login(user, jwt)
          setStatus('success')
          // Brief pause so the user sees the success state before redirect
          setTimeout(() => navigate('/dashboard', { replace: true }), 1500)
        } catch {
          // Non-parent user verified — unlikely but handle gracefully
          setStatus('success')
        }
      })
      .catch(err => {
        const msg = err.response?.data?.error || 'Verification failed. Please try again.'
        setError(msg)
        setStatus('error')
      })
  // Run only once on mount
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (status === 'pending') {
    return (
      <div className="state-page">
        <div className="state-card">
          <div className="state-icon info">
            <span className="spinner dark" style={{ width: 32, height: 32, borderWidth: 3 }} />
          </div>
          <h2>Verifying your email…</h2>
          <p>Please wait a moment.</p>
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
          <p>Your account is now active. Redirecting you to your dashboard…</p>
        </div>
      </div>
    )
  }

  // error state
  const isExpired = error.toLowerCase().includes('expired')
  const isUsed    = error.toLowerCase().includes('already been used')

  return (
    <div className="state-page">
      <div className="state-card">
        <div className="state-icon error">✕</div>
        <h2>Verification failed</h2>
        <p>{error}</p>

        {(isExpired || isUsed) ? (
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
