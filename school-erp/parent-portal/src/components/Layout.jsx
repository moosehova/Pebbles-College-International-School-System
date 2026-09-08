import { Outlet, NavLink, useNavigate } from 'react-router-dom'
import { Home, CreditCard, Bell, Clock, LogOut, Users, Bus, BookOpen, MessageSquare, Settings, CalendarDays } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import toast from 'react-hot-toast'
import logo from '../assets/pebbles-logo.svg'

const PARENT_NAV = [
  { label: 'Overview', items: [
    { to: '/parent', label: 'Dashboard', icon: Home, end: true },
  ]},
  { label: 'My Children', items: [
    { to: '/parent/children', label: 'Children', icon: Users },
    { to: '/parent/transport', label: 'Transport', icon: Bus },
  ]},
  { label: 'Finance', items: [
    { to: '/parent/fees', label: 'Fees & Payments', icon: CreditCard },
  ]},
  { label: 'Finance', items: [
    { to: '/parent/fees', label: 'Fees & Payments', icon: CreditCard },
  ]},
  { label: 'School', items: [
    { to: '/parent/calendar', label: 'Calendar', icon: CalendarDays },
    { to: '/parent/messages', label: 'Messages', icon: MessageSquare },
    { to: '/parent/notices', label: 'Notices', icon: Bell },
  ]},
  { label: 'Account', items: [
    { to: '/parent/settings', label: 'Settings', icon: Settings },
  ]},
]

const PARENT_BOTTOM_NAV = [
  { to: '/parent', label: 'Home', icon: Home, end: true },
  { to: '/parent/children', label: 'Children', icon: Users },
  { to: '/parent/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/parent/messages', label: 'Messages', icon: MessageSquare },
  { to: '/parent/settings', label: 'Settings', icon: Settings },
]

const STUDENT_NAV = [
  { label: 'Overview', items: [
    { to: '/student', label: 'Dashboard', icon: Home, end: true },
  ]},
  { label: 'Academics', items: [
    { to: '/student/attendance', label: 'Attendance', icon: Clock },
    { to: '/student/results', label: 'Results', icon: BookOpen },
  ]},
  { label: 'School', items: [
    { to: '/student/notices', label: 'Notices', icon: Bell },
  ]},
]

const STUDENT_BOTTOM_NAV = [
  { to: '/student', label: 'Home', icon: Home, end: true },
  { to: '/student/attendance', label: 'Attendance', icon: Clock },
  { to: '/student/results', label: 'Results', icon: BookOpen },
  { to: '/student/notices', label: 'Notices', icon: Bell },
]

export default function Layout({ role }) {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const nav = role === 'parent' ? PARENT_NAV : STUDENT_NAV
  const bottomNav = role === 'parent' ? PARENT_BOTTOM_NAV : STUDENT_BOTTOM_NAV

  const handleLogout = async () => {
    await logout()
    toast.success('Signed out')
    navigate('/login')
  }

  const initials = user?.first_name
    ? (user.first_name[0] + (user.last_name?.[0] || '')).toUpperCase()
    : (user?.email?.slice(0, 2).toUpperCase() || 'U')

  const displayName = user?.first_name
    ? `${user.first_name} ${user.last_name || ''}`.trim()
    : user?.email

  return (
    <div style={{ display: 'flex', height: '100vh', overflow: 'hidden', background: 'var(--bg)' }}>

      {/* ── Desktop sidebar ── */}
      <aside className="portal-sidebar" style={{
        width: 220, background: '#0F172A', display: 'flex', flexDirection: 'column', flexShrink: 0,
      }}>
        {/* Brand */}
        <div style={{ padding: '20px 16px 16px', borderBottom: '1px solid rgba(255,255,255,.08)', display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ width: 34, height: 34, borderRadius: 8, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 4, flexShrink: 0 }}>
            <img src={logo} alt="Pebbles" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
          </div>
          <div>
            <div style={{ color: '#fff', fontSize: 13, fontWeight: 700, lineHeight: 1.3 }}>Pebbles College</div>
            <div style={{ color: 'rgba(255,255,255,.4)', fontSize: 10 }}>
              {role === 'parent' ? 'Parent Portal' : 'Student Portal'}
            </div>
          </div>
        </div>

        {/* Nav */}
        <nav style={{ flex: 1, overflowY: 'auto', padding: '12px 0' }}>
          {nav.map(section => (
            <div key={section.label} style={{ marginBottom: 20 }}>
              <div style={{ padding: '0 14px 6px', fontSize: 10, fontWeight: 700, color: 'rgba(255,255,255,.3)', textTransform: 'uppercase', letterSpacing: '.1em' }}>
                {section.label}
              </div>
              {section.items.map(item => (
                <NavLink key={item.to} to={item.to} end={item.end}
                  style={({ isActive }) => ({
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '9px 14px', marginRight: 8,
                    color: isActive ? '#fff' : 'rgba(148,163,184,.9)',
                    background: isActive ? 'rgba(255,255,255,.08)' : 'transparent',
                    borderLeft: isActive ? '3px solid #6366F1' : '3px solid transparent',
                    textDecoration: 'none', fontSize: 13, fontWeight: isActive ? 600 : 400,
                    transition: 'all .15s', borderRadius: '0 8px 8px 0',
                  })}
                >
                  <item.icon size={16} strokeWidth={2} style={{ flexShrink: 0 }} />
                  {item.label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        {/* User */}
        <div style={{ padding: '12px 14px', borderTop: '1px solid rgba(255,255,255,.08)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 32, height: 32, borderRadius: '50%', background: 'rgba(99,102,241,.35)', border: '1px solid rgba(99,102,241,.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700, color: '#fff', flexShrink: 0 }}>
              {initials}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ color: '#fff', fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayName}</div>
              <div style={{ color: 'rgba(255,255,255,.4)', fontSize: 10, textTransform: 'capitalize' }}>{role}</div>
            </div>
            <button onClick={handleLogout} title="Sign out"
              style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,.4)', cursor: 'pointer', padding: 4, display: 'flex' }}>
              <LogOut size={16} strokeWidth={2} />
            </button>
          </div>
        </div>
      </aside>

      {/* ── Main wrapper ── */}
      <div className="portal-main" style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>

        {/* Mobile top bar */}
        <header className="mobile-topbar" style={{
          height: 56, background: '#0F172A', display: 'flex', alignItems: 'center',
          padding: '0 16px', flexShrink: 0, position: 'sticky', top: 0, zIndex: 30,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1 }}>
            <div style={{ width: 30, height: 30, borderRadius: 7, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 3 }}>
              <img src={logo} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#fff', lineHeight: 1.2 }}>Pebbles College</div>
              <div style={{ fontSize: 10, color: 'rgba(255,255,255,.4)' }}>
                {role === 'parent' ? 'Parent Portal' : 'Student Portal'}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ width: 34, height: 34, borderRadius: '50%', background: 'rgba(99,102,241,.4)', border: '1.5px solid rgba(99,102,241,.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700, color: '#fff' }}>
              {initials}
            </div>
          </div>
        </header>

        {/* Desktop top bar (user info only) */}
        <header className="desktop-topbar" style={{
          height: 52, background: '#0F172A', display: 'none', alignItems: 'center',
          padding: '0 20px', flexShrink: 0,
        }}>
          <div style={{ marginLeft: 'auto', textAlign: 'right' }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#fff' }}>{displayName}</div>
            <div style={{ fontSize: 10, color: 'rgba(255,255,255,.4)', textTransform: 'capitalize' }}>{role}</div>
          </div>
        </header>

        {/* Page content */}
        <main className="portal-content" style={{ flex: 1, overflowY: 'auto', padding: '20px 16px 90px' }}>
          <Outlet />
        </main>

        {/* ── Mobile bottom tab bar ── */}
        <nav className="bottom-nav" style={{
          position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 50,
          background: '#fff', borderTop: '1px solid var(--border)',
          display: 'flex',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}>
          {bottomNav.map(item => (
            <NavLink key={item.to} to={item.to} end={item.end}
              style={({ isActive }) => ({
                flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center',
                justifyContent: 'center', padding: '8px 4px 6px', textDecoration: 'none',
                color: isActive ? '#6366F1' : '#94A3B8',
                transition: 'color .15s',
                gap: 3,
              })}
            >
              {({ isActive }) => (
                <>
                  <div style={{
                    width: 40, height: 28, borderRadius: 14, display: 'flex', alignItems: 'center', justifyContent: 'center',
                    background: isActive ? '#EEF2FF' : 'transparent',
                    transition: 'background .15s',
                  }}>
                    <item.icon size={20} strokeWidth={isActive ? 2.2 : 1.75} />
                  </div>
                  <span style={{ fontSize: 10, fontWeight: isActive ? 700 : 500 }}>{item.label}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>
      </div>

      <style>{`
        /* Desktop: show sidebar, hide mobile elements */
        @media (min-width: 768px) {
          .portal-sidebar { display: flex !important; }
          .mobile-topbar { display: none !important; }
          .desktop-topbar { display: flex !important; }
          .bottom-nav { display: none !important; }
          .portal-content { padding-bottom: 24px !important; }
        }
        /* Mobile: hide sidebar */
        @media (max-width: 767px) {
          .portal-sidebar { display: none !important; }
        }
      `}</style>
    </div>
  )
}
