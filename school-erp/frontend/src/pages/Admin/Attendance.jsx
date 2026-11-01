import { useState, useEffect } from 'react'
import { AlertCircle } from 'lucide-react'
import api from '../../utils/api'

export default function Attendance() {
  const [date, setDate] = useState(new Date().toISOString().split('T')[0])
  const [report, setReport] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)

  const load = (d) => {
    setLoading(true)
    setLoadError(false)
    api.get('/attendance/daily-report', { params: { date: d } })
      .then(r => { setReport(r.data.classes || []); setLoadError(false) })
      .catch(() => { setLoadError(true) })
      .finally(() => setLoading(false))
  }

  useEffect(() => { load(date) }, [date])

  // Only derive totals from real loaded data; never show zeros on error
  const total = loadError
    ? null
    : report.reduce(
        (a, c) => ({
          present: a.present + parseInt(c.present || 0),
          absent: a.absent + parseInt(c.absent || 0),
          total: a.total + parseInt(c.total || 0),
        }),
        { present: 0, absent: 0, total: 0 }
      )
  const rate = total?.total ? Math.round((total.present / total.total) * 1000) / 10 : 0

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div>
          <h1 className="page-title">Attendance</h1>
          <p className="page-subtitle">Daily attendance overview</p>
        </div>
        <input
          className="form-control"
          type="date"
          value={date}
          onChange={e => setDate(e.target.value)}
          style={{ minWidth: 120 }}
          aria-label="Select date"
        />
      </div>

      {loadError && (
        <div role="alert" className="state-error mb-4">
          <AlertCircle size={16} aria-hidden="true" />
          <span className="state-error-msg">Couldn't load attendance data.</span>
          <button onClick={() => load(date)} className="btn btn-ghost btn-sm">Try again</button>
        </div>
      )}

      {!loadError && (
        <div className="stat-grid" aria-live="polite" aria-busy={loading}>
          <div className="stat-card"><div className="stat-label">Total Students</div><div className="stat-value">{loading ? '—' : total.total}</div></div>
          <div className="stat-card"><div className="stat-label">Present Today</div><div className="stat-value" style={{ color: 'var(--green)' }}>{loading ? '—' : total.present}</div></div>
          <div className="stat-card"><div className="stat-label">Absent Today</div><div className="stat-value" style={{ color: 'var(--red)' }}>{loading ? '—' : total.absent}</div></div>
          <div className="stat-card"><div className="stat-label">School Rate</div><div className="stat-value">{loading ? '—' : `${rate}%`}</div></div>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <span className="card-title">Class-by-Class Report — {new Date(date + 'T00:00:00').toDateString()}</span>
        </div>
        <div className="table-wrap">
          <table style={{ minWidth: 560 }}>
            <thead>
              <tr>
                <th>Class</th><th>Grade</th><th>Total</th><th>Present</th><th>Absent</th><th>Late</th><th>Rate</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }} aria-busy="true">Loading…</td></tr>
              ) : loadError ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>—</td></tr>
              ) : report.length === 0 ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No attendance recorded for this date</td></tr>
              ) : report.map(r => {
                const classRate = r.rate !== null ? parseFloat(r.rate) : 0
                return (
                  <tr key={r.class_name}>
                    <td style={{ fontWeight: 600 }}>{r.class_name}</td>
                    <td>{r.grade}</td>
                    <td>{r.total}</td>
                    <td style={{ color: 'var(--green)', fontWeight: 600 }}>{r.present}</td>
                    <td style={{ color: 'var(--red)' }}>{r.absent}</td>
                    <td style={{ color: 'var(--amber)' }}>{r.late}</td>
                    <td><strong>{r.rate !== null ? `${r.rate}%` : '—'}</strong></td>
                    <td>
                      <span className={`badge ${classRate >= 90 ? 'badge-green' : classRate >= 75 ? 'badge-amber' : 'badge-red'}`}>
                        {classRate >= 90 ? 'Good' : classRate >= 75 ? 'Fair' : 'Poor'}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
