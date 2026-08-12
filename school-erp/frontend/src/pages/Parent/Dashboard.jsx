import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { Users, Award, CheckSquare, CreditCard, Bus } from 'lucide-react'
import api from '../../utils/api'
import useChildren from '../../hooks/useChildren'
import ChildPicker from '../../components/Shared/ChildPicker'
import UpcomingEvents from '../../components/Shared/UpcomingEvents'

export default function ParentDashboard() {
  const { children, loading, selectedId, selectedChild, selectChild } = useChildren()
  const [summary, setSummary] = useState({ attendance: null, fees: null, notices: [] })

  useEffect(() => {
    if (!selectedId) return
    api.get(`/students/${selectedId}/attendance-summary`).then(r => setSummary(s => ({ ...s, attendance: r.data }))).catch(() => {})
    api.get(`/fees/student/${selectedId}`).then(r => setSummary(s => ({ ...s, fees: r.data }))).catch(() => {})
  }, [selectedId])

  useEffect(() => {
    api.get('/notices').then(r => setSummary(s => ({ ...s, notices: r.data.filter(n => ['all', 'parents'].includes(n.audience)).slice(0, 3) }))).catch(() => {})
  }, [])

  const balance = summary.fees?.invoices?.reduce((sum, inv) => sum + (parseFloat(inv.amount_due) - parseFloat(inv.amount_paid)), 0) || 0

  if (loading) return <div className="loading">Loading...</div>

  if (children.length === 0) {
    return (
      <div className="empty">
        <div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}><Users size={32} strokeWidth={1.5} /></div>
        <div className="empty-title">No children linked to your account</div>
        <p className="text-muted text-sm">Contact the school office to link your account to your child's record.</p>
      </div>
    )
  }

  return (
    <div>
      <div className="page-header flex justify-between items-center" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h1 className="page-title">Parent Dashboard</h1>
          <p className="page-subtitle">Monitoring: {selectedChild ? `${selectedChild.first_name} ${selectedChild.last_name}` : '—'}</p>
        </div>
        <ChildPicker children={children} selectedId={selectedId} onChange={selectChild} />
      </div>

      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-label">Attendance Rate</div>
          <div className="stat-value" style={{ color: 'var(--green)' }}>{summary.attendance?.rate ?? '—'}%</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Fee Balance</div>
          <div className="stat-value" style={{ color: balance > 0 ? 'var(--red)' : 'var(--green)' }}>K {balance.toLocaleString()}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Present Days</div>
          <div className="stat-value">{summary.attendance?.present ?? '—'}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Absent Days</div>
          <div className="stat-value" style={{ color: 'var(--red)' }}>{summary.attendance?.absent ?? '—'}</div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Notices</span></div>
          <div className="card-body">
            {summary.notices.length === 0 ? (
              <p className="text-muted text-sm">No recent notices</p>
            ) : summary.notices.map(n => (
              <div key={n.id} style={{ marginBottom: 12 }}>
                <div style={{ fontWeight: 600, fontSize: 13 }}>{n.title}</div>
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>{n.body}</div>
              </div>
            ))}
            <Link to="/parent/notices" style={{ fontSize: 12, color: '#1C4ED8' }}>View all notices →</Link>
          </div>
        </div>

        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Quick links</span></div>
          <div className="card-body flex gap-2" style={{ flexWrap: 'wrap' }}>
            <Link to="/parent/grades" className="btn btn-secondary btn-sm"><Award size={14} strokeWidth={2} /> Grades</Link>
            <Link to="/parent/attendance" className="btn btn-secondary btn-sm"><CheckSquare size={14} strokeWidth={2} /> Attendance</Link>
            <Link to="/parent/fees" className="btn btn-secondary btn-sm"><CreditCard size={14} strokeWidth={2} /> Fees</Link>
            <Link to="/parent/transport" className="btn btn-secondary btn-sm"><Bus size={14} strokeWidth={2} /> Transport</Link>
          </div>
        </div>
      </div>

      <UpcomingEvents />
    </div>
  )
}
