import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { ClipboardList, UserPlus, CreditCard, CheckSquare, Wallet, Megaphone, ChevronRight } from 'lucide-react'
import api from '../../utils/api'
import { useAuth } from '../../context/AuthContext'
import UpcomingEvents from '../../components/Shared/UpcomingEvents'

const QUICK_ACTIONS = [
  { label: 'Enrol a new student', icon: UserPlus, to: '/admin/students', desc: 'Add student to the system' },
  { label: 'Record fee payment', icon: CreditCard, to: '/admin/fees', desc: 'Mark a student payment' },
  { label: 'Mark attendance', icon: CheckSquare, to: '/admin/attendance', desc: 'Daily attendance report' },
  { label: 'Generate payroll', icon: Wallet, to: '/admin/payroll', desc: 'Run monthly payroll' },
  { label: 'Process admission', icon: ClipboardList, to: '/admin/admissions', desc: 'Review applications' },
  { label: 'Post a notice', icon: Megaphone, to: '/admin/notices', desc: 'Announce to school' },
]

function getGreeting(firstName) {
  const h = new Date().getHours()
  const time = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
  return firstName ? `${time}, ${firstName}` : time
}

export default function AdminDashboard() {
  const { user } = useAuth()
  const [stats, setStats] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get('/dashboard/admin').then(r => setStats(r.data)).catch(() => {
      setStats({ total_students: 0, active_students: 0, total_staff: 0, total_billed: 0, total_collected: 0, fee_by_grade: [], today_attendance: 0, recent_notices: 0, pending_admissions: 0 })
    }).finally(() => setLoading(false))
  }, [])

  const fmtK = (n) => n >= 1000 ? `K ${(n/1000).toFixed(0)}K` : `K ${n}`

  if (loading) return <div className="loading">Loading dashboard...</div>

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{getGreeting(user?.first_name)} 👋</h1>
          <p className="page-subtitle">{user?.school_name || 'Pebbles College International School'} — Term 2, 2026</p>
        </div>
      </div>

      {stats?.pending_admissions > 0 && (
        <div className="alert alert-info mb-4">
          <ClipboardList size={16} strokeWidth={2} style={{ flexShrink: 0 }} />
          <span>{stats.pending_admissions} new admission {stats.pending_admissions === 1 ? 'request' : 'requests'} pending review. <Link to="/admin/admissions" style={{ color: 'var(--blue)', fontWeight: 600 }}>Review now →</Link></span>
        </div>
      )}

      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-label">Total Students</div>
          <div className="stat-value">{stats?.total_students?.toLocaleString()}</div>
          <div className="stat-sub stat-up">↑ {stats?.active_students} active</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Teaching Staff</div>
          <div className="stat-value">{stats?.total_staff}</div>
          <div className="stat-sub">All departments</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Fees Collected</div>
          <div className="stat-value">{fmtK(stats?.total_collected)}</div>
          <div className="stat-sub stat-down">↓ {fmtK(stats?.total_billed - stats?.total_collected)} outstanding</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Today's Attendance</div>
          <div className="stat-value">{stats?.today_attendance}%</div>
          <div className="stat-sub stat-up">↑ Above average</div>
        </div>
      </div>

      <div className="grid-2">
        {/* Fee collection progress */}
        <div className="card mb-4">
          <div className="card-header">
            <span className="card-title">Fee Collection — This Term</span>
            <Link to="/admin/fees" className="btn btn-ghost btn-sm">View all</Link>
          </div>
          <div className="card-body">
            {!stats?.fee_by_grade?.length ? (
              <div style={{ textAlign: 'center', padding: 24, color: 'var(--muted)', fontSize: 13 }}>No fee invoices billed yet</div>
            ) : stats.fee_by_grade.map(g => {
              const color = g.pct >= 85 ? 'var(--green)' : g.pct >= 60 ? 'var(--blue)' : 'var(--amber)'
              return (
                <div key={g.label} style={{ marginBottom: 14 }}>
                  <div className="flex justify-between" style={{ fontSize: 12, marginBottom: 4 }}>
                    <span style={{ color: '#475569' }}>{g.label}</span>
                    <span className="font-semibold">{g.pct}%</span>
                  </div>
                  <div className="progress"><div className="progress-fill" style={{ width: `${g.pct}%`, background: color }} /></div>
                </div>
              )
            })}
          </div>
        </div>

        {/* Quick actions */}
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Quick Actions</span></div>
          <div className="card-body">
            {QUICK_ACTIONS.map(a => (
              <Link to={a.to} key={a.label} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', borderBottom: '1px solid #F1F5F9', textDecoration: 'none', color: 'inherit' }}>
                <div style={{ width: 36, height: 36, borderRadius: 8, background: 'var(--blue-l)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: 'var(--blue)' }}><a.icon size={17} strokeWidth={2} /></div>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>{a.label}</div>
                  <div style={{ fontSize: 11, color: 'var(--muted)' }}>{a.desc}</div>
                </div>
                <ChevronRight size={16} style={{ marginLeft: 'auto', color: 'var(--muted)', flexShrink: 0 }} />
              </Link>
            ))}
          </div>
        </div>
      </div>

      <UpcomingEvents limit={3} />
    </div>
  )
}
