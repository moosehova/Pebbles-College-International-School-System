import { useState } from 'react'
import { Outlet, NavLink, useNavigate } from 'react-router-dom'
import {
  Home, CreditCard, Bell, Clock, LogOut, Users, Bus, Menu, X, BookOpen,
} from 'lucide-react'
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
  { label: 'School', items: [
    { to: '/parent/notices', label: 'Notices', icon: Bell },
  ]},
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

export default function Layout({ role }) {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const nav = role === 'parent' ? PARENT_NAV : STUDENT_NAV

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

      {/* Mobile overlay */}
      {sidebarOpen && (
        <div onClick={() => setSidebarOpen(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 40 }} />
      )}

      {/* Sidebar */}
      <aside style={{
        width: 220, background: '#0F172A', display: 'flex', flexDirection: 'column', flexShrink: 0,
        position: 'fixed', top: 0, left: 0, bottom: 0, zIndex: 50,
        transform: sidebarOpen ? 'translateX(0)' : 'translateX(-100%)',
        transition: 'transform .2s ease',
      }}
        className="portal-sidebar">
        {/* Brand */}
        <div style={{ padding: '20px 16px 16px', borderBottom: '1px solid rgba(255,255,255,.08)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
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
          <button onClick={() => setSidebarOpen(false)}
            className="sidebar-close"
            style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,.5)', cursor: 'pointer', padding: 4 }}>
            <X size={18} strokeWidth={2} />
          </button>
        </div>

        {/* Nav */}
        <nav style={{ flex: 1, overflowY: 'auto', padding: '12px 0' }}>
          {nav.map(section => (
            <div key={section.label} style={{ marginBottom: 20 }}>
              <div style={{ padding: '0 14px 6px', fontSize: 10, fontWeight: 700, color: 'rgba(255,255,255,.3)', textTransform: 'uppercase', letterSpacing: '.1em' }}>
                {section.label}
              </div>
              {section.items.map(item => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setSidebarOpen(false)}
                  style={({ isActive }) => ({
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '9px 14px',
                    color: isActive ? '#fff' : 'rgba(148,163,184,.9)',
                    background: isActive ? 'rgba(255,255,255,.08)' : 'transparent',
                    borderLeft: isActive ? '3px solid #6366F1' : '3px solid transparent',
                    textDecoration: 'none', fontSize: 13, fontWeight: isActive ? 600 : 400,
                    transition: 'all .15s', borderRadius: '0 8px 8px 0', marginRight: 8,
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
            <div style={{ width: 32, height: 32, borderRadius: '50%', background: 'rgba(28,78,216,.35)', border: '1px solid rgba(28,78,216,.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700, color: '#fff', flexShrink: 0 }}>
              {initials}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ color: '#fff', fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayName}</div>
              <div style={{ color: 'rgba(255,255,255,.4)', fontSize: 10, textTransform: 'capitalize' }}>{role}</div>
            </div>
            <button onClick={handleLogout}
              style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,.4)', cursor: 'pointer', padding: 4, display: 'flex' }}
              title="Sign out">
              <LogOut size={16} strokeWidth={2} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main wrapper */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', marginLeft: 0 }} className="portal-main">
        {/* Top bar (mobile + desktop) */}
        <header style={{
          height: 52, background: '#0F172A', display: 'flex', alignItems: 'center',
          padding: '0 16px', gap: 12, flexShrink: 0, position: 'sticky', top: 0, zIndex: 30,
        }}>
          <button onClick={() => setSidebarOpen(true)}
            className="topbar-hamburger"
            style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,.7)', cursor: 'pointer', padding: 4, display: 'flex' }}>
            <Menu size={20} strokeWidth={2} />
          </button>
          <div className="topbar-brand" style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1 }}>
            <div style={{ width: 26, height: 26, borderRadius: 6, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 3 }}>
              <img src={logo} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
            </div>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#fff' }}>Pebbles College</div>
          </div>
          <div style={{ textAlign: 'right', marginLeft: 'auto' }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#fff' }}>{user?.first_name || user?.email}</div>
            <div style={{ fontSize: 10, color: 'rgba(255,255,255,.4)', textTransform: 'capitalize' }}>{role}</div>
          </div>
        </header>

        {/* Page content */}
        <main style={{ flex: 1, overflowY: 'auto', padding: '20px 16px 24px' }}>
          <Outlet />
        </main>
      </div>

      <style>{`
        @media (min-width: 768px) {
          .portal-sidebar {
            transform: translateX(0) !important;
            position: relative !important;
          }
          .portal-main {
            margin-left: 0 !important;
          }
          .topbar-hamburger,
          .topbar-brand {
            display: none !important;
          }
          .sidebar-close {
            display: none !important;
          }
        }
      `}</style>
    </div>
  )
}
