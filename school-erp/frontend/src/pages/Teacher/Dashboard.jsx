import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { CheckSquare, Award, ChevronRight } from 'lucide-react'
import StaffCheckIn from '../../components/Shared/StaffCheckIn'
import UpcomingEvents from '../../components/Shared/UpcomingEvents'
import api from '../../utils/api'
import { useAuth } from '../../context/AuthContext'

const QUICK_ACTIONS = [
  { label: 'Mark today\'s attendance', icon: CheckSquare, to: '/teacher/attendance', desc: 'Take the register for your class' },
  { label: 'Enter assessment scores', icon: Award, to: '/teacher/grades', desc: 'Record test or exam results' },
]

export default function TeacherDashboard() {
  const { user } = useAuth()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get('/dashboard/teacher').then(r => setData(r.data)).catch(() => setData({})).finally(() => setLoading(false))
  }, [])

  const classNames = (data?.my_classes || []).map(c => c.name).join(', ') || 'No class assigned'
  const gradeColor = (score, max) => {
    const pct = max ? (score / max) * 100 : 0
    if (pct >= 80) return 'green'
    if (pct >= 60) return 'blue'
    if (pct >= 50) return 'amber'
    return 'red'
  }
  const gradeLabel = (score, max) => {
    const pct = max ? (score / max) * 100 : 0
    if (pct >= 80) return 'A'
    if (pct >= 70) return 'B'
    if (pct >= 60) return 'C'
    if (pct >= 50) return 'D'
    return 'F'
  }

  return (
    <div>
      <div className="page-header"><h1 className="page-title">Teacher Dashboard</h1><p className="page-subtitle">Welcome, {data?.teacher_name || user?.email} — {classNames}</p></div>
      <StaffCheckIn />
      <div className="stat-grid">
        <div className="stat-card"><div className="stat-label">My Students</div><div className="stat-value">{loading ? '—' : data?.my_students_count ?? 0}</div></div>
        <div className="stat-card"><div className="stat-label">Present Today</div><div className="stat-value" style={{ color:'var(--green)' }}>{loading ? '—' : data?.present_today ?? 0}</div><div className="stat-sub stat-down">{loading ? '' : `${data?.absent_today ?? 0} absent`}</div></div>
        <div className="stat-card"><div className="stat-label">Assessments Pending</div><div className="stat-value" style={{ color:'var(--amber)' }}>{loading ? '—' : data?.pending_assessments ?? 0}</div></div>
        <div className="stat-card"><div className="stat-label">My Classes</div><div className="stat-value">{loading ? '—' : (data?.my_classes?.length ?? 0)}</div></div>
      </div>
      <div className="grid-2">
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Quick Actions</span></div>
          <div className="card-body">
            {QUICK_ACTIONS.map(a => (
              <Link to={a.to} key={a.label} style={{ display:'flex', alignItems:'center', gap:12, padding:'12px 0', borderBottom:'1px solid #F1F5F9', textDecoration:'none', color:'inherit' }}>
                <div style={{ width:40, height:40, borderRadius:8, background:'var(--blue-l)', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0, color: 'var(--blue)' }}><a.icon size={18} strokeWidth={2} /></div>
                <div><div style={{ fontSize:13, fontWeight:600, color:'var(--ink)' }}>{a.label}</div><div style={{ fontSize:11, color:'var(--muted)' }}>{a.desc}</div></div>
                <ChevronRight size={16} style={{ marginLeft:'auto', color:'var(--muted)', flexShrink: 0 }} />
              </Link>
            ))}
          </div>
        </div>
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Recently Graded</span></div>
          <div className="card-body" style={{ padding:0 }}>
            <div className="table-wrap">
            <table>
              <thead><tr><th>Student</th><th>Assessment</th><th>Score</th><th>Grade</th></tr></thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={4} style={{ textAlign: 'center', padding: 24, color: 'var(--muted)' }}>Loading...</td></tr>
                ) : !data?.recent_grades?.length ? (
                  <tr><td colSpan={4} style={{ textAlign: 'center', padding: 24, color: 'var(--muted)' }}>No grades entered yet</td></tr>
                ) : data.recent_grades.map((g, i) => (
                  <tr key={i}>
                    <td style={{ fontWeight: 500 }}>{g.first_name} {g.last_name}</td>
                    <td style={{ fontSize: 12, color: 'var(--muted)' }}>{g.title}</td>
                    <td>{g.score}/{g.max_score}</td>
                    <td><span className={`badge badge-${gradeColor(g.score, g.max_score)}`}>{gradeLabel(g.score, g.max_score)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      </div>

      <UpcomingEvents limit={3} />
    </div>
  )
}
