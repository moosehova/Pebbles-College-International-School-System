import { useState, useEffect } from 'react'
import { CalendarDays, Settings2, ChevronLeft, ChevronRight, Users } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']
const DAY_SHORT = { Monday: 'Mon', Tuesday: 'Tue', Wednesday: 'Wed', Thursday: 'Thu', Friday: 'Fri' }

function weekStart(date) {
  const d = new Date(date)
  const day = d.getDay()
  const diff = d.getDate() - day + (day === 0 ? -6 : 1)
  d.setDate(diff)
  return d.toISOString().split('T')[0]
}

function addWeeks(isoDate, n) {
  const d = new Date(isoDate)
  d.setDate(d.getDate() + n * 7)
  return d.toISOString().split('T')[0]
}

function fmtWeek(iso) {
  const d = new Date(iso)
  const end = new Date(d); end.setDate(d.getDate() + 4)
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${end.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`
}

export default function AdminOshc() {
  const [tab, setTab] = useState('week') // 'week' | 'settings'
  const [settings, setSettings] = useState(null)
  const [form, setForm] = useState(null)
  const [savingSettings, setSavingSettings] = useState(false)
  const [currentWeek, setCurrentWeek] = useState(() => weekStart(new Date()))
  const [roster, setRoster] = useState([])
  const [rosterLoading, setRosterLoading] = useState(false)

  useEffect(() => {
    api.get('/oshc/settings').then(r => {
      setSettings(r.data)
      setForm({
        rate_enrolled: r.data.rate_enrolled,
        rate_nonenrolled: r.data.rate_nonenrolled,
        start_time: r.data.start_time?.slice(0, 5) || '14:30',
        end_time: r.data.end_time?.slice(0, 5) || '17:30',
        days_available: r.data.days_available || DAYS,
        is_active: r.data.is_active ?? true,
      })
    }).catch(() => {})
  }, [])

  useEffect(() => {
    setRosterLoading(true)
    api.get(`/oshc/admin/week?week_start=${currentWeek}`)
      .then(r => setRoster(r.data))
      .catch(() => setRoster([]))
      .finally(() => setRosterLoading(false))
  }, [currentWeek])

  const saveSettings = async () => {
    setSavingSettings(true)
    try {
      const res = await api.put('/oshc/settings', form)
      setSettings(res.data)
      toast.success('OSHC settings saved')
    } catch {
      toast.error('Failed to save settings')
    } finally {
      setSavingSettings(false)
    }
  }

  const toggleDay = (day) => {
    setForm(prev => ({
      ...prev,
      days_available: prev.days_available.includes(day)
        ? prev.days_available.filter(d => d !== day)
        : [...prev.days_available, day]
    }))
  }

  // Group roster by day
  const byDay = DAYS.reduce((acc, d) => {
    acc[d] = roster.filter(b => b.days?.includes(d))
    return acc
  }, {})

  const totalRevenue = roster.reduce((sum, b) => sum + parseFloat(b.total_cost || 0), 0)
  const uniqueStudents = new Set(roster.map(b => b.student_id)).size

  return (
    <div>
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h1 className="page-title">OSHC Management</h1>
          <p className="page-subtitle">Outside School Hours Care — admin view</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className={`btn ${tab === 'week' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab('week')}>
            <CalendarDays size={14} /> Weekly Roster
          </button>
          <button className={`btn ${tab === 'settings' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab('settings')}>
            <Settings2 size={14} /> Settings
          </button>
        </div>
      </div>

      {tab === 'week' && (
        <>
          {/* Week nav */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
            <button className="btn btn-ghost btn-sm" onClick={() => setCurrentWeek(addWeeks(currentWeek, -1))}>
              <ChevronLeft size={15} />
            </button>
            <span style={{ fontWeight: 700, fontSize: 15 }}>{fmtWeek(currentWeek)}</span>
            <button className="btn btn-ghost btn-sm" onClick={() => setCurrentWeek(addWeeks(currentWeek, 1))}>
              <ChevronRight size={15} />
            </button>
            <button className="btn btn-ghost btn-sm" style={{ marginLeft: 8 }} onClick={() => setCurrentWeek(weekStart(new Date()))}>
              This week
            </button>
          </div>

          {/* Summary stat cards */}
          <div className="stats-grid mb-4">
            <div className="stat-card">
              <div className="stat-label">Total bookings</div>
              <div className="stat-value">{roster.length}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Unique students</div>
              <div className="stat-value">{uniqueStudents}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Est. revenue</div>
              <div className="stat-value">K {totalRevenue.toLocaleString()}</div>
            </div>
          </div>

          {/* Day-by-day roster */}
          {rosterLoading ? (
            <div className="loading">Loading roster…</div>
          ) : roster.length === 0 ? (
            <div className="empty">
              <div className="empty-icon"><Users size={36} strokeWidth={1.5} /></div>
              <div className="empty-title">No bookings for this week</div>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 16 }}>
              {DAYS.map(day => {
                const students = byDay[day]
                return (
                  <div key={day} className="card">
                    <div className="card-header" style={{ borderBottom: '2px solid var(--blue)' }}>
                      <span className="card-title">{day}</span>
                      <span className="badge badge-blue">{students.length}</span>
                    </div>
                    <div className="card-body" style={{ padding: 0 }}>
                      {students.length === 0 ? (
                        <div style={{ padding: '12px 16px', color: 'var(--muted)', fontSize: 13 }}>No bookings</div>
                      ) : students.map(b => (
                        <div key={b.id} style={{ padding: '10px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 10 }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {b.first_name} {b.last_name}
                            </div>
                            <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                              {b.student_number} · {b.grade || '—'}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Full booking table */}
          {roster.length > 0 && (
            <div className="card mt-4">
              <div className="card-header"><span className="card-title">All Bookings This Week</span></div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Student</th>
                      <th>Grade</th>
                      <th>Days booked</th>
                      <th>Total cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {roster.map(b => (
                      <tr key={b.id}>
                        <td style={{ fontWeight: 600 }}>{b.first_name} {b.last_name}</td>
                        <td style={{ fontSize: 12, color: 'var(--muted)' }}>{b.grade || '—'}</td>
                        <td style={{ fontSize: 13 }}>{b.days?.map(d => DAY_SHORT[d]).join(', ')}</td>
                        <td style={{ fontWeight: 700 }}>K {parseFloat(b.total_cost).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {tab === 'settings' && form && (
        <div className="card" style={{ maxWidth: 540 }}>
          <div className="card-header"><span className="card-title">Programme Settings</span></div>
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            {/* Active toggle */}
            <label style={{ display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer' }}>
              <input type="checkbox" checked={form.is_active} onChange={e => setForm(f => ({ ...f, is_active: e.target.checked }))} />
              <span style={{ fontWeight: 600, fontSize: 14 }}>Bookings open (parents can book)</span>
            </label>

            {/* Rates */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="form-group">
                <label className="form-label">Rate — enrolled (K/day)</label>
                <input className="form-control" type="number" min="0" step="0.01"
                  value={form.rate_enrolled}
                  onChange={e => setForm(f => ({ ...f, rate_enrolled: e.target.value }))} />
              </div>
              <div className="form-group">
                <label className="form-label">Rate — non-enrolled (K/day)</label>
                <input className="form-control" type="number" min="0" step="0.01"
                  value={form.rate_nonenrolled}
                  onChange={e => setForm(f => ({ ...f, rate_nonenrolled: e.target.value }))} />
              </div>
            </div>

            {/* Times */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="form-group">
                <label className="form-label">Start time</label>
                <input className="form-control" type="time"
                  value={form.start_time}
                  onChange={e => setForm(f => ({ ...f, start_time: e.target.value }))} />
              </div>
              <div className="form-group">
                <label className="form-label">End time</label>
                <input className="form-control" type="time"
                  value={form.end_time}
                  onChange={e => setForm(f => ({ ...f, end_time: e.target.value }))} />
              </div>
            </div>

            {/* Days available */}
            <div className="form-group">
              <label className="form-label">Days available</label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                {DAYS.map(day => {
                  const on = form.days_available.includes(day)
                  return (
                    <button key={day} type="button" onClick={() => toggleDay(day)}
                      style={{
                        padding: '7px 14px', borderRadius: 8, fontSize: 13, fontWeight: 700,
                        border: `2px solid ${on ? 'var(--blue)' : 'var(--border)'}`,
                        background: on ? 'var(--blue-l)' : '#fff',
                        color: on ? 'var(--blue)' : 'var(--ink)',
                        cursor: 'pointer', transition: 'all .15s',
                      }}>
                      {DAY_SHORT[day]}
                    </button>
                  )
                })}
              </div>
            </div>

            <button className="btn btn-primary" onClick={saveSettings} disabled={savingSettings}>
              {savingSettings ? 'Saving…' : 'Save settings'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
