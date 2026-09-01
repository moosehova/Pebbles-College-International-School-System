import { useState, useEffect } from 'react'
import { ShieldAlert } from 'lucide-react'
import api from '../../utils/api'

const ACTION_BADGE = {
  create: 'badge-green', update: 'badge-blue', archive: 'badge-amber', restore: 'badge-green',
  approve: 'badge-green', rejected: 'badge-red', generate: 'badge-blue',
}

export default function AuditLog() {
  const [logs, setLogs] = useState([])
  const [loading, setLoading] = useState(true)
  const [entityType, setEntityType] = useState('')

  useEffect(() => {
    setLoading(true)
    api.get('/audit-logs', { params: { entity_type: entityType || undefined } })
      .then(r => setLogs(r.data)).catch(() => setLogs([])).finally(() => setLoading(false))
  }, [entityType])

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Audit Log</h1>
        <p className="page-subtitle">Who changed what, and when — students, fees, grades, payroll and admissions</p>
      </div>

      <div className="flex gap-2 mb-4">
        <select className="form-control" style={{ maxWidth: 220 }} value={entityType} onChange={e => setEntityType(e.target.value)}>
          <option value="">All record types</option>
          <option value="student">Students</option>
          <option value="fee_payment">Fee Payments</option>
          <option value="assessment_scores">Grades</option>
          <option value="payroll_run">Payroll</option>
          <option value="admission">Admissions</option>
        </select>
      </div>

      <div className="card">
        <div className="table-wrap">
          <table style={{ minWidth: 520 }}>
            <thead><tr><th>When</th><th>User</th><th>Action</th><th>Record</th><th>Details</th></tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={5} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</td></tr>
              ) : logs.length === 0 ? (
                <tr><td colSpan={5} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>
                  <ShieldAlert size={18} strokeWidth={1.5} style={{ marginBottom: 6 }} /><br />No audit events yet
                </td></tr>
              ) : logs.map(l => (
                <tr key={l.id}>
                  <td style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{new Date(l.created_at).toLocaleString()}</td>
                  <td style={{ fontSize: 12 }}>{l.user_email || '—'}</td>
                  <td><span className={`badge ${ACTION_BADGE[l.action] || 'badge-gray'}`}>{l.action}</span></td>
                  <td style={{ fontSize: 12 }}><span style={{ textTransform: 'capitalize' }}>{l.entity_type.replace('_', ' ')}</span> — {l.entity_label || l.entity_id}</td>
                  <td style={{ fontSize: 11, color: 'var(--muted)', maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {l.after_data ? JSON.stringify(l.after_data) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
