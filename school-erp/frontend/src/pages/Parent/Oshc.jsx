import { useState, useEffect } from 'react'
import { CalendarDays, CheckCircle2, X, Clock, DollarSign, BookOpen } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import useChildren from '../../hooks/useChildren'
import ChildPicker from '../../components/Shared/ChildPicker'

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']
const DAY_SHORT = { Monday: 'Mon', Tuesday: 'Tue', Wednesday: 'Wed', Thursday: 'Thu', Friday: 'Fri' }

// Get the Monday of a given date
function weekStart(date) {
  const d = new Date(date)
  const day = d.getDay()
  const diff = d.getDate() - day + (day === 0 ? -6 : 1)
  d.setDate(diff)
  return d.toISOString().split('T')[0]
}

// Next N weeks starting from this Monday
function upcomingWeeks(n = 5) {
  const today = new Date()
  const start = new Date(weekStart(today))
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(start)
    d.setDate(d.getDate() + i * 7)
    return d.toISOString().split('T')[0]
  })
}

function fmtWeek(iso) {
  const d = new Date(iso)
  const end = new Date(d); end.setDate(d.getDate() + 4)
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${end.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`
}

function fmt12(time24) {
  if (!time24) return ''
  const [h, m] = time24.split(':').map(Number)
  const ampm = h >= 12 ? 'PM' : 'AM'
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${ampm}`
}

export default function ParentOshc() {
  const { children, loading, selectedId, selectedChild, selectChild } = useChildren()
  const [settings, setSettings] = useState(null)
  const [bookings, setBookings] = useState([])
  const [selectedWeek, setSelectedWeek] = useState(() => weekStart(new Date()))
  const [selectedDays, setSelectedDays] = useState([])
  const [saving, setSaving] = useState(false)
  const [cancelling, setCancelling] = useState(null)
  const weeks = upcomingWeeks(6)

  useEffect(() => {
    api.get('/oshc/settings').then(r => setSettings(r.data)).catch(() => {})
  }, [])

  useEffect(() => {
    api.get('/oshc/bookings').then(r => setBookings(r.data)).catch(() => setBookings([]))
  }, [])

  // When week or child changes, pre-fill any existing booking
  useEffect(() => {
    if (!selectedId || !selectedWeek) return
    const existing = bookings.find(b => b.student_id === selectedId && b.week_start?.split('T')[0] === selectedWeek && b.status === 'confirmed')
    setSelectedDays(existing ? existing.days : [])
  }, [selectedId, selectedWeek, bookings])

  const rate = parseFloat(settings?.rate_enrolled || 160)
  const totalCost = selectedDays.length * rate

  const toggleDay = (day) => {
    if (!settings?.days_available?.includes(day)) return
    setSelectedDays(prev => prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day])
  }

  const handleBook = async () => {
    if (!selectedId || selectedDays.length === 0) return
    setSaving(true)
    try {
      const res = await api.post('/oshc/book', {
        student_id: selectedId,
        week_start: selectedWeek,
        days: selectedDays,
      })
      setBookings(prev => {
        const filtered = prev.filter(b => !(b.student_id === selectedId && b.week_start?.split('T')[0] === selectedWeek))
        return [res.data, ...filtered]
      })
      toast.success('OSHC booking confirmed!')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Booking failed')
    } finally {
      setSaving(false)
    }
  }

  const handleCancel = async (bookingId) => {
    setCancelling(bookingId)
    try {
      await api.delete(`/oshc/bookings/${bookingId}`)
      setBookings(prev => prev.map(b => b.id === bookingId ? { ...b, status: 'cancelled' } : b))
      setSelectedDays([])
      toast.success('Booking cancelled')
    } catch {
      toast.error('Failed to cancel')
    } finally {
      setCancelling(null)
    }
  }

  if (loading || !settings) return <div className="loading">Loading OSHC…</div>

  if (!settings.is_active) return (
    <div>
      <div className="page-header"><h1 className="page-title">OSHC Bookings</h1></div>
      <div className="empty">
        <div className="empty-icon"><CalendarDays size={36} strokeWidth={1.5} /></div>
        <div className="empty-title">OSHC bookings are currently closed</div>
        <p className="text-muted text-sm" style={{ marginTop: 6 }}>Check back later or contact the school office.</p>
      </div>
    </div>
  )

  const existingForWeek = bookings.find(
    b => b.student_id === selectedId && b.week_start?.split('T')[0] === selectedWeek && b.status === 'confirmed'
  )

  const upcomingBookings = bookings.filter(b => b.status === 'confirmed' && new Date(b.week_start) >= new Date(weekStart(new Date())))
  const pastBookings = bookings.filter(b => b.status === 'confirmed' && new Date(b.week_start) < new Date(weekStart(new Date())))

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div>
          <h1 className="page-title">OSHC Bookings</h1>
          <p className="page-subtitle">Outside School Hours Care — after-school programme for ages 4–12</p>
        </div>
        <ChildPicker children={children} selectedId={selectedId} onChange={selectChild} />
      </div>

      {/* ── Programme info strip ── */}
      <div className="card mb-4" style={{ background: 'linear-gradient(135deg, #1E3A8A, #1C4ED8)', color: '#fff', border: 'none' }}>
        <div className="card-body" style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 200 }}>
            <Clock size={20} style={{ flexShrink: 0, opacity: .8 }} />
            <div>
              <div style={{ fontSize: 11, opacity: .6, textTransform: 'uppercase', letterSpacing: '.06em' }}>After-school hours</div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{fmt12(settings.start_time)} – {fmt12(settings.end_time)}</div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 200 }}>
            <DollarSign size={20} style={{ flexShrink: 0, opacity: .8 }} />
            <div>
              <div style={{ fontSize: 11, opacity: .6, textTransform: 'uppercase', letterSpacing: '.06em' }}>Enrolled students</div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>K{settings.rate_enrolled} per day</div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 200 }}>
            <BookOpen size={20} style={{ flexShrink: 0, opacity: .8 }} />
            <div>
              <div style={{ fontSize: 11, opacity: .6, textTransform: 'uppercase', letterSpacing: '.06em' }}>Activities</div>
              <div style={{ fontWeight: 700, fontSize: 13 }}>Arts · Sports · STEM · Music</div>
            </div>
          </div>
        </div>
      </div>

      <div className="grid-2">
        {/* ── Booking form ── */}
        <div className="card mb-4">
          <div className="card-header">
            <span className="card-title">Book a Week</span>
            {existingForWeek && <span className="badge badge-green">Booked</span>}
          </div>
          <div className="card-body">
            {children.length === 0 ? (
              <p className="text-muted text-sm">No children linked to your account.</p>
            ) : (
              <>
                {/* Child selector (single child just shows the name) */}
                {children.length === 1 && (
                  <div style={{ marginBottom: 14 }}>
                    <div className="form-label">Child</div>
                    <div style={{ fontWeight: 600, color: 'var(--ink)' }}>{selectedChild?.first_name} {selectedChild?.last_name}</div>
                  </div>
                )}

                {/* Week picker */}
                <div className="form-group">
                  <label className="form-label">Select week</label>
                  <select className="form-control" value={selectedWeek} onChange={e => setSelectedWeek(e.target.value)}>
                    {weeks.map(w => (
                      <option key={w} value={w}>{fmtWeek(w)}</option>
                    ))}
                  </select>
                </div>

                {/* Day picker */}
                <div className="form-group">
                  <label className="form-label">Select days</label>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                    {DAYS.map(day => {
                      const available = settings.days_available?.includes(day)
                      const selected = selectedDays.includes(day)
                      return (
                        <button key={day} type="button" onClick={() => toggleDay(day)}
                          disabled={!available}
                          style={{
                            padding: '8px 14px', borderRadius: 8, fontSize: 13, fontWeight: 700,
                            border: `2px solid ${selected ? 'var(--blue)' : 'var(--border)'}`,
                            background: selected ? 'var(--blue-l)' : '#fff',
                            color: selected ? 'var(--blue)' : available ? 'var(--ink)' : 'var(--muted)',
                            cursor: available ? 'pointer' : 'not-allowed',
                            opacity: available ? 1 : 0.4,
                            transition: 'all .15s',
                          }}
                        >
                          {DAY_SHORT[day]}
                          {selected && <CheckCircle2 size={12} strokeWidth={2.5} style={{ marginLeft: 5, display: 'inline' }} />}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Live cost calculator */}
                <div style={{
                  background: selectedDays.length > 0 ? 'var(--blue-l)' : 'var(--bg)',
                  border: '1px solid var(--border)', borderRadius: 10, padding: '14px 18px',
                  marginBottom: 16, transition: 'background .2s',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                        {selectedDays.length === 0
                          ? 'Select days to see the cost'
                          : `${selectedDays.length} day${selectedDays.length > 1 ? 's' : ''} × K${rate}`}
                      </div>
                      <div style={{ fontSize: 22, fontWeight: 800, color: selectedDays.length > 0 ? 'var(--blue)' : 'var(--muted)', marginTop: 2 }}>
                        {selectedDays.length > 0 ? `K ${totalCost.toLocaleString()}` : 'K 0'}
                      </div>
                    </div>
                    {selectedDays.length > 0 && (
                      <div style={{ fontSize: 12, color: 'var(--muted)', textAlign: 'right' }}>
                        {selectedDays.map(d => DAY_SHORT[d]).join(' · ')}
                      </div>
                    )}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    className="btn btn-primary"
                    onClick={handleBook}
                    disabled={saving || selectedDays.length === 0}
                    style={{ flex: 1 }}
                  >
                    {saving ? 'Booking…' : existingForWeek ? 'Update booking' : 'Confirm booking'}
                  </button>
                  {existingForWeek && (
                    <button
                      className="btn btn-danger btn-sm"
                      onClick={() => handleCancel(existingForWeek.id)}
                      disabled={cancelling === existingForWeek.id}
                    >
                      <X size={13} strokeWidth={2} /> Cancel
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* ── Upcoming bookings ── */}
        <div>
          {upcomingBookings.length > 0 && (
            <div className="card mb-4">
              <div className="card-header"><span className="card-title">Upcoming Weeks</span></div>
              <div className="card-body" style={{ padding: 0 }}>
                {upcomingBookings.map(b => (
                  <div key={b.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 20px', borderBottom: '1px solid #F1F5F9' }}>
                    <CalendarDays size={16} style={{ color: 'var(--blue)', flexShrink: 0 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{fmtWeek(b.week_start?.split('T')[0] || b.week_start)}</div>
                      <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
                        {b.days?.map(d => DAY_SHORT[d]).join(' · ')}
                        {b.first_name && <span style={{ marginLeft: 8, color: 'var(--blue)' }}>{b.first_name}</span>}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <div style={{ fontWeight: 700, color: 'var(--ink)', fontSize: 13 }}>K {parseFloat(b.total_cost).toLocaleString()}</div>
                      <button className="btn btn-ghost btn-sm" style={{ marginTop: 4, padding: '2px 8px', fontSize: 11 }}
                        onClick={() => handleCancel(b.id)} disabled={cancelling === b.id}>
                        Cancel
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {pastBookings.length > 0 && (
            <div className="card">
              <div className="card-header"><span className="card-title">Past Bookings</span></div>
              <div className="card-body" style={{ padding: 0 }}>
                {pastBookings.slice(0, 5).map(b => (
                  <div key={b.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 20px', borderBottom: '1px solid #F1F5F9', opacity: .65 }}>
                    <CalendarDays size={15} style={{ color: 'var(--muted)', flexShrink: 0 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, color: 'var(--muted)' }}>{fmtWeek(b.week_start?.split('T')[0] || b.week_start)}</div>
                      <div style={{ fontSize: 11, color: 'var(--muted)' }}>{b.days?.map(d => DAY_SHORT[d]).join(' · ')}</div>
                    </div>
                    <div style={{ fontWeight: 600, fontSize: 12, color: 'var(--muted)' }}>K {parseFloat(b.total_cost).toLocaleString()}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {bookings.filter(b => b.status === 'confirmed').length === 0 && (
            <div className="empty" style={{ padding: 32 }}>
              <div className="empty-icon"><CalendarDays size={32} strokeWidth={1.5} /></div>
              <div className="empty-title">No bookings yet</div>
              <p className="text-muted text-sm" style={{ marginTop: 6 }}>Use the form to book your first OSHC week.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
