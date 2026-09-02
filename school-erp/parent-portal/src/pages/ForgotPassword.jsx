import { useState } from 'react'
import { Link } from 'react-router-dom'
import api from '../utils/api'
import toast from 'react-hot-toast'

export default function ForgotPassword() {
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [sent, setSent] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setLoading(true)
    try {
      await api.post('/auth/forgot-password', { email })
      setSent(true)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Something went wrong')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={{
      minHeight: '100vh',
      background: 'linear-gradient(160deg, #0F172A 0%, #134E4A 100%)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
    }}>
      <div style={{ width: '100%', maxWidth: 380 }}>
        <div style={{ textAlign: 'center', marginBottom: 28 }}>
          <div style={{ fontSize: 28, marginBottom: 10 }}>🏫</div>
          <h1 style={{ color: '#fff', fontSize: 20, fontWeight: 700 }}>Pebbles College</h1>
          <p style={{ color: 'rgba(255,255,255,.5)', fontSize: 13, marginTop: 4 }}>Parent & Student Portal</p>
        </div>

        <div style={{ background: '#fff', borderRadius: 16, padding: 28 }}>
          <h2 style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>Reset your password</h2>

          {sent ? (
            <div style={{ background: 'var(--teal-l)', border: '1px solid #99F6E4', borderRadius: 8, padding: '12px 14px', fontSize: 13, color: '#0f766e' }}>
              If that email is registered, a reset link has been sent. Check your inbox.
            </div>
          ) : (
            <>
              <p style={{ color: 'var(--muted)', fontSize: 13, marginBottom: 20 }}>
                Enter your account email and we'll send you a reset link.
              </p>
              <form onSubmit={handleSubmit}>
                <div className="form-group">
                  <label className="form-label">Email address</label>
                  <input
                    className="form-control" type="email" placeholder="parent@example.com"
                    required value={email} onChange={e => setEmail(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn btn-primary btn-block" disabled={loading}>
                  {loading ? 'Sending...' : 'Send reset link'}
                </button>
              </form>
            </>
          )}

          <p style={{ textAlign: 'center', fontSize: 12, marginTop: 18 }}>
            <Link to="/login" style={{ color: 'var(--teal)' }}>Back to sign in</Link>
          </p>
        </div>
      </div>
    </div>
  )
}
