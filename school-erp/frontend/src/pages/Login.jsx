import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import toast from 'react-hot-toast'
import logo from '../assets/pebbles-logo.svg'

const ROLE_ROUTES = { admin: '/admin', super_admin: '/admin', teacher: '/teacher', driver: '/driver', librarian: '/librarian', finance: '/finance', admin_officer: '/admin-officer' }
const PORTAL_ROLES = ['parent', 'student']
const PARENT_PORTAL_URL = import.meta.env.VITE_PARENT_PORTAL_URL || 'https://portal.pebblescollege.edu.zm'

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
      if (PORTAL_ROLES.includes(user.base_portal)) {
        // Clear the token and show the right-portal message
        import('../utils/api').then(m => m.setStoredToken(null))
        setWrongPortal(true)
        return
      }
      navigate(ROLE_ROUTES[user.base_portal || user.role] || '/admin')
      toast.success('Welcome back!')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Login failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={{
      minHeight: '100vh', background: 'linear-gradient(135deg, #0F172A 0%, #1E3A5F 100%)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
      transform: 'translateZ(0)', WebkitBackfaceVisibility: 'hidden', backfaceVisibility: 'hidden',
    }}>
      <div style={{ width: '100%', maxWidth: 400 }}>
        {/* Logo */}
        <div style={{ textAlign: 'center', marginBottom: 28 }}>
          <div style={{ width: 64, height: 64, borderRadius: 16, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px', padding: 10 }}>
            <img src={logo} alt="Pebbles College International School" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
          </div>
          <h1 style={{ color: '#fff', fontSize: 22, fontWeight: 700, margin: 0 }}>Pebbles College International School</h1>
          <p style={{ color: 'rgba(255,255,255,.5)', fontSize: 13, marginTop: 6 }}>School Management System</p>
        </div>

        {/* Card */}
        <div style={{ background: '#fff', borderRadius: 16, padding: 32 }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 6 }}>Staff sign in</h2>
          <p style={{ color: 'var(--muted)', fontSize: 13, marginBottom: wrongPortal ? 12 : 24 }}>For school staff only</p>

          {wrongPortal && (
            <div style={{ background: '#FFF7ED', border: '1px solid #FED7AA', borderRadius: 8, padding: '10px 14px', marginBottom: 20, fontSize: 13, color: '#92400e' }}>
              Parents and students use the{' '}
              <a href={PARENT_PORTAL_URL} style={{ color: '#1C4ED8', fontWeight: 600 }}>
                parent & student portal
              </a>
              . This system is for staff only.
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label className="form-label">Email address</label>
              <input className="form-control" type="email" placeholder="you@school.edu.zm" required
                value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Password</label>
              <input className="form-control" type="password" placeholder="••••••••" required
                value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} />
            </div>

            <button type="submit" className="btn btn-primary w-full" style={{ justifyContent: 'center', marginTop: 8 }} disabled={loading}>
              {loading ? 'Signing in...' : 'Sign in'}
            </button>
          </form>

          <p style={{ textAlign: 'center', fontSize: 12, marginTop: 14 }}>
            <Link to="/forgot-password" style={{ color: '#1C4ED8' }}>Forgot your password?</Link>
          </p>
        </div>

        <p style={{ textAlign: 'center', color: 'rgba(255,255,255,.3)', fontSize: 12, marginTop: 20 }}>
          Built by Purple Worth Studios
        </p>
      </div>
    </div>
  )
}
