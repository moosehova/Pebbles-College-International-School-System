import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import api from '../utils/api'
import toast from 'react-hot-toast'

export default function ResetPassword() {
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') || ''
  const navigate = useNavigate()
  const [form, setForm] = useState({ new_password: '', confirm: '' })
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (form.new_password !== form.confirm) { toast.error('Passwords do not match'); return }
    setLoading(true)
    try {
      await api.post('/auth/reset-password', { token, new_password: form.new_password })
      toast.success('Password updated — sign in with your new password')
      navigate('/login')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to reset password')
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
        </div>

        <div style={{ background: '#fff', borderRadius: 16, padding: 28 }}>
          <h2 style={{ fontSize: 17, fontWeight: 700, marginBottom: 20 }}>Choose a new password</h2>

          {!token ? (
            <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 8, padding: '10px 14px', fontSize: 13, color: '#991b1b' }}>
              This reset link is missing its token. Please request a new one.
            </div>
          ) : (
            <form onSubmit={handleSubmit}>
              <div className="form-group">
                <label className="form-label">New password</label>
                <input className="form-control" type="password" placeholder="Min 8 characters" required minLength={8}
                  value={form.new_password} onChange={e => setForm({ ...form, new_password: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">Confirm password</label>
                <input className="form-control" type="password" required minLength={8}
                  value={form.confirm} onChange={e => setForm({ ...form, confirm: e.target.value })} />
              </div>
              <button type="submit" className="btn btn-primary btn-block" disabled={loading}>
                {loading ? 'Updating...' : 'Update password'}
              </button>
            </form>
          )}

          <p style={{ textAlign: 'center', fontSize: 12, marginTop: 18 }}>
            <Link to="/login" style={{ color: 'var(--teal)' }}>Back to sign in</Link>
          </p>
        </div>
      </div>
    </div>
  )
}
