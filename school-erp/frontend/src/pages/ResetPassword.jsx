import { useState, useEffect } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import api from '../utils/api'
import toast from 'react-hot-toast'
import logo from '../assets/pebbles-logo.svg'

export default function ResetPassword() {
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') || ''
  const navigate = useNavigate()
  const [form, setForm] = useState({ new_password: '', confirm: '' })
  const [loading, setLoading] = useState(false)
  const [tokenState, setTokenState] = useState('checking') // 'checking' | 'valid' | 'invalid'
  const [tokenError, setTokenError] = useState('')

  useEffect(() => {
    if (!token) { setTokenState('invalid'); setTokenError('Reset link is missing its token.'); return }
    api.get(`/auth/check-reset-token?token=${encodeURIComponent(token)}`)
      .then(() => setTokenState('valid'))
      .catch(err => { setTokenState('invalid'); setTokenError(err.response?.data?.error || 'Reset link is invalid or has already been used') })
  }, [token])

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (form.new_password !== form.confirm) {
      toast.error('Passwords do not match')
      return
    }
    setLoading(true)
    try {
      await api.post('/auth/reset-password', { token, new_password: form.new_password })
      toast.success('Password updated — sign in with your new password')
      navigate('/login', { replace: true })
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to reset password')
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
          <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 6 }}>Choose a new password</h2>

          {tokenState === 'checking' ? (
            <div className="loading">Validating link…</div>
          ) : tokenState === 'invalid' ? (
            <div className="alert alert-warn">{tokenError} <Link to="/forgot-password" style={{ color: 'inherit', fontWeight: 600 }}>Request a new link.</Link></div>
          ) : (
            <form onSubmit={handleSubmit}>
              <div className="form-group">
                <label className="form-label">New password</label>
                <input className="form-control" type="password" placeholder="Min 8 characters" required minLength={8} value={form.new_password} onChange={e => setForm({ ...form, new_password: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Confirm password</label>
                <input className="form-control" type="password" required minLength={8} value={form.confirm} onChange={e => setForm({ ...form, confirm: e.target.value })} />
              </div>
              <button type="submit" className="btn btn-primary w-full" style={{ justifyContent: 'center', marginTop: 8 }} disabled={loading}>
                {loading ? 'Updating...' : 'Update password'}
              </button>
            </form>
          )}

          <p style={{ textAlign: 'center', fontSize: 13, marginTop: 20 }}>
            <Link to="/login" style={{ color: '#1C4ED8' }}>Back to sign in</Link>
          </p>
        </div>
      </div>
    </div>
  )
}
