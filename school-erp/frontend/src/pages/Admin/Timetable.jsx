import { useState, useEffect } from 'react'
import { Calendar, X, Plus } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']
const fmtTime = (t) => t ? t.slice(0, 5) : ''
const SUBJECT_COLORS = [
  ['#EFF6FF', '#1e40af'], ['#ECFDF5', '#065f46'], ['#F5F3FF', '#5b21b6'], ['#FFFBEB', '#92400e'], ['#FEF2F2', '#991b1b'],
]
const colorFor = (subjectId) => {
  let hash = 0
  for (const c of subjectId || '') hash = (hash + c.charCodeAt(0)) % SUBJECT_COLORS.length
  return SUBJECT_COLORS[hash]
}

export default function Timetable() {
  const [classes, setClasses] = useState([])
  const [subjects, setSubjects] = useState([])
  const [staff, setStaff] = useState([])
  const [classId, setClassId] = useState('')
  const [slots, setSlots] = useState([])
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ subject_id: '', staff_id: '', day_of_week: 1, start_time: '', end_time: '', room: '' })

  useEffect(() => {
    api.get('/classes').then(r => { setClasses(r.data); if (r.data[0]) setClassId(r.data[0].id) }).catch(() => setClasses([]))
    api.get('/classes/subjects').then(r => setSubjects(r.data)).catch(() => setSubjects([]))
    api.get('/staff').then(r => setStaff(r.data)).catch(() => setStaff([]))
  }, [])

  const load = () => {
    if (!classId) { setSlots([]); return }
    api.get(`/timetable/class/${classId}`).then(r => setSlots(r.data)).catch(() => setSlots([]))
  }
  useEffect(() => { load() }, [classId])

  const handleAddSlot = async (e) => {
    e.preventDefault()
    try {
      await api.post('/timetable', { ...form, class_id: classId })
      toast.success('Slot added')
      setShowForm(false)
      setForm({ subject_id: '', staff_id: '', day_of_week: 1, start_time: '', end_time: '', room: '' })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to add slot') }
  }

  const handleRemoveSlot = async (id) => {
    try { await api.delete(`/timetable/${id}`); load() } catch { toast.error('Failed to remove slot') }
  }

  const byDay = { 1: [], 2: [], 3: [], 4: [], 5: [] }
  for (const s of slots) (byDay[s.day_of_week] || []).push(s)
  for (const d of Object.keys(byDay)) byDay[d].sort((a, b) => a.start_time.localeCompare(b.start_time))

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div><h1 className="page-title">Timetable</h1><p className="page-subtitle">Weekly class schedule</p></div>
        <div className="flex gap-2">
          <select className="form-control" style={{ minWidth: 140 }} value={classId} onChange={e => setClassId(e.target.value)}>
            {classes.map(c => <option key={c.id} value={c.id}>{c.name} — {c.grade_name}</option>)}
          </select>
          <button className="btn btn-primary btn-sm" onClick={() => setShowForm(!showForm)} disabled={!classId}><Plus size={14} strokeWidth={2} /> Add slot</button>
        </div>
      </div>

      {showForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">New Timetable Slot</span></div>
          <div className="card-body">
            <form onSubmit={handleAddSlot}>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Subject *</label>
                  <select className="form-control" required value={form.subject_id} onChange={e => setForm({ ...form, subject_id: e.target.value })}>
                    <option value="">Select subject</option>
                    {subjects.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Teacher</label>
                  <select className="form-control" value={form.staff_id} onChange={e => setForm({ ...form, staff_id: e.target.value })}>
                    <option value="">Unassigned</option>
                    {staff.map(s => <option key={s.id} value={s.id}>{s.first_name} {s.last_name}</option>)}
                  </select>
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Day *</label>
                  <select className="form-control" value={form.day_of_week} onChange={e => setForm({ ...form, day_of_week: parseInt(e.target.value) })}>
                    {DAYS.slice(1).map((d, i) => <option key={d} value={i + 1}>{d}</option>)}
                  </select>
                </div>
                <div className="form-group"><label className="form-label">Room</label><input className="form-control" value={form.room} onChange={e => setForm({ ...form, room: e.target.value })} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Start Time *</label><input className="form-control" type="time" required value={form.start_time} onChange={e => setForm({ ...form, start_time: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">End Time *</label><input className="form-control" type="time" required value={form.end_time} onChange={e => setForm({ ...form, end_time: e.target.value })} /></div>
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Add slot</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {!classId ? (
        <div className="empty"><div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}><Calendar size={32} strokeWidth={1.5} /></div><div className="empty-title">No classes yet — create one under Classes & Subjects</div></div>
      ) : (
        <div className="card">
          <div style={{ overflowX: 'auto', padding: '0 0 4px' }}>
            <table style={{ minWidth: 700 }}>
              <thead>
                <tr>
                  <th style={{ width: 110, background: '#F8FAFC' }}>Day</th>
                  <th style={{ background: '#F8FAFC' }}>Slots</th>
                </tr>
              </thead>
              <tbody>
                {[1, 2, 3, 4, 5].map(day => (
                  <tr key={day}>
                    <td style={{ fontWeight: 600, fontSize: 12, whiteSpace: 'nowrap', background: '#F8FAFC', color: '#475569', verticalAlign: 'top' }}>{DAYS[day]}</td>
                    <td style={{ padding: '6px 8px' }}>
                      {byDay[day].length === 0 ? (
                        <span style={{ fontSize: 12, color: 'var(--muted)', fontStyle: 'italic' }}>No classes</span>
                      ) : (
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          {byDay[day].map(s => {
                            const [bg, tc] = colorFor(s.subject_id)
                            return (
                              <div key={s.id} style={{ background: bg, color: tc, borderRadius: 6, padding: '6px 10px', fontSize: 12, position: 'relative' }}>
                                <div style={{ fontWeight: 600 }}>{s.subject_name} {s.code ? `(${s.code})` : ''}</div>
                                <div style={{ fontSize: 11, opacity: .75 }}>{fmtTime(s.start_time)}–{fmtTime(s.end_time)} · {s.teacher_name || 'TBA'} · {s.room || '—'}</div>
                                <button onClick={() => handleRemoveSlot(s.id)} style={{ position: 'absolute', top: 2, right: 4, background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', opacity: .6, display: 'flex' }}><X size={11} strokeWidth={2.5} /></button>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
