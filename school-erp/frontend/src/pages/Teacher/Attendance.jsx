import { useState, useEffect } from 'react'
import { CheckSquare, Check } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const todayStr = () => new Date().toISOString().split('T')[0]

export default function TeacherAttendance() {
  const [classes, setClasses] = useState([])
  const [classId, setClassId] = useState('')
  const [date, setDate] = useState(todayStr())
  const [students, setStudents] = useState([])
  const [loading, setLoading] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  useEffect(() => { api.get('/classes').then(r => setClasses(r.data)).catch(() => setClasses([])) }, [])

  useEffect(() => {
    if (!classId) { setStudents([]); return }
    setLoading(true)
    setSubmitted(false)
    api.get(`/attendance/class/${classId}/students`, { params: { date } })
      .then(r => setStudents(r.data.students.map(s => ({ ...s, status: s.status || 'present' }))))
      .catch(() => setStudents([]))
      .finally(() => setLoading(false))
  }, [classId, date])

  const setStatus = (id, status) => setStudents(prev => prev.map(s => s.id === id ? { ...s, status } : s))

  const handleSubmit = async () => {
    try {
      await api.post('/attendance/bulk', { class_id: classId, date, records: students.map(s => ({ student_id: s.id, status: s.status })) })
      setSubmitted(true)
      toast.success('Attendance submitted successfully')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to submit attendance')
    }
  }

  const counts = students.reduce((a, s) => ({ ...a, [s.status]: (a[s.status] || 0) + 1 }), {})
  const statColors = { present: 'green', absent: 'red', late: 'amber', excused: 'blue' }

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div><h1 className="page-title">Mark Attendance</h1><p className="page-subtitle">{new Date(date).toDateString()}</p></div>
        <div className="flex gap-2">
          {Object.entries(counts).map(([s, c]) => <span key={s} className={`badge badge-${statColors[s]}`}>{c} {s}</span>)}
        </div>
      </div>

      <div className="flex gap-2 mb-4">
        <select className="form-control" style={{ maxWidth: 220 }} value={classId} onChange={e => setClassId(e.target.value)}>
          <option value="">Select a class</option>
          {classes.map(c => <option key={c.id} value={c.id}>{c.name} — {c.grade_name}</option>)}
        </select>
        <input className="form-control" type="date" style={{ maxWidth: 160 }} value={date} onChange={e => setDate(e.target.value)} />
      </div>

      {submitted && <div className="alert alert-success mb-4"><Check size={16} strokeWidth={2} style={{ flexShrink: 0 }} /> Attendance submitted for {students.length} students</div>}

      {!classId ? (
        <div className="empty"><div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}><CheckSquare size={32} strokeWidth={1.5} /></div><div className="empty-title">Select a class to mark attendance</div></div>
      ) : (
        <div className="card">
          <div className="card-header"><span className="card-title">Student Roster</span>
            <div className="flex gap-2">
              <button className="btn btn-ghost btn-sm" onClick={() => setStudents(prev => prev.map(s => ({ ...s, status: 'present' })))}>Mark all present</button>
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>#</th><th>Student</th><th>ID</th><th>Status</th></tr></thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={4} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</td></tr>
                ) : students.length === 0 ? (
                  <tr><td colSpan={4} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No students enrolled in this class</td></tr>
                ) : students.map((s, i) => (
                  <tr key={s.id}>
                    <td style={{ color: 'var(--muted)', fontSize: 12 }}>{i + 1}</td>
                    <td style={{ fontWeight: 600 }}>{s.first_name} {s.last_name}</td>
                    <td style={{ fontFamily: 'monospace', fontSize: 11, color: '#1C4ED8' }}>{s.student_number}</td>
                    <td>
                      <div className="flex gap-2">
                        {['present', 'absent', 'late', 'excused'].map(st => (
                          <button key={st} onClick={() => setStatus(s.id, st)}
                            className={`btn btn-sm ${s.status === st ? `btn-${st === 'present' ? 'primary' : st === 'absent' ? 'danger' : st === 'late' ? 'secondary' : 'ghost'}` : 'btn-ghost'}`}
                            style={{
                              textTransform: 'capitalize', fontSize: 11, padding: '3px 8px',
                              ...(s.status === st && st === 'late' && { background: 'var(--amber)', borderColor: 'var(--amber)', color: '#fff' }),
                              ...(s.status === st && st === 'excused' && { background: 'var(--blue-l)', borderColor: 'var(--blue-t)', color: 'var(--blue)' }),
                            }}
                          >{st}</button>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {students.length > 0 && (
            <div style={{ padding: '16px 20px', borderTop: '1px solid var(--border)' }}>
              <button className="btn btn-primary" onClick={handleSubmit}>{submitted ? <><Check size={14} strokeWidth={2} /> Submitted — resubmit</> : 'Submit attendance'}</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
