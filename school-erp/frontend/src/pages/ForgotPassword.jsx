import { useState } from 'react'
import { Link } from 'react-router-dom'
import api from '../utils/api'
import toast from 'react-hot-toast'
import logo from '../assets/pebbles-logo.svg'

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
    <div style={{ minHeight: '100vh', background: 'linear-gradient(135deg, #0F172A 0%, #1E3A5F 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ width: '100%', maxWidth: 400 }}>
        <div style={{ textAlign: 'center', marginBottom: 32 }}>
          <div style={{ width: 64, height: 64, borderRadius: 16, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px', padding: 10 }}><img src={logo} alt="Pebbles College International School" style={{ width: '100%', height: '100%', objectFit: 'contain' }} /></div>
          <h1 style={{ color: '#fff', fontSize: 22, fontWeight: 700, margin: 0 }}>Pebbles College International School</h1>
        </div>

        <div style={{ background: '#fff', borderRadius: 16, padding: 32 }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 6 }}>Reset your password</h2>

          {sent ? (
            <div className="alert alert-success">
              If that email is registered, a reset link has been sent. Check the inbox (or, in dev mode, the backend console log) for the link.
            </div>
          ) : (
            <>
              <p style={{ color: 'var(--muted)', fontSize: 13, marginBottom: 24 }}>Enter your account email and we'll send you a reset link.</p>
              <form onSubmit={handleSubmit}>
                <div className="form-group">
                  <label className="form-label">Email address</label>
                  <input className="form-control" type="email" placeholder="you@school.edu.zm" required value={email} onChange={e => setEmail(e.target.value)} />
                </div>
                <button type="submit" className="btn btn-primary w-full" style={{ justifyContent: 'center', marginTop: 8 }} disabled={loading}>
                  {loading ? 'Sending...' : 'Send reset link'}
                </button>
              </form>
            </>
          )}

          <p style={{ textAlign: 'center', fontSize: 13, marginTop: 20 }}>
            <Link to="/login" style={{ color: '#1C4ED8' }}>Back to sign in</Link>
          </p>
        </div>
      </div>
    </div>
  )
}
