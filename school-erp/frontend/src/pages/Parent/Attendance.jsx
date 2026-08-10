import { useState, useEffect } from 'react'
import api from '../../utils/api'
import useChildren from '../../hooks/useChildren'
import ChildPicker from '../../components/Shared/ChildPicker'

const statusBadge = { present: 'badge-green', absent: 'badge-red', late: 'badge-amber', excused: 'badge-blue' }

export default function ParentAttendance() {
  const { children, loading, selectedId, selectedChild, selectChild } = useChildren()
  const [summary, setSummary] = useState(null)
  const [records, setRecords] = useState([])

  useEffect(() => {
    if (!selectedId) return
    api.get(`/students/${selectedId}/attendance-summary`).then(r => setSummary(r.data)).catch(() => setSummary(null))
    api.get(`/attendance/student/${selectedId}`).then(r => setRecords(r.data)).catch(() => setRecords([]))
  }, [selectedId])

  if (loading) return <div className="loading">Loading...</div>

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div>
          <h1 className="page-title">Attendance</h1>
          <p className="page-subtitle">{selectedChild ? `${selectedChild.first_name} ${selectedChild.last_name}` : ''}</p>
        </div>
        <ChildPicker children={children} selectedId={selectedId} onChange={selectChild} />
      </div>

      <div className="stat-grid">
        <div className="stat-card"><div className="stat-label">Attendance Rate</div><div className="stat-value" style={{ color: 'var(--green)' }}>{summary?.rate ?? '—'}%</div></div>
        <div className="stat-card"><div className="stat-label">Present</div><div className="stat-value">{summary?.present ?? '—'}</div></div>
        <div className="stat-card"><div className="stat-label">Absent</div><div className="stat-value" style={{ color: 'var(--red)' }}>{summary?.absent ?? '—'}</div></div>
        <div className="stat-card"><div className="stat-label">Late</div><div className="stat-value" style={{ color: 'var(--amber)' }}>{summary?.late ?? '—'}</div></div>
      </div>

      <div className="card">
        <div className="card-header"><span className="card-title">Attendance History</span></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Date</th><th>Status</th><th>Notes</th></tr></thead>
            <tbody>
              {records.length === 0 ? (
                <tr><td colSpan={3} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No attendance records yet</td></tr>
              ) : records.map(r => (
                <tr key={r.id}>
                  <td style={{ fontSize: 12 }}>{new Date(r.date).toLocaleDateString()}</td>
                  <td><span className={`badge ${statusBadge[r.status] || 'badge-gray'}`} style={{ textTransform: 'capitalize' }}>{r.status}</span></td>
                  <td style={{ fontSize: 12, color: 'var(--muted)' }}>{r.notes || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
