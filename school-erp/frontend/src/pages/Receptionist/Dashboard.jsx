import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { ClipboardList, Users, Megaphone, CheckSquare, ChevronRight } from 'lucide-react'
import api from '../../utils/api'
import { useAuth } from '../../context/AuthContext'

const PRIORITY_COLOR = { urgent: 'var(--red)', high: 'var(--amber)', normal: 'var(--blue)', low: 'var(--muted)' }

export default function ReceptionistDashboard() {
  const { user } = useAuth()
  const [stats, setStats] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get('/dashboard/admin-officer')
      .then(r => setStats(r.data))
      .catch(() => setStats(null))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="loading">Loading dashboard...</div>

  const admissions = stats?.admissions || {}
  const pending = admissions.pending || 0

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Reception Dashboard</h1>
        <p className="page-subtitle">
          {user?.school_name || 'Pebbles College'} — welcome back
        </p>
      </div>

      {pending > 0 && (
        <div className="alert alert-info mb-4">
          <ClipboardList size={16} strokeWidth={2} style={{ flexShrink: 0 }} />
          <span>
            {pending} admission {pending === 1 ? 'application' : 'applications'} waiting for review.{' '}
            <Link to="/admin-officer/admissions" style={{ color: 'var(--blue)', fontWeight: 600 }}>Review now →</Link>
          </span>
        </div>
      )}

      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-label">Total Students</div>
          <div className="stat-value">{stats?.total_students ?? '—'}</div>
          <div className="stat-sub">Currently enrolled</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Today's Attendance</div>
          <div className="stat-value">{stats?.today_attendance ?? '—'}%</div>
          <div className="stat-sub">Present rate</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Pending Admissions</div>
          <div className="stat-value" style={{ color: pending > 0 ? 'var(--amber)' : 'inherit' }}>{pending}</div>
          <div className="stat-sub">{admissions.approved || 0} approved · {admissions.rejected || 0} rejected</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Waitlisted</div>
          <div className="stat-value">{admissions.waitlisted || 0}</div>
          <div className="stat-sub">Awaiting placement</div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card mb-4">
          <div className="card-header">
            <span className="card-title">Recent Applications</span>
            <Link to="/admin-officer/admissions" className="btn btn-ghost btn-sm">View all</Link>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Applicant</th><th>Grade</th><th>Parent</th><th>Status</th></tr>
              </thead>
              <tbody>
                {!stats?.recent_admissions?.length ? (
                  <tr><td colSpan={4} style={{ textAlign: 'center', padding: 24, color: 'var(--muted)' }}>No applications yet</td></tr>
                ) : stats.recent_admissions.map((a, i) => (
                  <tr key={i}>
                    <td style={{ fontWeight: 600 }}>{a.first_name} {a.last_name}</td>
                    <td style={{ fontSize: 12, color: 'var(--muted)' }}>{a.grade_applied}</td>
                    <td style={{ fontSize: 12 }}>{a.parent_name}</td>
                    <td>
                      <span className={`badge ${a.status === 'approved' ? 'badge-green' : a.status === 'rejected' ? 'badge-red' : a.status === 'waitlisted' ? 'badge-purple' : 'badge-amber'}`}
                        style={{ textTransform: 'capitalize' }}>{a.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card mb-4">
          <div className="card-header">
            <span className="card-title">Recent Notices</span>
            <Link to="/admin-officer/notices" className="btn btn-ghost btn-sm">View all</Link>
          </div>
          <div className="card-body">
            {!stats?.recent_notices?.length ? (
              <p style={{ color: 'var(--muted)', fontSize: 13 }}>No notices posted yet</p>
            ) : stats.recent_notices.map(n => (
              <div key={n.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '9px 0', borderBottom: '1px solid #F1F5F9' }}>
                <div style={{ width: 8, height: 8, borderRadius: '50%', background: PRIORITY_COLOR[n.priority] || 'var(--muted)', marginTop: 5, flexShrink: 0 }} />
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>{n.title}</div>
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
                    {new Date(n.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div style={{ padding: '12px 20px', borderTop: '1px solid var(--border)' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {[
                { label: 'Process Admission', icon: ClipboardList, to: '/admin-officer/admissions' },
                { label: 'Look Up Student', icon: Users, to: '/admin-officer/students' },
                { label: 'Post Notice', icon: Megaphone, to: '/admin-officer/notices' },
                { label: 'Attendance', icon: CheckSquare, to: '/admin-officer/students' },
              ].map(a => (
                <Link key={a.label} to={a.to}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 8, background: 'var(--bg)', textDecoration: 'none', color: 'var(--ink)', fontSize: 12, fontWeight: 600 }}>
                  <a.icon size={14} strokeWidth={2} style={{ color: 'var(--blue)', flexShrink: 0 }} />
                  {a.label}
                  <ChevronRight size={12} style={{ marginLeft: 'auto', color: 'var(--muted)' }} />
                </Link>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
