import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { setStoredToken } from '../utils/api'
import toast from 'react-hot-toast'
import logo from '../assets/pebbles-logo.svg'

const STAFF_PORTAL_URL = import.meta.env.VITE_STAFF_PORTAL_URL || 'https://pebbles-college-erp.vercel.app'

export default function Login() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState({ email: '', password: '' })
  const [loading, setLoading] = useState(false)
  const [wrongPortal, setWrongPortal] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setWrongPortal(false)
    setLoading(true)
    try {
      const user = await login(form.email, form.password)
      if (user.base_portal === 'parent') {
        navigate('/parent')
      } else if (user.base_portal === 'student') {
        navigate('/student')
      } else {
        // Staff account — redirect to staff portal
        setWrongPortal(true)
        setStoredToken(null)
      }
    } catch (err) {
      const raw = err.response?.data?.error
      const msg = typeof raw === 'string' ? raw : (raw?.message ?? err.response?.data?.message ?? 'Incorrect email or password')
      toast.error(msg)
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
        {/* Logo area */}
        <div style={{ textAlign: 'center', marginBottom: 28 }}>
          <div style={{
            width: 62, height: 62, borderRadius: 18, background: '#fff',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            margin: '0 auto 14px', padding: 10,
          }}>
            <img src={logo} alt="Pebbles College" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
          </div>
          <h1 style={{ color: '#fff', fontSize: 20, fontWeight: 700, margin: 0 }}>Pebbles College</h1>
          <p style={{ color: 'rgba(255,255,255,.5)', fontSize: 13, marginTop: 4 }}>Parent & Student Portal</p>
        </div>

        {/* Card */}
        <div style={{ background: '#fff', borderRadius: 16, padding: 28 }}>
          <h2 style={{ fontSize: 17, fontWeight: 700, marginBottom: 4 }}>Sign in</h2>
          <p style={{ color: 'var(--muted)', fontSize: 12, marginBottom: 22 }}>
            Parents and students only
          </p>

          {wrongPortal && (
            <div style={{
              background: '#FFF7ED', border: '1px solid #FED7AA', borderRadius: 8,
              padding: '10px 14px', marginBottom: 16, fontSize: 13, color: '#92400e',
            }}>
              That account belongs to the{' '}
              <a href={STAFF_PORTAL_URL} style={{ color: '#0D9488', fontWeight: 600 }}>
                staff portal
              </a>
              . This portal is for parents and students only.
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label className="form-label">Email address</label>
              <input
                className="form-control" type="email" placeholder="parent@example.com"
                required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })}
                autoComplete="email"
              />
            </div>
            <div className="form-group">
              <label className="form-label">Password</label>
              <input
                className="form-control" type="password" placeholder="••••••••"
                required value={form.password} onChange={e => setForm({ ...form, password: e.target.value })}
                autoComplete="current-password"
              />
            </div>

            <button type="submit" className="btn btn-primary btn-block" style={{ marginTop: 4 }} disabled={loading}>
              {loading ? 'Signing in...' : 'Sign in'}
            </button>
          </form>

          <p style={{ textAlign: 'center', fontSize: 12, marginTop: 16 }}>
            <Link to="/forgot-password" style={{ color: 'var(--teal)' }}>Forgot your password?</Link>
          </p>
        </div>

        <p style={{ textAlign: 'center', color: 'rgba(255,255,255,.25)', fontSize: 11, marginTop: 20 }}>
          Built by Purple Worth Studios
        </p>
      </div>
    </div>
  )
}
