import { useState, useEffect } from 'react'
import api from '../../utils/api'

export default function Attendance() {
  const [date, setDate] = useState(new Date().toISOString().split('T')[0])
  const [report, setReport] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    api.get('/attendance/daily-report', { params: { date } })
      .then(r => setReport(r.data.classes || []))
      .catch(() => setReport([]))
      .finally(() => setLoading(false))
  }, [date])

  const total = report.reduce((a,c)=>({present:a.present+parseInt(c.present||0),absent:a.absent+parseInt(c.absent||0),total:a.total+parseInt(c.total||0)}),{present:0,absent:0,total:0})
  const rate = total.total ? Math.round(total.present/total.total*1000)/10 : 0

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div><h1 className="page-title">Attendance</h1><p className="page-subtitle">Daily attendance overview</p></div>
        <input className="form-control" type="date" value={date} onChange={e=>setDate(e.target.value)} style={{ minWidth: 120 }} />
      </div>
      <div className="stat-grid">
        <div className="stat-card"><div className="stat-label">Total Students</div><div className="stat-value">{total.total}</div></div>
        <div className="stat-card"><div className="stat-label">Present Today</div><div className="stat-value" style={{ color:'var(--green)' }}>{total.present}</div></div>
        <div className="stat-card"><div className="stat-label">Absent Today</div><div className="stat-value" style={{ color:'var(--red)' }}>{total.absent}</div></div>
        <div className="stat-card"><div className="stat-label">School Rate</div><div className="stat-value">{rate}%</div></div>
      </div>
      <div className="card">
        <div className="card-header"><span className="card-title">Class-by-Class Report — {new Date(date).toDateString()}</span></div>
        <div className="table-wrap">
          <table style={{ minWidth: 560 }}>
            <thead><tr><th>Class</th><th>Grade</th><th>Total</th><th>Present</th><th>Absent</th><th>Late</th><th>Rate</th><th>Status</th></tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</td></tr>
              ) : report.length === 0 ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No classes found</td></tr>
              ) : report.map(r => {
                const classRate = r.rate !== null ? parseFloat(r.rate) : 0
                return (
                  <tr key={r.class_name}>
                    <td style={{ fontWeight:600 }}>{r.class_name}</td>
                    <td>{r.grade}</td>
                    <td>{r.total}</td>
                    <td style={{ color:'var(--green)', fontWeight:600 }}>{r.present}</td>
                    <td style={{ color:'var(--red)' }}>{r.absent}</td>
                    <td style={{ color:'var(--amber)' }}>{r.late}</td>
                    <td><strong>{r.rate !== null ? `${r.rate}%` : '—'}</strong></td>
                    <td><span className={`badge ${classRate>=90?'badge-green':classRate>=75?'badge-amber':'badge-red'}`}>{classRate>=90?'Good':classRate>=75?'Fair':'Poor'}</span></td>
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
