import { useState, useRef } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { ShieldCheck, Landmark, ClipboardList, GraduationCap, Wallet, Users, Bus, BookOpen, UserRound } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import toast from 'react-hot-toast'
import logo from '../assets/pebbles-logo.svg'

// Keyed by base_portal — custom roles land on their base portal automatically
const ROLE_ROUTES = { admin: '/admin', teacher: '/teacher', parent: '/parent', student: '/student', driver: '/driver', librarian: '/librarian', finance: '/finance' }

// email is only used as a fallback prefill if the server's Demo Mode is off —
// the primary path (demoLogin) never sends or receives a password at all.
// `role` here is a demo persona key (see backend DEMO_ACCOUNTS), not
// necessarily the same as the account's actual database role.
const QUICK_ROLES = [
  { role: 'super_admin', label: 'Super Admin', icon: ShieldCheck, email: 'superadmin@pebblescollege.edu.zm' },
  { role: 'principal', label: 'Principal', icon: Landmark, email: 'admin@pebblescollege.edu.zm' },
  { role: 'registrar', label: 'Registrar', icon: ClipboardList, email: 'reception@pebblescollege.edu.zm' },
  { role: 'teacher', label: 'Teacher', icon: GraduationCap, email: 'teacher@pebblescollege.edu.zm' },
  { role: 'finance', label: 'Finance Officer', icon: Wallet, email: 'finance@pebblescollege.edu.zm' },
  { role: 'parent', label: 'Parent', icon: Users, email: 'parent@pebblescollege.edu.zm' },
  { role: 'student', label: 'Student', icon: UserRound, email: 'chipo@pebblescollege.edu.zm' },
  { role: 'driver', label: 'Driver', icon: Bus, email: 'peter.driver@pebblescollege.edu.zm' },
  { role: 'librarian', label: 'Librarian', icon: BookOpen, email: 'librarian@pebblescollege.edu.zm' },
]

export default function Login() {
  const { login, demoLogin } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState({ email: '', password: '' })
  const [loading, setLoading] = useState(false)
  const [selectedRole, setSelectedRole] = useState(null)
  const passwordRef = useRef(null)

  const doLogin = async (email, password) => {
    const user = await login(email, password)
    navigate(ROLE_ROUTES[user.base_portal || user.role] || '/admin')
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

  const handleSelectRole = async (r) => {
    setSelectedRole(r.role)
    try {
      const user = await demoLogin(r.role)
      navigate(ROLE_ROUTES[user.base_portal || user.role] || '/admin')
      toast.success(`Signed in as ${r.label} (demo)`)
    } catch (err) {
      if (err.response?.status === 404) {
        // Demo Mode is off on this deployment — fall back to just prefilling
        // the email so the button is still useful, real password required.
        setForm({ ...form, email: r.email })
        passwordRef.current?.focus()
      } else {
        toast.error(err.response?.data?.error || 'Demo login failed')
      }
    } finally {
      setSelectedRole(null)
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

        {/* Demo Mode role select — issues a real server-side session for the seeded
            demo account, no password ever sent to or stored in the browser */}
        <div style={{ marginBottom: 16 }}>
          <p style={{ color: 'rgba(255,255,255,.5)', fontSize: 12, marginBottom: 10, textAlign: 'center' }}>Sign in as (Demo Mode)</p>
          <div className="quick-role-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
            {QUICK_ROLES.map(r => (
              <button
                key={r.role}
                type="button"
                onClick={() => handleSelectRole(r)}
                disabled={selectedRole !== null}
                style={{
                  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                  padding: '12px 6px', borderRadius: 10,
                  border: selectedRole === r.role ? '1px solid rgba(255,255,255,.5)' : '1px solid rgba(255,255,255,.12)',
                  background: selectedRole === r.role ? 'rgba(255,255,255,.14)' : 'rgba(255,255,255,.06)',
                  color: '#fff', cursor: selectedRole ? 'default' : 'pointer',
                  opacity: selectedRole && selectedRole !== r.role ? 0.4 : 1, transition: 'all .15s',
                  transform: 'translateZ(0)', WebkitBackfaceVisibility: 'hidden', backfaceVisibility: 'hidden',
                }}
              >
                <r.icon size={18} strokeWidth={1.75} />
                <span style={{ fontSize: 11, fontWeight: 600 }}>{selectedRole === r.role ? '...' : r.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Card */}
        <div style={{ background: '#fff', borderRadius: 16, padding: 32 }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 6 }}>Sign in with credentials</h2>
          <p style={{ color: 'var(--muted)', fontSize: 13, marginBottom: 24 }}>Enter your email and password</p>

          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label className="form-label">Email address</label>
              <input className="form-control" type="email" placeholder="you@school.edu.zm" required
                value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Password</label>
              <input ref={passwordRef} className="form-control" type="password" placeholder="••••••••" required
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
