import { Outlet, NavLink, useNavigate } from 'react-router-dom'
import { Home, CreditCard, Bell, BookOpen, Clock, LogOut, Users, Bus } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import toast from 'react-hot-toast'

const PARENT_NAV = [
  { to: '/parent', label: 'Home', icon: Home, end: true },
  { to: '/parent/children', label: 'Children', icon: Users },
  { to: '/parent/transport', label: 'Transport', icon: Bus },
  { to: '/parent/fees', label: 'Fees', icon: CreditCard },
  { to: '/parent/notices', label: 'Notices', icon: Bell },
]

const STUDENT_NAV = [
  { to: '/student', label: 'Home', icon: Home, end: true },
  { to: '/student/attendance', label: 'Attendance', icon: Clock },
  { to: '/student/results', label: 'Results', icon: BookOpen },
  { to: '/student/notices', label: 'Notices', icon: Bell },
]

export default function Layout({ role }) {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const nav = role === 'parent' ? PARENT_NAV : STUDENT_NAV

  const handleLogout = async () => {
    await logout()
    toast.success('Signed out')
    navigate('/login')
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      {/* Top header */}
      <header style={{
        background: '#0F172A', color: '#fff', padding: '0 16px',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        height: 52, flexShrink: 0, position: 'sticky', top: 0, zIndex: 50,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ fontSize: 20 }}>🏫</div>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.2 }}>Pebbles College</div>
            <div style={{ fontSize: 10, color: 'rgba(255,255,255,.45)', lineHeight: 1 }}>
              {role === 'parent' ? 'Parent Portal' : 'Student Portal'}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 12, fontWeight: 600 }}>{user?.first_name || user?.email}</div>
            <div style={{ fontSize: 10, color: 'rgba(255,255,255,.45)', textTransform: 'capitalize' }}>{role}</div>
          </div>
          <button onClick={handleLogout} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'rgba(255,255,255,.5)', padding: 4 }} title="Sign out">
            <LogOut size={16} strokeWidth={2} />
          </button>
        </div>
      </header>

      {/* Main content */}
      <main style={{ flex: 1, padding: '16px 16px 80px', maxWidth: 640, width: '100%', margin: '0 auto' }}>
        <Outlet />
      </main>

      {/* Bottom tab navigation */}
      <nav style={{
        position: 'fixed', bottom: 0, left: 0, right: 0,
        background: '#fff', borderTop: '1px solid var(--border)',
        display: 'flex',
        paddingBottom: 'env(safe-area-inset-bottom)',
        zIndex: 50,
      }}>
        {nav.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} style={{ flex: 1, textDecoration: 'none' }}>
            {({ isActive }) => (
              <div style={{
                display: 'flex', flexDirection: 'column', alignItems: 'center',
                padding: '8px 4px', gap: 3,
                color: isActive ? 'var(--teal)' : 'var(--muted)',
                transition: 'color .15s',
              }}>
                <Icon size={20} strokeWidth={isActive ? 2.2 : 1.75} />
                <span style={{ fontSize: 10, fontWeight: isActive ? 700 : 500 }}>{label}</span>
              </div>
            )}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
