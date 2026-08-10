import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { GraduationCap, Award, CheckSquare, Calendar } from 'lucide-react'
import api from '../../utils/api'
import useMe from '../../hooks/useMe'
import UpcomingEvents from '../../components/Shared/UpcomingEvents'

export default function StudentDashboard() {
  const { me, loading } = useMe()
  const [attendance, setAttendance] = useState(null)
  const [subjects, setSubjects] = useState([])
  const [notices, setNotices] = useState([])

  useEffect(() => {
    if (!me) return
    api.get(`/students/${me.id}/attendance-summary`).then(r => setAttendance(r.data)).catch(() => {})
    api.get(`/grades/student/${me.id}`).then(r => setSubjects(r.data)).catch(() => {})
  }, [me])

  useEffect(() => {
    api.get('/notices').then(r => setNotices(r.data.filter(n => ['all', 'students'].includes(n.audience)).slice(0, 3))).catch(() => {})
  }, [])

  if (loading) return <div className="loading">Loading...</div>
  if (!me) return <div className="empty"><div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}><GraduationCap size={32} strokeWidth={1.5} /></div><div className="empty-title">No student record linked to your account</div></div>

  const overall = subjects.filter(s => s.average !== null)
  const overallAvg = overall.length ? Math.round(overall.reduce((a, b) => a + b.average, 0) / overall.length * 10) / 10 : null

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Student Portal</h1>
        <p className="page-subtitle">{me.first_name} {me.last_name} — {me.class_name || 'No class'} · {me.student_number}</p>
      </div>

      <div className="stat-grid">
        <div className="stat-card"><div className="stat-label">Attendance</div><div className="stat-value" style={{ color: 'var(--green)' }}>{attendance?.rate ?? '—'}%</div></div>
        <div className="stat-card"><div className="stat-label">Average Score</div><div className="stat-value">{overallAvg !== null ? `${overallAvg}%` : '—'}</div></div>
        <div className="stat-card"><div className="stat-label">Subjects Graded</div><div className="stat-value">{subjects.length}</div></div>
        <div className="stat-card"><div className="stat-label">Present Days</div><div className="stat-value">{attendance?.present ?? '—'}</div></div>
      </div>

      <div className="grid-2">
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Notices</span></div>
          <div className="card-body">
            {notices.length === 0 ? (
              <p className="text-muted text-sm">No recent notices</p>
            ) : notices.map(n => (
              <div key={n.id} style={{ marginBottom: 12 }}>
                <div style={{ fontWeight: 600, fontSize: 13 }}>{n.title}</div>
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>{n.body}</div>
              </div>
            ))}
            <Link to="/student/notices" style={{ fontSize: 12, color: '#1C4ED8' }}>View all notices →</Link>
          </div>
        </div>

        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Quick links</span></div>
          <div className="card-body flex gap-2" style={{ flexWrap: 'wrap' }}>
            <Link to="/student/grades" className="btn btn-secondary btn-sm"><Award size={14} strokeWidth={2} /> Grades</Link>
            <Link to="/student/attendance" className="btn btn-secondary btn-sm"><CheckSquare size={14} strokeWidth={2} /> Attendance</Link>
            <Link to="/student/timetable" className="btn btn-secondary btn-sm"><Calendar size={14} strokeWidth={2} /> Timetable</Link>
          </div>
        </div>
      </div>

      <UpcomingEvents />
    </div>
  )
}
