import { useState, useEffect } from 'react'
import { Calendar } from 'lucide-react'
import api from '../../utils/api'
import useMe from '../../hooks/useMe'

const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']
const fmtTime = (t) => t ? t.slice(0, 5) : ''

export default function StudentTimetable() {
  const { me, loading } = useMe()
  const [slots, setSlots] = useState([])

  useEffect(() => {
    if (!me?.class_id) return
    api.get(`/timetable/class/${me.class_id}`).then(r => setSlots(r.data)).catch(() => setSlots([]))
  }, [me])

  if (loading) return <div className="loading">Loading...</div>
  if (!me) return null
  if (!me.class_id) {
    return <div className="empty"><div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}><Calendar size={32} strokeWidth={1.5} /></div><div className="empty-title">Not enrolled in a class yet</div></div>
  }

  const byDay = { 1: [], 2: [], 3: [], 4: [], 5: [] }
  for (const s of slots) (byDay[s.day_of_week] || []).push(s)
  for (const d of Object.keys(byDay)) byDay[d].sort((a, b) => a.start_time.localeCompare(b.start_time))

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">My Timetable</h1>
        <p className="page-subtitle">{me.class_name || ''}</p>
      </div>

      {slots.length === 0 ? (
        <div className="empty"><div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}><Calendar size={32} strokeWidth={1.5} /></div><div className="empty-title">No timetable published yet</div></div>
      ) : (
        <div className="grid-2">
          {[1, 2, 3, 4, 5].map(day => (
            <div className="card mb-4" key={day}>
              <div className="card-header"><span className="card-title">{DAYS[day]}</span></div>
              <div className="card-body" style={{ padding: 0 }}>
                {byDay[day].length === 0 ? (
                  <div style={{ padding: 16, fontSize: 12, color: 'var(--muted)' }}>No classes</div>
                ) : byDay[day].map(s => (
                  <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 16px', borderBottom: '1px solid #F1F5F9' }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{s.subject_name}</div>
                      <div style={{ fontSize: 11, color: 'var(--muted)' }}>{s.teacher_name || 'TBA'} · {s.room || '—'}</div>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--muted)', whiteSpace: 'nowrap' }}>{fmtTime(s.start_time)}–{fmtTime(s.end_time)}</div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
