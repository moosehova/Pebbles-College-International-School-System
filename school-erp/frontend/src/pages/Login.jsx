import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { ShieldCheck, GraduationCap, Users, Bus, Contact, BookOpen, UserRound } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import toast from 'react-hot-toast'
import logo from '../assets/pebbles-logo.svg'

const ROLE_ROUTES = { admin: '/admin', super_admin: '/admin', teacher: '/teacher', parent: '/parent', student: '/student', driver: '/driver', receptionist: '/receptionist', librarian: '/librarian' }

const QUICK_ROLES = [
  { role: 'admin', label: 'Admin', icon: ShieldCheck, email: 'admin@pebblescollege.edu.zm', password: 'Admin@1234' },
  { role: 'teacher', label: 'Teacher', icon: GraduationCap, email: 'grace@stmichaels.edu.zm', password: 'Teacher@1234' },
  { role: 'student', label: 'Student', icon: UserRound, email: 'chipo@stmichaels.edu.zm', password: 'Student@1234' },
  { role: 'receptionist', label: 'Receptionist', icon: Contact, email: 'reception@pebblescollege.edu.zm', password: 'Reception@1234' },
  { role: 'driver', label: 'Driver', icon: Bus, email: 'peter.driver@stmichaels.edu.zm', password: 'Driver@1234' },
  { role: 'librarian', label: 'Librarian', icon: BookOpen, email: 'librarian@pebblescollege.edu.zm', password: 'Librarian@1234' },
  { role: 'parent', label: 'Parent', icon: Users, email: 'parent@stmichaels.edu.zm', password: 'Parent@1234' },
]

export default function Login() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState({ email: '', password: '' })
  const [loading, setLoading] = useState(false)
  const [quickRole, setQuickRole] = useState(null)

  const doLogin = async (email, password) => {
    const user = await login(email, password)
    navigate(ROLE_ROUTES[user.role] || '/admin')
    toast.success('Welcome back!')
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setLoading(true)
    try {
      await doLogin(form.email, form.password)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Login failed')
    } finally {
      setLoading(false)
    }
  }

  const handleQuickLogin = async (r) => {
    setQuickRole(r.role)
    try {
      await doLogin(r.email, r.password)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Login failed')
    } finally {
      setQuickRole(null)
    }
  }

  return (
    <div style={{
      minHeight: '100vh', background: 'linear-gradient(135deg, #0F172A 0%, #1E3A5F 100%)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
      // Promotes this large gradient background to its own GPU compositing layer —
      // without this, some Android WebViews repaint the whole gradient on every
      // scroll frame instead of just translating it, which shows up as visible
      // ghosting/tearing while scrolling (the page itself renders fine at rest).
      transform: 'translateZ(0)', WebkitBackfaceVisibility: 'hidden', backfaceVisibility: 'hidden',
    }}>
      <div style={{ width: '100%', maxWidth: 440 }}>
        {/* Logo */}
        <div style={{ textAlign: 'center', marginBottom: 28 }}>
          <div style={{ width: 64, height: 64, borderRadius: 16, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px', padding: 10 }}><img src={logo} alt="Pebbles College International School" style={{ width: '100%', height: '100%', objectFit: 'contain' }} /></div>
          <h1 style={{ color: '#fff', fontSize: 22, fontWeight: 700, margin: 0 }}>Pebbles College International School</h1>
          <p style={{ color: 'rgba(255,255,255,.5)', fontSize: 13, marginTop: 6 }}>School Management System</p>
        </div>

        {/* Quick role login */}
        <div style={{ marginBottom: 16 }}>
          <p style={{ color: 'rgba(255,255,255,.5)', fontSize: 12, marginBottom: 10, textAlign: 'center' }}>Sign in as</p>
          <div className="quick-role-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
            {QUICK_ROLES.map(r => (
              <button
                key={r.role}
                type="button"
                onClick={() => handleQuickLogin(r)}
                disabled={quickRole !== null}
                style={{
                  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                  padding: '12px 6px', borderRadius: 10, border: '1px solid rgba(255,255,255,.12)',
                  background: 'rgba(255,255,255,.06)', color: '#fff', cursor: quickRole ? 'default' : 'pointer',
                  opacity: quickRole && quickRole !== r.role ? 0.4 : 1, transition: 'opacity .15s',
                  transform: 'translateZ(0)', WebkitBackfaceVisibility: 'hidden', backfaceVisibility: 'hidden',
                }}
              >
                <r.icon size={18} strokeWidth={1.75} />
                <span style={{ fontSize: 11, fontWeight: 600 }}>{quickRole === r.role ? '...' : r.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Card */}
        <div style={{ background: '#fff', borderRadius: 16, padding: 32 }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 6 }}>Sign in with credentials</h2>
          <p style={{ color: 'var(--muted)', fontSize: 13, marginBottom: 24 }}>Or enter your own email and password</p>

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
