import { useState, useEffect } from 'react'
import { useAuth } from '../../context/AuthContext'
import api from '../../utils/api'
import { Clock } from 'lucide-react'

const STATUS_BADGE = { present: 'badge-green', absent: 'badge-red', late: 'badge-amber', excused: 'badge-gray' }

export default function StudentAttendance() {
  const { user } = useAuth()
  const [records, setRecords] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!user?.student_id) { setLoading(false); return }
    api.get(`/attendance/student/${user.student_id}`)
      .then(r => setRecords(Array.isArray(r.data) ? r.data : r.data?.records || []))
      .catch(() => setRecords([]))
      .finally(() => setLoading(false))
  }, [user])

  const total = records.length
  const present = records.filter(r => r.status === 'present').length
  const absent = records.filter(r => r.status === 'absent').length
  const late = records.filter(r => r.status === 'late').length
  const rate = total > 0 ? Math.round((present / total) * 100) : 0

  if (loading) return <div className="loading">Loading...</div>

  return (
    <div className="fade-up">
      <div className="page-header">
        <h1 className="page-title">Attendance</h1>
      </div>

      <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
        <div className="stat-card">
          <div className="stat-label">Rate</div>
          <div className="stat-value" style={{ color: rate >= 80 ? 'var(--teal)' : rate >= 60 ? 'var(--amber)' : 'var(--red)', fontSize: 18 }}>{rate}%</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Present</div>
          <div className="stat-value" style={{ color: 'var(--teal)', fontSize: 18 }}>{present}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Absent</div>
          <div className="stat-value" style={{ color: 'var(--red)', fontSize: 18 }}>{absent}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Late</div>
          <div className="stat-value" style={{ color: 'var(--amber)', fontSize: 18 }}>{late}</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="card-title">Record</span></div>
        {records.length === 0 ? (
          <div className="card-body">
            <Clock size={28} strokeWidth={1.5} style={{ color: 'var(--muted)', display: 'block', margin: '0 auto 8px' }} />
            <p className="text-muted text-sm text-center">No attendance records yet.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Date</th><th>Status</th><th>Notes</th></tr>
              </thead>
              <tbody>
                {records.map(r => (
                  <tr key={r.id}>
                    <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{new Date(r.date).toLocaleDateString()}</td>
                    <td>
                      <span className={`badge ${STATUS_BADGE[r.status] || 'badge-gray'}`} style={{ textTransform: 'capitalize' }}>
                        {r.status}
                      </span>
                    </td>
                    <td style={{ color: 'var(--muted)', fontSize: 12 }}>{r.notes || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
