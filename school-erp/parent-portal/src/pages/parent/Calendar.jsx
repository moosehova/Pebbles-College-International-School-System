import { useState, useEffect } from 'react'
import api from '../../utils/api'
import { ChevronLeft, ChevronRight, Calendar as CalIcon } from 'lucide-react'

const EVENT_COLORS = {
  holiday: { bg: '#FEF3C7', text: '#92400E', dot: '#D97706' },
  exam: { bg: '#FEE2E2', text: '#991B1B', dot: '#DC2626' },
  sports: { bg: '#D1FAE5', text: '#065F46', dot: '#059669' },
  meeting: { bg: '#EDE9FE', text: '#4C1D95', dot: '#7C3AED' },
  trip: { bg: '#DBEAFE', text: '#1E3A5F', dot: '#2563EB' },
  other: { bg: '#F1F5F9', text: '#475569', dot: '#64748B' },
}

function getColor(type) {
  return EVENT_COLORS[type] || EVENT_COLORS.other
}

function daysInMonth(year, month) {
  return new Date(year, month + 1, 0).getDate()
}

function firstDayOfMonth(year, month) {
  return new Date(year, month, 1).getDay() // 0=Sun
}

export default function ParentCalendar() {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth())
  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)

  useEffect(() => {
    setLoading(true)
    const m = `${year}-${String(month + 1).padStart(2, '0')}`
    api.get(`/calendar/events?month=${m}`)
      .then(r => setEvents(r.data))
      .catch(() => setEvents([]))
      .finally(() => setLoading(false))
  }, [year, month])

  const prevMonth = () => {
    if (month === 0) { setYear(y => y - 1); setMonth(11) }
    else setMonth(m => m - 1)
    setSelected(null)
  }
  const nextMonth = () => {
    if (month === 11) { setYear(y => y + 1); setMonth(0) }
    else setMonth(m => m + 1)
    setSelected(null)
  }

  const totalDays = daysInMonth(year, month)
  const startDay = firstDayOfMonth(year, month)
  const today = now.toISOString().slice(0, 10)
  const monthStr = `${year}-${String(month + 1).padStart(2, '0')}`

  // Map date string → events[]
  const byDate = {}
  events.forEach(e => {
    const d = e.event_date.slice(0, 10)
    if (!byDate[d]) byDate[d] = []
    byDate[d].push(e)
  })

  const selectedEvents = selected ? (byDate[selected] || []) : []
  const upcomingEvents = events.filter(e => e.event_date.slice(0, 10) >= today).slice(0, 10)

  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December']

  return (
    <div className="fade-up">
      <div className="page-header">
        <h1 className="page-title">School Calendar</h1>
        <p className="page-subtitle">Events, holidays and important dates</p>
      </div>

      {/* Month nav */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderBottom: '1px solid var(--border)' }}>
          <button onClick={prevMonth} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 6, display: 'flex', borderRadius: 8, color: 'var(--muted)' }}>
            <ChevronLeft size={20} />
          </button>
          <div style={{ fontWeight: 700, fontSize: 15 }}>{MONTHS[month]} {year}</div>
          <button onClick={nextMonth} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 6, display: 'flex', borderRadius: 8, color: 'var(--muted)' }}>
            <ChevronRight size={20} />
          </button>
        </div>

        {/* Day headers */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', padding: '8px 8px 0' }}>
          {DAYS.map(d => (
            <div key={d} style={{ textAlign: 'center', fontSize: 10, fontWeight: 700, color: 'var(--muted)', padding: '4px 0', textTransform: 'uppercase' }}>{d}</div>
          ))}
        </div>

        {/* Calendar grid */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', padding: '4px 8px 12px', gap: 2 }}>
          {/* Empty cells before month start */}
          {Array.from({ length: startDay }).map((_, i) => <div key={`e${i}`} />)}

          {Array.from({ length: totalDays }).map((_, i) => {
            const day = i + 1
            const dateStr = `${monthStr}-${String(day).padStart(2, '0')}`
            const dayEvents = byDate[dateStr] || []
            const isToday = dateStr === today
            const isSelected = dateStr === selected

            return (
              <div key={day} onClick={() => setSelected(isSelected ? null : dateStr)}
                style={{
                  textAlign: 'center', padding: '6px 2px', borderRadius: 8, cursor: dayEvents.length ? 'pointer' : 'default',
                  background: isSelected ? '#6366F1' : isToday ? '#EEF2FF' : 'transparent',
                  transition: 'background .1s',
                }}>
                <div style={{ fontSize: 13, fontWeight: isToday || isSelected ? 700 : 400, color: isSelected ? '#fff' : isToday ? '#6366F1' : 'var(--ink)', lineHeight: 1.4 }}>
                  {day}
                </div>
                <div style={{ display: 'flex', justifyContent: 'center', gap: 2, minHeight: 6, marginTop: 2 }}>
                  {dayEvents.slice(0, 3).map((ev, idx) => (
                    <div key={idx} style={{ width: 5, height: 5, borderRadius: '50%', background: isSelected ? 'rgba(255,255,255,.7)' : getColor(ev.type).dot }} />
                  ))}
                </div>
              </div>
            )
          })}
        </div>

        {/* Selected day events */}
        {selected && (
          <div style={{ borderTop: '1px solid var(--border)', padding: '12px 16px' }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '.05em' }}>
              {new Date(selected + 'T00:00:00').toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })}
            </div>
            {selectedEvents.length === 0 ? (
              <p style={{ fontSize: 13, color: 'var(--muted)' }}>No events this day.</p>
            ) : selectedEvents.map(ev => {
              const c = getColor(ev.type)
              return (
                <div key={ev.id} style={{ background: c.bg, borderRadius: 8, padding: '8px 12px', marginBottom: 6 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, color: c.text }}>{ev.title}</div>
                  {ev.description && <div style={{ fontSize: 12, color: c.text, opacity: .8, marginTop: 2 }}>{ev.description}</div>}
                  <div style={{ fontSize: 11, color: c.text, opacity: .6, marginTop: 4, textTransform: 'capitalize' }}>{ev.type}</div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Upcoming events */}
      {!loading && (
        <div className="card">
          <div className="card-header">
            <span className="card-title">Upcoming Events</span>
          </div>
          {upcomingEvents.length === 0 ? (
            <div className="card-body">
              <p className="text-muted text-sm">No upcoming events.</p>
            </div>
          ) : (
            <div>
              {upcomingEvents.map((ev, i) => {
                const c = getColor(ev.type)
                const dateLabel = new Date(ev.event_date + 'T00:00:00').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })
                return (
                  <div key={ev.id} style={{
                    display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px',
                    borderBottom: i < upcomingEvents.length - 1 ? '1px solid var(--border)' : 'none',
                  }}>
                    <div style={{ width: 4, alignSelf: 'stretch', borderRadius: 4, background: c.dot, flexShrink: 0 }} />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{ev.title}</div>
                      {ev.description && <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>{ev.description}</div>}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--muted)', textAlign: 'right', flexShrink: 0 }}>{dateLabel}</div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
