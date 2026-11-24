import { useState } from 'react'
import { NavLink, useNavigate, Outlet } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

const NAV_ITEMS = [
  { to: '/dashboard',    label: 'Overview',         icon: HomeIcon    },
  { to: '/applications', label: 'My Applications',  icon: FilesIcon   },
  // Phase 2.5+: { to: '/documents', label: 'Documents', icon: DocIcon },
  // Phase 2.5+: { to: '/profile',   label: 'Profile',   icon: UserIcon },
]

function HomeIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
      <polyline points="9 22 9 12 15 12 15 22"/>
    </svg>
  )
}

function FilesIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
      <polyline points="14 2 14 8 20 8"/>
      <line x1="16" y1="13" x2="8" y2="13"/>
      <line x1="16" y1="17" x2="8" y2="17"/>
      <polyline points="10 9 9 9 8 9"/>
    </svg>
  )
}

export default function AppLayout() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [menuOpen, setMenuOpen] = useState(false)

  const handleLogout = async () => {
    await logout()
    navigate('/login', { replace: true })
  }

  const initials = [user?.first_name?.[0], user?.last_name?.[0]]
    .filter(Boolean).join('').toUpperCase() || '?'

  const closeMobileMenu = () => setMenuOpen(false)

  return (
    <div className="app-layout">
      {/* Mobile top bar */}
      <header className="mobile-header" role="banner">
        <button
          className="hamburger"
          aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
          aria-expanded={menuOpen}
          aria-controls="sidebar"
          onClick={() => setMenuOpen(v => !v)}
        >
          <span className="hamburger-line" />
          <span className="hamburger-line" />
          <span className="hamburger-line" />
        </button>
        <img className="mobile-brand-logo" src="/pebbles-logo.svg" alt="Pebbles College International School" />
        <span className="mobile-logo-sub">Admissions</span>
      </header>

      {/* Mobile overlay */}
      {menuOpen && (
        <div
          className="sidebar-overlay"
          aria-hidden="true"
          onClick={closeMobileMenu}
        />
      )}

      {/* Sidebar */}
      <aside
        id="sidebar"
        className={`sidebar${menuOpen ? ' sidebar--open' : ''}`}
        aria-label="Main navigation"
      >
        <div className="sidebar-brand">
          <img className="sidebar-brand-mark" src="/pebbles-logo.svg" alt="" />
          <div>
            <span className="sidebar-brand-name">Pebbles College</span>
            <span className="sidebar-brand-sub">International School</span>
          </div>
        </div>

        <div className="sidebar-section-label">Navigation</div>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) => `sidebar-link${isActive ? ' sidebar-link--active' : ''}`}
              onClick={closeMobileMenu}
              end={to === '/dashboard'}
            >
              <span className="sidebar-link-icon"><Icon /></span>
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-spacer" />

        <div className="sidebar-footer">
          <div className="sidebar-user">
            <span className="sidebar-avatar" aria-hidden="true">{initials}</span>
            <div className="sidebar-user-info">
              <span className="sidebar-user-name">
                {user?.first_name} {user?.last_name}
              </span>
              <span className="sidebar-user-role">Parent</span>
            </div>
          </div>
          <button
            className="sidebar-logout"
            onClick={handleLogout}
            aria-label="Sign out of your account"
          >
            Sign out
          </button>
        </div>
      </aside>

      {/* Page content */}
      <main className="app-main" id="main-content">
        <Outlet />
      </main>
    </div>
  )
}
