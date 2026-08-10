import { useState, useEffect } from 'react'
import { CalendarDays } from 'lucide-react'
import api from '../../utils/api'

const TYPE_BADGE = { holiday: 'badge-purple', exam: 'badge-red', meeting: 'badge-blue', sports: 'badge-green', event: 'badge-amber', other: 'badge-gray' }

export default function UpcomingEvents({ limit = 5 }) {
  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get('/calendar/upcoming', { params: { limit } }).then(r => setEvents(r.data)).catch(() => setEvents([])).finally(() => setLoading(false))
  }, [limit])

  return (
    <div className="card mb-4">
      <div className="card-header"><span className="card-title">Upcoming Events</span></div>
      <div className="card-body">
        {loading ? (
          <p className="text-muted text-sm">Loading...</p>
        ) : events.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '12px 0' }}>
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 6, color: 'var(--muted)' }}><CalendarDays size={22} strokeWidth={1.5} /></div>
            <p className="text-muted text-sm">No upcoming events</p>
          </div>
        ) : events.map(ev => (
          <div key={ev.id} className="flex items-center gap-2" style={{ marginBottom: 10 }}>
            <div style={{ textAlign: 'center', width: 40, flexShrink: 0 }}>
              <div style={{ fontSize: 10, color: 'var(--muted)', textTransform: 'uppercase', fontWeight: 700 }}>{new Date(ev.event_date).toLocaleDateString('en-US', { month: 'short' })}</div>
              <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)' }}>{new Date(ev.event_date).getDate()}</div>
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.title}</div>
              <span className={`badge ${TYPE_BADGE[ev.type] || 'badge-gray'}`} style={{ fontSize: 10 }}>{ev.type}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
