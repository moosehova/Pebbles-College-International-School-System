import { useState, useEffect } from 'react'
import api from '../../utils/api'
import { Clock, BookOpen, ClipboardList, Calendar, CheckCircle, XCircle, AlertCircle } from 'lucide-react'

const TABS = [
  { key: 'attendance', label: 'Attendance', icon: Clock },
  { key: 'grades', label: 'Grades', icon: BookOpen },
  { key: 'homework', label: 'Homework', icon: ClipboardList },
  { key: 'timetable', label: 'Timetable', icon: Calendar },
]

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']
const STATUS_COLOR = { present: 'var(--teal)', absent: 'var(--red)', late: 'var(--amber)', excused: 'var(--muted)' }
const STATUS_ICON = { present: CheckCircle, absent: XCircle, late: AlertCircle, excused: CheckCircle }

function AttendanceTab({ studentId }) {
  const [records, setRecords] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    api.get(`/attendance/student/${studentId}`)
      .then(r => setRecords(Array.isArray(r.data) ? r.data : r.data?.records || []))
      .catch(() => setRecords([]))
      .finally(() => setLoading(false))
  }, [studentId])

  if (loading) return <p className="text-muted text-sm" style={{ padding: 16 }}>Loading...</p>

  const total = records.length
  const present = records.filter(r => r.status === 'present').length
  const absent = records.filter(r => r.status === 'absent').length
  const late = records.filter(r => r.status === 'late').length
  const rate = total > 0 ? Math.round((present / total) * 100) : null

  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(80px, 1fr))', gap: 8, marginBottom: 14 }}>
        {[
          { label: 'Rate', value: rate !== null ? `${rate}%` : '—', color: rate >= 80 ? 'var(--teal)' : rate >= 60 ? 'var(--amber)' : 'var(--red)' },
          { label: 'Present', value: present, color: 'var(--teal)' },
          { label: 'Absent', value: absent, color: 'var(--red)' },
          { label: 'Late', value: late, color: 'var(--amber)' },
        ].map(s => (
          <div key={s.label} className="stat-card" style={{ padding: '10px 8px' }}>
            <div className="stat-label" style={{ fontSize: 10 }}>{s.label}</div>
            <div style={{ fontWeight: 700, fontSize: 16, color: s.color }}>{s.value}</div>
          </div>
        ))}
      </div>
      {records.length === 0 ? (
        <p className="text-muted text-sm text-center" style={{ padding: 24 }}>No attendance records yet.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Date</th><th>Status</th><th>Notes</th></tr></thead>
            <tbody>
              {records.slice(0, 50).map(r => {
                const Icon = STATUS_ICON[r.status] || CheckCircle
                return (
                  <tr key={r.id}>
                    <td style={{ fontSize: 12, fontFamily: 'monospace' }}>{new Date(r.date).toLocaleDateString()}</td>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 600, color: STATUS_COLOR[r.status] || 'var(--muted)', textTransform: 'capitalize' }}>
                        <Icon size={12} strokeWidth={2.5} />{r.status}
                      </span>
                    </td>
                    <td style={{ fontSize: 12, color: 'var(--muted)' }}>{r.notes || '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function GradesTab({ studentId }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    api.get(`/grades/student/${studentId}`)
      .then(r => setData(r.data))
      .catch(() => setData(null))
      .finally(() => setLoading(false))
  }, [studentId])

  if (loading) return <p className="text-muted text-sm" style={{ padding: 16 }}>Loading...</p>

  const grades = data?.grades || []
  const avg = grades.length > 0
    ? Math.round(grades.reduce((s, g) => s + parseFloat(g.score || 0), 0) / grades.length)
    : null

  if (grades.length === 0) return <p className="text-muted text-sm text-center" style={{ padding: 24 }}>No results yet.</p>

  return (
    <div>
      {avg !== null && (
        <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 13, color: 'var(--muted)' }}>Overall average</span>
          <span style={{ fontWeight: 700, fontSize: 18, color: avg >= 70 ? 'var(--teal)' : avg >= 50 ? 'var(--amber)' : 'var(--red)' }}>{avg}%</span>
        </div>
      )}
      <div className="table-wrap">
        <table>
          <thead><tr><th>Subject</th><th>Assessment</th><th>Score</th><th>Grade</th></tr></thead>
          <tbody>
            {grades.map((g, i) => {
              const pct = g.max_score > 0 ? Math.round((g.score / g.max_score) * 100) : null
              const letter = pct >= 90 ? 'A+' : pct >= 80 ? 'A' : pct >= 70 ? 'B' : pct >= 60 ? 'C' : pct >= 50 ? 'D' : 'F'
              const color = pct >= 70 ? 'var(--teal)' : pct >= 50 ? 'var(--amber)' : 'var(--red)'
              return (
                <tr key={g.id || i}>
                  <td style={{ fontWeight: 500, fontSize: 13 }}>{g.subject_name || '—'}</td>
                  <td style={{ color: 'var(--muted)', fontSize: 12 }}>{g.assessment_title || g.title || '—'}</td>
                  <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{g.score}/{g.max_score}</td>
                  <td>{pct !== null && <span style={{ fontWeight: 700, color, fontSize: 13 }}>{letter}</span>}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function HomeworkTab({ studentId }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    api.get(`/homework/for-student/${studentId}`)
      .then(r => setItems(Array.isArray(r.data) ? r.data : []))
      .catch(() => setItems([]))
      .finally(() => setLoading(false))
  }, [studentId])

  if (loading) return <p className="text-muted text-sm" style={{ padding: 16 }}>Loading...</p>
  if (items.length === 0) return <p className="text-muted text-sm text-center" style={{ padding: 24 }}>No homework assigned yet.</p>

  const overdue = items.filter(h => h.due_date && new Date(h.due_date) < new Date() && h.submission_status !== 'submitted')
  const upcoming = items.filter(h => !overdue.includes(h))

  return (
    <div>
      {overdue.length > 0 && (
        <div style={{ padding: '8px 14px', background: '#FEF2F2', borderBottom: '1px solid #FECACA', fontSize: 12, color: '#B91C1C', fontWeight: 600 }}>
          {overdue.length} overdue item{overdue.length > 1 ? 's' : ''}
        </div>
      )}
      {items.map(h => {
        const isOverdue = h.due_date && new Date(h.due_date) < new Date() && h.submission_status !== 'submitted'
        const submitted = h.submission_status === 'submitted' || h.submission_status === 'graded'
        return (
          <div key={h.id} style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 600, fontSize: 13 }}>{h.title}</div>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
                  {h.subject_name} · {h.teacher_name}
                </div>
                {h.description && (
                  <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4, lineHeight: 1.4 }}>
                    {h.description.substring(0, 120)}{h.description.length > 120 ? '…' : ''}
                  </div>
                )}
                {h.teacher_comment && (
                  <div style={{ fontSize: 12, color: 'var(--teal)', marginTop: 4, fontStyle: 'italic' }}>
                    Teacher: "{h.teacher_comment}"
                  </div>
                )}
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                {submitted ? (
                  <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--teal)', background: '#F0FDF4', padding: '2px 8px', borderRadius: 12 }}>Submitted</span>
                ) : isOverdue ? (
                  <span style={{ fontSize: 11, fontWeight: 700, color: '#B91C1C', background: '#FEF2F2', padding: '2px 8px', borderRadius: 12 }}>Overdue</span>
                ) : (
                  <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--amber)', background: '#FFFBEB', padding: '2px 8px', borderRadius: 12 }}>Pending</span>
                )}
                {h.due_date && (
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                    Due {new Date(h.due_date).toLocaleDateString()}
                  </div>
                )}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function TimetableTab({ classId }) {
  const [slots, setSlots] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!classId) { setLoading(false); return }
    setLoading(true)
    api.get(`/timetable/class/${classId}`)
      .then(r => setSlots(Array.isArray(r.data) ? r.data : []))
      .catch(() => setSlots([]))
      .finally(() => setLoading(false))
  }, [classId])

  if (!classId) return <p className="text-muted text-sm text-center" style={{ padding: 24 }}>No class assigned yet.</p>
  if (loading) return <p className="text-muted text-sm" style={{ padding: 16 }}>Loading...</p>
  if (slots.length === 0) return <p className="text-muted text-sm text-center" style={{ padding: 24 }}>No timetable set yet.</p>

  const byDay = DAYS.map(day => ({
    day,
    slots: slots.filter(s => s.day_of_week === day).sort((a, b) => a.start_time.localeCompare(b.start_time)),
  })).filter(d => d.slots.length > 0)

  return (
    <div>
      {byDay.map(({ day, slots }) => (
        <div key={day}>
          <div style={{ padding: '8px 16px', background: 'var(--bg)', borderBottom: '1px solid var(--border)', fontWeight: 700, fontSize: 12, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            {day}
          </div>
          {slots.map(s => (
            <div key={s.id} style={{ padding: '10px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ fontSize: 11, fontFamily: 'monospace', color: 'var(--muted)', width: 90, flexShrink: 0 }}>
                {s.start_time?.slice(0, 5)} – {s.end_time?.slice(0, 5)}
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 600, fontSize: 13 }}>{s.subject_name}</div>
                {s.teacher_name && <div style={{ fontSize: 12, color: 'var(--muted)' }}>{s.teacher_name}{s.room ? ` · ${s.room}` : ''}</div>}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

export default function ParentChildren() {
  const [children, setChildren] = useState([])
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState(null)
  const [activeTab, setActiveTab] = useState('attendance')

  useEffect(() => {
    api.get('/fees/family')
      .then(r => {
        const kids = r.data.children || []
        setChildren(kids)
        if (kids.length > 0) setSelectedId(kids[0].student_id)
      })
      .catch(() => setChildren([]))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="loading">Loading...</div>

  const child = children.find(c => c.student_id === selectedId)

  return (
    <div className="fade-up">
      <div className="page-header">
        <h1 className="page-title">My Children</h1>
        <p className="page-subtitle">Attendance, grades, homework & timetable</p>
      </div>

      {children.length === 0 ? (
        <div className="empty">
          <div className="empty-title">No children linked</div>
          <p>Contact the school office to link your children to your account.</p>
        </div>
      ) : (
        <>
          {/* Child selector */}
          {children.length > 1 && (
            <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
              {children.map(c => (
                <button key={c.student_id} onClick={() => setSelectedId(c.student_id)}
                  style={{
                    flex: 1, padding: '10px 8px', border: 'none', borderRadius: 10, cursor: 'pointer',
                    fontWeight: 600, fontSize: 13, transition: 'all .15s',
                    background: selectedId === c.student_id ? 'var(--ink)' : 'var(--bg)',
                    color: selectedId === c.student_id ? '#fff' : 'var(--muted)',
                    boxShadow: selectedId === c.student_id ? '0 2px 8px rgba(0,0,0,.15)' : 'none',
                  }}>
                  {c.first_name}
                </button>
              ))}
            </div>
          )}

          {/* Child info strip */}
          {child && (
            <div className="card mb-4" style={{ padding: '12px 16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{ width: 44, height: 44, borderRadius: '50%', background: 'var(--teal-l)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18, fontWeight: 700, color: 'var(--teal)', flexShrink: 0 }}>
                  {child.first_name?.[0]}
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>{child.first_name} {child.last_name}</div>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                    {child.grade || 'No class'}{child.class_name ? ` · ${child.class_name}` : ''}{child.student_number ? ` · ${child.student_number}` : ''}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Tabs */}
          <div style={{ display: 'flex', borderBottom: '2px solid var(--border)', marginBottom: 0 }}>
            {TABS.map(({ key, label, icon: Icon }) => (
              <button key={key} onClick={() => setActiveTab(key)} style={{
                flex: 1, padding: '10px 4px', border: 'none', background: 'none', cursor: 'pointer',
                fontSize: 11, fontWeight: activeTab === key ? 700 : 500,
                color: activeTab === key ? 'var(--teal)' : 'var(--muted)',
                borderBottom: activeTab === key ? '2px solid var(--teal)' : '2px solid transparent',
                marginBottom: -2, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3,
              }}>
                <Icon size={16} strokeWidth={activeTab === key ? 2.2 : 1.75} />
                {label}
              </button>
            ))}
          </div>

          <div className="card" style={{ borderTopLeftRadius: 0, borderTopRightRadius: 0 }}>
            {selectedId && (
              <>
                {activeTab === 'attendance' && <AttendanceTab key={selectedId} studentId={selectedId} />}
                {activeTab === 'grades' && <GradesTab key={selectedId} studentId={selectedId} />}
                {activeTab === 'homework' && <HomeworkTab key={selectedId} studentId={selectedId} />}
                {activeTab === 'timetable' && <TimetableTab key={selectedId + 'tt'} classId={child?.class_id} />}
              </>
            )}
          </div>
        </>
      )}
    </div>
  )
}
