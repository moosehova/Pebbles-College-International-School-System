import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import api from '../utils/api'

export default function VerifyEmail() {
  const [params]  = useSearchParams()
  const token     = params.get('token')
  const navigate  = useNavigate()
  const { login } = useAuth()
  // Prevent double-POST in React 18 Strict Mode (effects run twice in dev).
  // The token is single-use; a second POST would return "already been used".
  const hasRun = useRef(false)

  // 'pending' | 'success' | 'error'
  const [status,      setStatus]      = useState('pending')
  const [error,       setError]       = useState('')
  const [loginFailed, setLoginFailed] = useState(false)

  useEffect(() => {
    if (hasRun.current) return
    hasRun.current = true

    if (!token) {
      setError('No verification token found in this link. Please check your email and try the link again.')
      setStatus('error')
      return
    }

    let timer
    api.post('/auth/verify-email', { token })
      .then(res => {
        const { user, token: jwt } = res.data
        try {
          login(user, jwt)
          setStatus('success')
          timer = setTimeout(() => navigate('/dashboard', { replace: true }), 1500)
        } catch {
          // Non-parent role verified — show success but offer manual sign-in
          setStatus('success')
          setLoginFailed(true)
        }
      })
      .catch(err => {
        const msg = err.response?.data?.error || 'Verification failed. Please try again.'
        setError(msg)
        setStatus('error')
      })

    return () => clearTimeout(timer)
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
