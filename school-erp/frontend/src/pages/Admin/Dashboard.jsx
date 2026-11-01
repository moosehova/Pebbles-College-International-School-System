import { useState, useEffect, useCallback } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ClipboardList, UserPlus, CreditCard, CheckSquare, Wallet, Megaphone,
  ChevronRight, AlertCircle, AlertTriangle,
} from 'lucide-react'
import api from '../../utils/api'
import { useAuth } from '../../context/AuthContext'
import UpcomingEvents from '../../components/Shared/UpcomingEvents'

// Quick actions — param is appended to the route so receiving pages can
// auto-open the relevant workflow (e.g. Students reads ?action=enrol).
const QUICK_ACTIONS = [
  { label: 'Enrol a new student',  icon: UserPlus,      to: '/admin/students?action=enrol',    desc: 'Add student to the system' },
  { label: 'Record fee payment',   icon: CreditCard,    to: '/admin/fees?action=payment',       desc: 'Mark a student payment' },
  { label: 'Mark attendance',      icon: CheckSquare,   to: '/admin/attendance',                desc: 'Daily attendance report' },
  { label: 'Generate payroll',     icon: Wallet,        to: '/admin/payroll',                   desc: 'Run monthly payroll' },
  { label: 'Process admission',    icon: ClipboardList, to: '/admin/admissions',                desc: 'Review applications' },
  { label: 'Post a notice',        icon: Megaphone,     to: '/admin/notices?action=new',        desc: 'Announce to school' },
]

function getGreeting(firstName) {
  const h = new Date().getHours()
  const time = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
  return firstName ? `${time}, ${firstName}` : time
}

// Format currency as "K 34,000" — never "K 34K" (double-prefix bug is fixed here)
const fmtK = (n) => `K ${(parseFloat(n) || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`

function SectionError({ message, onRetry, retrying }) {
  return (
    <div role="alert" className="state-error">
      <AlertCircle size={16} aria-hidden="true" />
      <span className="state-error-msg">{message}</span>
      <button onClick={onRetry} className="btn btn-ghost btn-sm" disabled={retrying}>
        {retrying ? 'Retrying…' : 'Try again'}
      </button>
    </div>
  )
}

export default function AdminDashboard() {
  const { user } = useAuth()
  const navigate = useNavigate()

  // Stats fetch state — four distinct values; never substitute zeros on failure
  const [stats, setStats]           = useState(null)
  const [statsStatus, setStatsStatus] = useState('loading') // 'loading' | 'loaded' | 'error'
  const [statsRetrying, setStatsRetrying] = useState(false)

  // Active term — fetched separately; undefined = not yet loaded
  const [activeTerm, setActiveTerm] = useState(undefined)

  const loadStats = useCallback(async (isRetry = false) => {
    if (isRetry) setStatsRetrying(true)
    else setStatsStatus('loading')
    try {
      const r = await api.get('/dashboard/admin')
      setStats(r.data)
      setStatsStatus('loaded')
    } catch {
      setStatsStatus('error')
    } finally {
      if (isRetry) setStatsRetrying(false)
    }
  }, [])

  useEffect(() => {
    loadStats()
    // Active term is for display only — failure is silent
    api.get('/classes/terms')
      .then(r => {
        const active = Array.isArray(r.data)
          ? (r.data.find(t => t.is_current) ?? null)
          : null
        setActiveTerm(active)
      })
      .catch(() => setActiveTerm(null))
  }, [loadStats])

  const termLabel = activeTerm?.name ?? null

  const canSeeFinance = ['admin', 'super_admin', 'finance'].includes(user?.role)

  return (
    <div>
      {/* Page header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">{getGreeting(user?.first_name)} 👋</h1>
          <p className="page-subtitle">
            {user?.school_name || 'Pebbles College International School'}
            {activeTerm === undefined
              ? null
              : termLabel
                ? ` — ${termLabel}`
                : (
                  <> — <Link to="/admin/settings/school" style={{ color: 'var(--blue)' }}>
                    No active term configured
                  </Link></>
                )
            }
          </p>
        </div>
      </div>

      {/* Stats error */}
      {statsStatus === 'error' && (
        <SectionError
          message="Couldn't load dashboard statistics."
          onRetry={() => loadStats(true)}
          retrying={statsRetrying}
        />
      )}

      {/* Stats loading */}
      {statsStatus === 'loading' && (
        <div className="loading" aria-busy="true">Loading dashboard…</div>
      )}

      {/* Stats loaded */}
      {statsStatus === 'loaded' && stats && (
        <>
          {/* Pending admissions banner */}
          {stats.pending_admissions > 0 && (
            <div className="alert alert-info mb-4">
              <ClipboardList size={16} strokeWidth={2} style={{ flexShrink: 0 }} aria-hidden="true" />
              <span>
                {stats.pending_admissions} new admission {stats.pending_admissions === 1 ? 'request' : 'requests'} pending review.{' '}
                <Link to="/admin/admissions?status=pending" style={{ color: 'var(--blue)', fontWeight: 600 }}>Review now →</Link>
              </span>
            </div>
          )}

          {/* Stat cards */}
          <div className="stat-grid" aria-live="polite">
            <div className="stat-card">
              <div className="stat-label">Active Students</div>
              <div className="stat-value">
                {(stats.active_students ?? stats.total_students)?.toLocaleString() ?? '—'}
              </div>
              <div className="stat-sub">Currently enrolled</div>
            </div>

            <div className="stat-card">
              {/* Backend returns all active staff; label reflects that */}
              <div className="stat-label">Active Staff</div>
              <div className="stat-value">{stats.total_staff ?? '—'}</div>
              <div className="stat-sub">All departments</div>
            </div>

            {canSeeFinance && (
              <div className="stat-card">
                <div className="stat-label">Fees Collected</div>
                <div className="stat-value">{fmtK(stats.total_collected)}</div>
                <div className="stat-sub stat-down">
                  {fmtK((stats.total_billed || 0) - (stats.total_collected || 0))} outstanding — all time
                </div>
              </div>
            )}

            <div className="stat-card">
              <div className="stat-label">Today's Attendance</div>
              <div className="stat-value">
                {stats.today_attendance_recorded > 0 ? `${stats.today_attendance}%` : '—'}
              </div>
              <div className="stat-sub">
                {stats.today_attendance_recorded === 0
                  ? 'Not yet recorded today'
                  : `${stats.today_attendance}% present today`}
              </div>
            </div>
          </div>

          {/* Needs Attention section */}
          {statsStatus === 'loaded' && (
            <div className="card mb-4">
              <div className="card-header">
                <span className="card-title">Needs Attention</span>
              </div>
              <div className="card-body" style={{ padding: '4px 20px' }}>
                {stats.pending_admissions > 0 ? (
                  <div
                    className="attention-item"
                    role="button"
                    tabIndex={0}
                    onClick={() => navigate('/admin/admissions?status=pending')}
                    onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && navigate('/admin/admissions?status=pending')}
                  >
                    <AlertTriangle size={14} style={{ color: 'var(--amber)', flexShrink: 0 }} aria-hidden="true" />
                    <span>
                      {stats.pending_admissions} admission {stats.pending_admissions === 1 ? 'application' : 'applications'} awaiting review
                    </span>
                    <ChevronRight size={12} style={{ marginLeft: 'auto', color: 'var(--muted)', flexShrink: 0 }} aria-hidden="true" />
                  </div>
                ) : (
                  <p style={{ padding: '12px 0', fontSize: 13, color: 'var(--muted)' }}>
                    No urgent items — school operations look on track.
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="grid-2">
            {/* Fee collection progress */}
            <div className="card mb-4">
              <div className="card-header">
                <span className="card-title">Fee Collection — All Time</span>
                <Link to="/admin/fees" className="btn btn-ghost btn-sm">View all</Link>
              </div>
              <div className="card-body">
                {!stats.fee_by_grade?.length ? (
                  <div style={{ textAlign: 'center', padding: 24, color: 'var(--muted)', fontSize: 13 }}>
                    No fee invoices billed yet
                  </div>
                ) : stats.fee_by_grade.map(g => {
                  const color = g.pct >= 85 ? 'var(--green)' : g.pct >= 60 ? 'var(--blue)' : 'var(--amber)'
                  return (
                    <div key={g.label} style={{ marginBottom: 14 }}>
                      <div className="flex justify-between" style={{ fontSize: 12, marginBottom: 4 }}>
                        <span style={{ color: '#475569' }}>{g.label}</span>
                        <span className="font-semibold">{g.pct}%</span>
                      </div>
                      <div className="progress">
                        <div className="progress-fill" style={{ width: `${g.pct}%`, background: color }} />
                      </div>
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
                  <Link
                    to={a.to}
                    key={a.label}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 12,
                      padding: '10px 0', borderBottom: '1px solid #F1F5F9',
                      textDecoration: 'none', color: 'inherit',
                    }}
                  >
                    <div style={{
                      width: 36, height: 36, borderRadius: 8,
                      background: 'var(--blue-l)', display: 'flex',
                      alignItems: 'center', justifyContent: 'center',
                      flexShrink: 0, color: 'var(--blue)',
                    }}>
                      <a.icon size={17} strokeWidth={2} aria-hidden="true" />
                    </div>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>{a.label}</div>
                      <div style={{ fontSize: 11, color: 'var(--muted)' }}>{a.desc}</div>
                    </div>
                    <ChevronRight size={16} style={{ marginLeft: 'auto', color: 'var(--muted)', flexShrink: 0 }} aria-hidden="true" />
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      <UpcomingEvents limit={3} />
    </div>
  )
}
