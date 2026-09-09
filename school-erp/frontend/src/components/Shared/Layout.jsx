import { useState } from 'react'
import { Outlet, NavLink, useNavigate } from 'react-router-dom'
import {
  LayoutDashboard, Users, UserCog, School, CheckSquare, MapPin, Award, Calendar, CalendarClock,
  BookOpen, Bus, CreditCard, Wallet, ClipboardList, Megaphone, LogOut, Menu, X, MoreHorizontal,
  FileText, AlertTriangle, Receipt, Landmark, BookOpenCheck, TrendingUp, ArrowUpCircle, CalendarDays,
  QrCode, ShieldAlert, BarChart3, BookMarked, Monitor, Shield, KeyRound, Wrench, HeartPulse, MessageSquare,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { usePermissions } from '../../context/PermissionsContext'
import logo from '../../assets/pebbles-logo.svg'
import HelpGuide from './HelpGuide'

const adminNav = [
  { label: 'Overview', items: [
    { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
  ]},
  { label: 'Academics', items: [
    { to: '/admin/students',    label: 'Students',          icon: Users,          module: 'students' },
    { to: '/admin/classes',     label: 'Classes & Subjects', icon: School,         module: 'classes' },
    { to: '/admin/promotions',  label: 'Promotions',        icon: ArrowUpCircle,  module: 'promotions' },
    { to: '/admin/attendance',  label: 'Attendance',        icon: CheckSquare,    module: 'attendance' },
    { to: '/admin/grades',      label: 'Grades',            icon: Award,          module: 'grades' },
    { to: '/admin/timetable',   label: 'Timetable',         icon: Calendar,       module: 'timetable' },
    { to: '/admin/library',     label: 'Library',           icon: BookOpen,       module: 'library' },
    { to: '/admin/homework',    label: 'Homework',          icon: BookMarked,     module: 'homework' },
  ]},
  { label: 'Transport', items: [
    { to: '/admin/transport',   label: 'Transport',         icon: Bus,            module: 'transport' },
  ]},
  { label: 'HR', items: [
    { to: '/admin/staff',             label: 'Staff',                icon: UserCog,       module: 'staff' },
    { to: '/admin/staff-attendance',  label: 'Staff Check-in',       icon: MapPin,        module: 'staff_attendance' },
    { to: '/admin/leave',             label: 'Leave',                icon: CalendarClock, module: 'leave' },
    { to: '/admin/staff-documents',   label: 'Documents',            icon: FileText,      module: 'staff_documents' },
    { to: '/admin/staff-records',     label: 'Conduct & Performance', icon: AlertTriangle, module: 'staff_records' },
  ]},
  { label: 'Accounts', items: [
    { to: '/admin/fees',               label: 'Fee Management',       icon: CreditCard,   module: 'fees' },
    { to: '/admin/payroll',            label: 'Payroll',              icon: Wallet,       module: 'payroll' },
    { to: '/admin/expenses',           label: 'Expenses',             icon: Receipt,      module: 'expenses' },
    { to: '/admin/chart-of-accounts',  label: 'Chart of Accounts',   icon: Landmark,     module: 'accounts' },
    { to: '/admin/journal-entries',    label: 'Journal Entries',      icon: BookOpenCheck, module: 'accounts' },
    { to: '/admin/income-expenditure', label: 'Income & Expenditure', icon: TrendingUp,   module: 'accounts' },
    { to: '/admin/zra-smart-invoice',  label: 'Smart Invoice (ZRA)',  icon: QrCode,       module: 'zra' },
    { to: '/admin/kiosk-setup',        label: 'Kiosk Setup',          icon: Monitor,      module: 'kiosk' },
    { to: '/admin/oshc',               label: 'OSHC',                 icon: CalendarDays, module: 'oshc' },
  ]},
  { label: 'Admin', items: [
    { to: '/admin/admissions',           label: 'Admissions',     icon: ClipboardList,    module: 'admissions' },
    { to: '/admin/notices',              label: 'Notices',         icon: Megaphone,        module: 'notices' },
    { to: '/admin/messages',             label: 'Messages',        icon: MessageSquare },
    { to: '/admin/calendar',             label: 'Calendar',        icon: CalendarDays,  module: 'calendar' },
    { to: '/admin/reports',              label: 'Reports',         icon: BarChart3,     module: 'reports' },
    { to: '/admin/audit-log',            label: 'Audit Log',       icon: ShieldAlert,   module: 'audit' },
    { to: '/admin/maintenance',          label: 'Maintenance',     icon: Wrench,        module: 'maintenance' },
    { to: '/admin/system-health',        label: 'System Health',   icon: HeartPulse },
    { to: '/admin/users',               label: 'User Accounts',   icon: KeyRound },
    { to: '/admin/settings/permissions', label: 'Role Permissions', icon: Shield },
    { to: '/admin/settings/roles',       label: 'Manage Roles',    icon: UserCog },
    { to: '/admin/settings/school',      label: 'School Settings', icon: School },
  ]},
]

const navConfig = {
  admin:        adminNav,
  super_admin: [
    { label: 'Overview', items: [
      { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
    ]},
    { label: 'Academics', items: [
      { to: '/admin/students', label: 'Students',       icon: Users },
      { to: '/admin/staff',    label: 'Staff',          icon: UserCog },
      { to: '/admin/fees',     label: 'Fee Management', icon: CreditCard },
      { to: '/admin/payroll',  label: 'Payroll',        icon: Wallet },
    ]},
    { label: 'System', items: [
      { to: '/admin/users',               label: 'User Accounts',    icon: KeyRound },
      { to: '/admin/settings/roles',      label: 'Manage Roles',     icon: UserCog },
      { to: '/admin/settings/permissions', label: 'Role Permissions', icon: Shield },
      { to: '/admin/audit-log',           label: 'Audit Log',        icon: ShieldAlert },
      { to: '/admin/maintenance',         label: 'Maintenance',      icon: Wrench },
      { to: '/admin/system-health',       label: 'System Health',    icon: HeartPulse },
      { to: '/admin/settings/school',     label: 'School Settings',  icon: School },
    ]},
  ],
  // College Manager uses the full admin nav; permissions system controls which modules they see
  admin_officer: adminNav,
  teacher: [
    { label: 'Classroom', items: [
      { to: '/teacher',               label: 'Dashboard',      icon: LayoutDashboard, end: true },
      { to: '/teacher/my-students',   label: 'My Students',    icon: Users,           module: 'students' },
      { to: '/teacher/attendance',    label: 'Mark Attendance', icon: CheckSquare,    module: 'attendance' },
      { to: '/teacher/grades',        label: 'Enter Grades',   icon: Award,           module: 'grades' },
      { to: '/teacher/leave',         label: 'My Leave',       icon: CalendarClock,   module: 'leave' },
      { to: '/teacher/calendar',      label: 'Calendar',       icon: CalendarDays,    module: 'calendar' },
      { to: '/teacher/homework',      label: 'Homework',       icon: BookMarked,      module: 'homework' },
    ]},
  ],
  parent: [
    { label: 'My Child', items: [
      { to: '/parent',             label: 'Dashboard',     icon: LayoutDashboard, end: true },
      { to: '/parent/grades',      label: 'Grades',        icon: Award },
      { to: '/parent/attendance',  label: 'Attendance',    icon: CheckSquare },
      { to: '/parent/fees',        label: 'Fees',          icon: CreditCard },
      { to: '/parent/notices',     label: 'Notices',       icon: Megaphone },
      { to: '/parent/transport',   label: 'Bus Tracking',  icon: Bus },
      { to: '/parent/homework',    label: 'Homework',      icon: BookMarked },
      { to: '/parent/oshc',        label: 'OSHC Bookings', icon: CalendarDays },
    ]},
  ],
  driver: [
    { label: 'My Route', items: [
      { to: '/driver', label: 'Dashboard', icon: LayoutDashboard, end: true },
    ]},
  ],
  librarian: [
    { label: 'Library', items: [
      { to: '/librarian',          label: 'Catalog & Loans', icon: BookOpen, end: true },
      { to: '/librarian/students', label: 'Students',        icon: Users },
    ]},
  ],
  finance: [
    { label: 'Finance', items: [
      { to: '/finance/fees',               label: 'Fee Management',       icon: CreditCard },
      { to: '/finance/payroll',            label: 'Payroll',              icon: Wallet },
      { to: '/finance/expenses',           label: 'Expenses',             icon: Receipt },
      { to: '/finance/chart-of-accounts',  label: 'Chart of Accounts',   icon: Landmark },
      { to: '/finance/journal-entries',    label: 'Journal Entries',      icon: BookOpenCheck },
      { to: '/finance/income-expenditure', label: 'Income & Expenditure', icon: TrendingUp },
      { to: '/finance/zra-smart-invoice',  label: 'Smart Invoice (ZRA)',  icon: QrCode },
      { to: '/finance/reports',            label: 'Reports',              icon: BarChart3 },
    ]},
  ],
  student: [
    { label: 'My Portal', items: [
      { to: '/student',            label: 'Dashboard',  icon: LayoutDashboard, end: true },
      { to: '/student/grades',     label: 'Grades',     icon: Award },
      { to: '/student/attendance', label: 'Attendance', icon: CheckSquare },
      { to: '/student/timetable',  label: 'Timetable',  icon: Calendar },
      { to: '/student/notices',    label: 'Notices',    icon: Megaphone },
      { to: '/student/transport',  label: 'Bus Tracking', icon: Bus },
      { to: '/student/homework',   label: 'Homework',   icon: BookMarked },
    ]},
  ],
}

const roleLabels = {
  admin: 'School Admin', super_admin: 'Super Admin', teacher: 'Teacher',
  parent: 'Parent', student: 'Student', driver: 'Driver',
  admin_officer: 'College Manager', librarian: 'Librarian', finance: 'Finance Officer',
}
const roleColors = {
  admin: '#1C4ED8', super_admin: '#7C3AED', teacher: '#059669',
  parent: '#D97706', student: '#0891B2', driver: '#0D9488',
  admin_officer: '#7C3AED', librarian: '#65A30D', finance: '#C2410C',
}

export default function Layout() {
  const { user, logout } = useAuth()
  const { canAccess } = usePermissions()
  const navigate = useNavigate()
  // Use base_portal to pick the nav — custom roles (e.g. 'bursar') inherit the
  // nav of their base portal. Fall back to role for sessions without base_portal.
  const rawNav = navConfig[user?.base_portal || user?.role] || []
  const [sidebarOpen, setSidebarOpen] = useState(false)

  const handleLogout = () => { logout(); navigate('/login') }
  const closeSidebar = () => setSidebarOpen(false)

  // Filter nav sections by permissions
  const nav = rawNav.map(section => ({
    ...section,
    items: section.items.filter(item => canAccess(item.module)),
  })).filter(section => section.items.length > 0)

  const displayName = [user?.first_name, user?.last_name].filter(Boolean).join(' ') || user?.email || 'User'
  const initials = user?.first_name
    ? (user.first_name[0] + (user.last_name?.[0] || '')).toUpperCase()
    : (user?.email?.slice(0, 2).toUpperCase() || 'U')
  const flatNavItems = nav.flatMap(s => s.items)
  const hasMoreTab = flatNavItems.length > 5
  const tabItems = hasMoreTab ? flatNavItems.slice(0, 4) : flatNavItems
  const roleColor = roleColors[user?.role] || roleColors[user?.base_portal] || '#1C4ED8'
  // role_label is the display name from the roles table (present for custom roles too)
  const roleLabel = user?.role_label || roleLabels[user?.role] || roleLabels[user?.base_portal] || user?.role || 'Staff'

  return (
    <div className="app-shell" style={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>
      {/* Mobile topbar */}
      <div className="mobile-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ width: 30, height: 30, borderRadius: 8, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 4, flexShrink: 0 }}>
            <img src={logo} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
          </div>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#fff', lineHeight: 1.2 }}>Pebbles College</div>
            <div style={{ fontSize: 10, color: 'rgba(255,255,255,.45)', letterSpacing: '.04em', textTransform: 'uppercase' }}>{roleLabel}</div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ width: 28, height: 28, borderRadius: '50%', background: roleColor + '33', border: `1.5px solid ${roleColor}66`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700, color: '#fff' }}>{initials}</div>
          <button className="mobile-menu-btn" onClick={() => setSidebarOpen(true)} aria-label="Open menu" style={{ color: 'rgba(255,255,255,.7)' }}>
            <Menu size={20} strokeWidth={2} />
          </button>
        </div>
      </div>

      {sidebarOpen && <div className="sidebar-overlay" onClick={closeSidebar} />}

      {/* Sidebar */}
      <aside className={`sidebar${sidebarOpen ? ' open' : ''}`} style={{ width: 220, background: 'var(--sidebar)', display: 'flex', flexDirection: 'column', flexShrink: 0 }}>
        {/* Brand */}
        <div style={{ padding: '20px 16px 16px', borderBottom: '1px solid rgba(255,255,255,.08)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 34, height: 34, borderRadius: 8, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, padding: 4 }}>
              <img src={logo} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
            </div>
            <div>
              <div style={{ color: '#fff', fontSize: 13, fontWeight: 700, lineHeight: 1.3 }}>Pebbles College</div>
              <div style={{ color: 'rgba(255,255,255,.4)', fontSize: 10 }}>International School</div>
            </div>
          </div>
          <button className="sidebar-close-btn" onClick={closeSidebar} aria-label="Close menu" style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,.5)', cursor: 'pointer', padding: 4, display: 'none' }}>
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
                  onClick={closeSidebar}
                  style={({ isActive }) => ({
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '8px 14px',
                    color: isActive ? '#fff' : 'var(--sidebar-text)',
                    background: isActive ? 'rgba(255,255,255,.1)' : 'transparent',
                    borderLeft: isActive ? `3px solid ${roleColors[user?.role] || '#1C4ED8'}` : '3px solid transparent',
                    textDecoration: 'none', fontSize: 13, fontWeight: isActive ? 600 : 400,
                    transition: 'all .1s',
                  })}
                >
                  <item.icon size={16} strokeWidth={2} style={{ flexShrink: 0 }} />
                  {item.label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        {/* Portal preview links */}
        <div style={{ padding: '8px 10px', borderTop: '1px solid rgba(255,255,255,.08)' }}>
          <div style={{ fontSize: 10, fontWeight: 700, color: 'rgba(255,255,255,.3)', textTransform: 'uppercase', letterSpacing: '.1em', padding: '0 4px 6px' }}>Portals</div>
          <a href={import.meta.env.VITE_PARENT_PORTAL_URL || 'https://portal.pebbleseducation.com.au'} target="_blank" rel="noopener noreferrer"
            style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 4px', color: 'var(--sidebar-text)', textDecoration: 'none', fontSize: 12, borderRadius: 6, transition: 'background .1s' }}
            onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,.06)'}
            onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
            <Users size={14} strokeWidth={2} /> Parent Portal ↗
          </a>
          <a href={import.meta.env.VITE_PARENT_PORTAL_URL || 'https://portal.pebbleseducation.com.au'} target="_blank" rel="noopener noreferrer"
            style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 4px', color: 'var(--sidebar-text)', textDecoration: 'none', fontSize: 12, borderRadius: 6, transition: 'background .1s' }}
            onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,.06)'}
            onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
            <BookOpen size={14} strokeWidth={2} /> Student Portal ↗
          </a>
        </div>

        {/* User */}
        <div style={{ padding: '12px 14px', borderTop: '1px solid rgba(255,255,255,.08)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 32, height: 32, borderRadius: '50%', background: roleColors[user?.role] + '33', border: `1px solid ${roleColors[user?.role]}55`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700, color: '#fff' }}>{initials}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ color: '#fff', fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayName}</div>
              <div style={{ color: 'rgba(255,255,255,.4)', fontSize: 10 }}>{roleLabel}</div>
            </div>
            <button onClick={handleLogout} style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,.4)', cursor: 'pointer', padding: 4, display: 'flex' }} title="Logout">
              <LogOut size={16} strokeWidth={2} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main */}
      <main className="main-content" style={{ flex: 1, overflow: 'auto', padding: '24px 28px' }}>
        <Outlet />
      </main>

      <HelpGuide />

      {/* Mobile bottom tab bar */}
      {tabItems.length > 0 && (
        <nav className="bottom-tabbar">
          {tabItems.map(item => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `bottom-tab${isActive ? ' active' : ''}`}
              style={({ isActive }) => ({ color: isActive ? roleColor : 'var(--muted)' })}
            >
              {({ isActive }) => (
                <>
                  <item.icon size={20} strokeWidth={isActive ? 2.25 : 1.75} />
                  <span>{item.label}</span>
                </>
              )}
            </NavLink>
          ))}
          {hasMoreTab && (
            <button className="bottom-tab" onClick={() => setSidebarOpen(true)} style={{ color: sidebarOpen ? roleColor : 'var(--muted)' }}>
              <MoreHorizontal size={20} strokeWidth={1.75} />
              <span>More</span>
            </button>
          )}
        </nav>
      )}
    </div>
  )
}
