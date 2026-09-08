import { useState, useEffect } from 'react'
import { ChevronLeft, ChevronRight, Plus, X, CalendarDays } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const TYPE_BADGE = { holiday: 'badge-purple', exam: 'badge-red', meeting: 'badge-blue', sports: 'badge-green', event: 'badge-amber', other: 'badge-gray' }
const TYPE_LABEL = { holiday: 'Holiday', exam: 'Exam', meeting: 'Meeting', sports: 'Sports', event: 'Event', other: 'Other' }

const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
const fmtMonth = (d) => d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })

// Anonymous Gregorian algorithm for Easter Sunday
function easterDate(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4), k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const mo = Math.floor((h + l - 7 * m + 114) / 31)
  const dy = ((h + l - 7 * m + 114) % 31) + 1
  return new Date(year, mo - 1, dy)
}

function firstWeekdayOfMonth(year, month, weekday) {
  const d = new Date(year, month - 1, 1)
  const diff = (weekday - d.getDay() + 7) % 7
  return new Date(year, month - 1, 1 + diff)
}

function zambianHolidays(year) {
  const easter = easterDate(year)
  const add = (date, n) => { const d = new Date(date); d.setDate(d.getDate() + n); return d }
  const fmt = (d) => d.toISOString().slice(0, 10)
  const heroesDay = firstWeekdayOfMonth(year, 7, 1) // First Monday of July
  const unityDay = add(heroesDay, 1)                // Tuesday after Heroes' Day
  const farmersDay = firstWeekdayOfMonth(year, 8, 1) // First Monday of August

  return [
    { date: `${year}-01-01`, name: "New Year's Day" },
    { date: `${year}-03-12`, name: 'Youth Day' },
    { date: fmt(add(easter, -2)), name: 'Good Friday' },
    { date: fmt(add(easter, -1)), name: 'Holy Saturday' },
    { date: fmt(add(easter, 1)), name: 'Easter Monday' },
    { date: `${year}-05-01`, name: "Workers' Day" },
    { date: `${year}-05-25`, name: 'African Freedom Day' },
    { date: fmt(heroesDay), name: "Heroes' Day" },
    { date: fmt(unityDay), name: 'Unity Day' },
    { date: fmt(farmersDay), name: "Farmers' Day" },
    { date: `${year}-10-18`, name: 'National Day of Prayer' },
    { date: `${year}-10-24`, name: 'Independence Day' },
    { date: `${year}-12-25`, name: 'Christmas Day' },
    { date: `${year}-12-26`, name: 'Boxing Day' },
  ].map(h => ({
    id: `ph-${h.date}`,
    title: h.name,
    event_date: h.date,
    end_date: null,
    type: 'holiday',
    audience: 'all',
    isPublicHoliday: true,
  }))
}

export default function Calendar() {
  const [cursor, setCursor] = useState(new Date())
  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ title: '', description: '', event_date: '', end_date: '', type: 'event', audience: 'all' })
  const [seeding, setSeeding] = useState(false)

  const load = () => {
    setLoading(true)
    api.get('/calendar/events', { params: { month: monthKey(cursor) } })
      .then(r => setEvents(r.data)).catch(() => setEvents([])).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [cursor])

  const changeMonth = (delta) => setCursor(prev => new Date(prev.getFullYear(), prev.getMonth() + delta, 1))

  const handleCreate = async (e) => {
    e.preventDefault()
    try {
      await api.post('/calendar/events', form)
      toast.success('Event added')
      setShowForm(false)
      setForm({ title: '', description: '', event_date: '', end_date: '', type: 'event', audience: 'all' })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to add event') }
  }

  const handleDelete = async (id) => {
    try {
      await api.delete(`/calendar/events/${id}`)
      toast.success('Event removed')
      load()
    } catch { toast.error('Failed to remove event') }
  }

  const seedHolidays = async (yr) => {
    setSeeding(true)
    try {
      const r = await api.post(`/calendar/seed-holidays?year=${yr}`)
      toast.success(r.data.message)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Seed failed') }
    finally { setSeeding(false) }
  }

  // Build the month grid: leading blanks for the first week + one cell per day.
  const year = cursor.getFullYear(), month = cursor.getMonth()
  const firstDay = new Date(year, month, 1).getDay()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const todayStr = new Date().toISOString().slice(0, 10)
  const cells = [...Array(firstDay).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)]

  // Merge school events with Zambian public holidays for the viewed year
  const publicHolidays = zambianHolidays(year)
  const allEvents = [...events, ...publicHolidays].sort((a, b) => a.event_date.localeCompare(b.event_date))

  const eventsForDay = (day) => {
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    return allEvents.filter(e => {
      const start = e.event_date.slice(0, 10)
      const end = (e.end_date || e.event_date).slice(0, 10)
      return dateStr >= start && dateStr <= end
    })
  }

  // Public holidays in the current month (for the list section)
  const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}`
  const publicHolidaysThisMonth = publicHolidays.filter(h => h.event_date.startsWith(monthPrefix))

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div><h1 className="page-title">School Calendar</h1><p className="page-subtitle">Holidays, exams, meetings and events</p></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" onClick={() => seedHolidays(year)} disabled={seeding} title={`Seed ${year} Zambian public holidays into DB`}>
            {seeding ? 'Adding…' : `🇿🇲 Add ${year} Holidays`}
          </button>
          <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}><Plus size={15} strokeWidth={2} /> Add event</button>
        </div>
      </div>

      {showForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">New Event</span></div>
          <div className="card-body">
            <form onSubmit={handleCreate}>
              <div className="form-group"><label className="form-label">Title *</label><input className="form-control" required value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></div>
              <div className="form-group"><label className="form-label">Description</label><textarea className="form-control" rows={2} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} style={{ resize: 'vertical' }} /></div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Date *</label><input className="form-control" type="date" required value={form.event_date} onChange={e => setForm({ ...form, event_date: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">End Date (optional)</label><input className="form-control" type="date" value={form.end_date} onChange={e => setForm({ ...form, end_date: e.target.value })} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Type</label>
                  <select className="form-control" value={form.type} onChange={e => setForm({ ...form, type: e.target.value })}>
                    {Object.entries(TYPE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
                <div className="form-group"><label className="form-label">Audience</label>
                  <select className="form-control" value={form.audience} onChange={e => setForm({ ...form, audience: e.target.value })}>
                    <option value="all">Everyone</option><option value="students">Students only</option><option value="parents">Parents only</option><option value="staff">Staff only</option>
                  </select>
                </div>
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Add event</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="card mb-4">
        <div className="card-header">
          <button className="btn btn-ghost btn-sm" onClick={() => changeMonth(-1)}><ChevronLeft size={14} strokeWidth={2} /></button>
          <span className="card-title">{fmtMonth(cursor)}</span>
          <button className="btn btn-ghost btn-sm" onClick={() => changeMonth(1)}><ChevronRight size={14} strokeWidth={2} /></button>
        </div>
        <div className="card-body" style={{ padding: 12 }}>
          {loading ? (
            <div style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4 }}>
              {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
                <div key={i} style={{ fontSize: 10, fontWeight: 700, color: 'var(--muted)', textAlign: 'center', padding: '4px 0' }}>{d}</div>
              ))}
              {cells.map((day, i) => {
                if (!day) return <div key={i} />
                const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
                const dayEvents = eventsForDay(day)
                const isToday = dateStr === todayStr
                return (
                  <div key={i} className="cal-cell" style={{
                    minHeight: 60, border: '1px solid var(--border)', borderRadius: 6, padding: 4,
                    background: isToday ? 'var(--blue-l)' : 'transparent',
                    minWidth: 0, overflow: 'hidden',
                  }}>
                    <div style={{ fontSize: 11, fontWeight: isToday ? 700 : 400, color: isToday ? 'var(--blue)' : 'var(--ink)', textAlign: 'center' }}>{day}</div>
                    {/* Desktop: text badges */}
                    <div className="cal-badges" style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 3 }}>
                      {dayEvents.slice(0, 2).map(ev => (
                        <span key={ev.id} className={`badge ${TYPE_BADGE[ev.type] || 'badge-gray'}`} style={{ fontSize: 9, padding: '1px 4px', overflow: 'hidden', textOverflow: 'ellipsis', display: 'block', whiteSpace: 'nowrap', maxWidth: '100%' }} title={ev.title}>{ev.title}</span>
                      ))}
                      {dayEvents.length > 2 && <span style={{ fontSize: 9, color: 'var(--muted)' }}>+{dayEvents.length - 2}</span>}
                    </div>
                    {/* Mobile: colored dots */}
                    {dayEvents.length > 0 && (
                      <div className="cal-dots" style={{ display: 'none', justifyContent: 'center', gap: 2, marginTop: 4, flexWrap: 'wrap' }}>
                        {dayEvents.slice(0, 3).map(ev => (
                          <span key={ev.id} style={{ width: 5, height: 5, borderRadius: '50%', background: ev.type === 'holiday' ? '#7C3AED' : ev.type === 'exam' ? '#DC2626' : ev.type === 'meeting' ? '#1C4ED8' : ev.type === 'sports' ? '#059669' : ev.type === 'event' ? '#D97706' : '#94A3B8', flexShrink: 0 }} title={ev.title} />
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="card-title">Events this month</span></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Date</th><th>Title</th><th>Type</th><th>Audience</th><th></th></tr></thead>
            <tbody>
              {events.length === 0 && publicHolidaysThisMonth.length === 0 ? (
                <tr><td colSpan={5} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>
                  <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}><CalendarDays size={24} strokeWidth={1.5} /></div>
                  No events this month
                </td></tr>
              ) : [...events, ...publicHolidaysThisMonth].sort((a, b) => a.event_date.localeCompare(b.event_date)).map(ev => (
                <tr key={ev.id}>
                  <td style={{ fontSize: 12 }}>
                    {new Date(ev.event_date).toLocaleDateString()}
                    {ev.end_date && ev.end_date.slice(0, 10) !== ev.event_date.slice(0, 10) && ` – ${new Date(ev.end_date).toLocaleDateString()}`}
                  </td>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>
                    {ev.isPublicHoliday && <span style={{ marginRight: 5 }}>🇿🇲</span>}
                    {ev.title}{ev.class_name ? ` (${ev.class_name})` : ''}
                  </td>
                  <td><span className={`badge ${TYPE_BADGE[ev.type] || 'badge-gray'}`}>{TYPE_LABEL[ev.type] || ev.type}</span></td>
                  <td style={{ textTransform: 'capitalize', fontSize: 12 }}>{ev.audience === 'all' ? 'Everyone' : ev.audience}</td>
                  <td>
                    {!ev.isPublicHoliday && (
                      <button className="btn btn-ghost btn-sm" onClick={() => handleDelete(ev.id)}><X size={13} strokeWidth={2} /></button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
