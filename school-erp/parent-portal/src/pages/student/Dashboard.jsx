import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import api from '../../utils/api'
import { Clock, BookOpen, Bell } from 'lucide-react'

const DAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']

export default function StudentDashboard() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [attendance, setAttendance] = useState(null)
  const [timetable, setTimetable] = useState([])
  const [notices, setNotices] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!user?.student_id) { setLoading(false); return }

    Promise.all([
      api.get(`/attendance/student/${user.student_id}`, { params: { limit: 30 } }).catch(() => ({ data: [] })),
      user.class_id
        ? api.get(`/timetable/class/${user.class_id}`).catch(() => ({ data: [] }))
        : Promise.resolve({ data: [] }),
      api.get('/notices').catch(() => ({ data: [] })),
    ]).then(([attRes, ttRes, noticeRes]) => {
      const recs = Array.isArray(attRes.data) ? attRes.data : attRes.data?.records || []
      setAttendance(recs)
      setTimetable(Array.isArray(ttRes.data) ? ttRes.data : [])
      setNotices(noticeRes.data.slice(0, 4))
    }).finally(() => setLoading(false))
  }, [user])

  if (loading) return <div className="loading">Loading...</div>
  if (!user?.student_id) return (
    <div className="empty">
      <div className="empty-title">Student record not found</div>
      <p>Contact the school office if your account isn't linked correctly.</p>
    </div>
  )

  const today = DAYS[new Date().getDay()]
  const todaySlots = timetable.filter(s => s.day_of_week === today)

  const total = attendance?.length || 0
  const present = attendance?.filter(a => a.status === 'present').length || 0
  const rate = total > 0 ? Math.round((present / total) * 100) : 0

  return (
    <div className="fade-up">
      <div className="page-header">
        <h1 className="page-title">Hi, {user.first_name || 'Student'} 👋</h1>
        <p className="page-subtitle">{user.class_name || 'No class assigned'}</p>
      </div>

      {/* Stats */}
      <div className="stat-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
        <div className="stat-card">
          <div className="stat-label">Attendance</div>
          <div className="stat-value" style={{ color: rate >= 80 ? 'var(--teal)' : rate >= 60 ? 'var(--amber)' : 'var(--red)' }}>
            {rate}%
          </div>
          <div className="stat-sub">{present}/{total} days</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Today</div>
          <div className="stat-value" style={{ fontSize: 16 }}>{today.slice(0,3)}</div>
          <div className="stat-sub">{todaySlots.length} period{todaySlots.length !== 1 ? 's' : ''}</div>
        </div>
        <div className="stat-card" style={{ cursor: 'pointer' }} onClick={() => navigate('/student/notices')}>
          <div className="stat-label">Notices</div>
          <div className="stat-value">{notices.length}</div>
          <div className="stat-sub">active</div>
        </div>
      </div>

      {/* Today's timetable */}
      {todaySlots.length > 0 && (
        <div className="card mb-4">
          <div className="card-header">
            <span className="card-title">Today — {today}</span>
          </div>
          <div>
            {todaySlots.map((s, i) => (
              <div key={s.id || i} style={{ padding: '10px 16px', borderBottom: i < todaySlots.length - 1 ? '1px solid var(--border)' : 'none', display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{ minWidth: 64, fontSize: 11, color: 'var(--muted)', fontFamily: 'monospace' }}>
                  {s.start_time?.slice(0,5)} – {s.end_time?.slice(0,5)}
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{s.subject_name || s.subject_code}</div>
                  {s.teacher_name && <div style={{ fontSize: 11, color: 'var(--muted)' }}>{s.teacher_name}</div>}
                </div>
                {s.room && <span className="badge badge-gray">{s.room}</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Quick actions */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 16 }}>
        <button className="card" style={{ padding: 16, border: 'none', cursor: 'pointer', textAlign: 'left' }} onClick={() => navigate('/student/attendance')}>
          <Clock size={20} strokeWidth={1.75} style={{ color: 'var(--teal)', marginBottom: 8 }} />
          <div style={{ fontWeight: 600 }}>Attendance</div>
          <div style={{ fontSize: 11, color: 'var(--muted)' }}>View history</div>
        </button>
        <button className="card" style={{ padding: 16, border: 'none', cursor: 'pointer', textAlign: 'left' }} onClick={() => navigate('/student/results')}>
          <BookOpen size={20} strokeWidth={1.75} style={{ color: 'var(--teal)', marginBottom: 8 }} />
          <div style={{ fontWeight: 600 }}>Results</div>
          <div style={{ fontSize: 11, color: 'var(--muted)' }}>Grades & report</div>
        </button>
      </div>

      {/* Notices */}
      {notices.length > 0 && (
        <div className="card">
          <div className="card-header">
            <span className="card-title">Notices</span>
            <button className="btn btn-ghost btn-sm" onClick={() => navigate('/student/notices')}>See all</button>
          </div>
          {notices.map(n => (
            <div key={n.id} className={`priority-${n.priority}`} style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)' }}>
              <div style={{ fontWeight: 600, fontSize: 13 }}>{n.title}</div>
              <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
                {n.body?.substring(0, 80)}{n.body?.length > 80 ? '…' : ''}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
