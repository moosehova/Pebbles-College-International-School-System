import { useState, useEffect, useRef, useCallback } from 'react'
import {
  MapPin, Square, Bus, StopCircle, Navigation, Clock, Users,
  AlertTriangle, Radio, CheckCircle2, Circle, WifiOff, RefreshCw,
} from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

// ── Offline queue helpers ─────────────────────────────────────────────
const QUEUE_KEY = 'bus_boarding_queue_v1'

function getQueue() {
  try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]') } catch { return [] }
}
function enqueue(event) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify([...getQueue(), event]))
}
function removeFromQueue(ids) {
  const q = getQueue().filter(e => !ids.includes(e._id))
  if (q.length) localStorage.setItem(QUEUE_KEY, JSON.stringify(q))
  else localStorage.removeItem(QUEUE_KEY)
}
let _qid = 0
function makeQueueId() { return `${Date.now()}-${++_qid}` }

const PING_INTERVAL_MS = 10000

function fmtTime(t) {
  if (!t) return null
  return new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

function elapsedStr(startDate) {
  if (!startDate) return ''
  const totalMins = Math.floor((Date.now() - startDate.getTime()) / 60000)
  const hrs = Math.floor(totalMins / 60)
  return hrs > 0 ? `${hrs}h ${totalMins % 60}m` : `${totalMins}m`
}

function ComplianceBadge({ label, date }) {
  if (!date) return null
  const daysLeft = Math.ceil((new Date(date) - Date.now()) / 86400000)
  if (daysLeft > 30) return null
  const expired = daysLeft < 0
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 3,
      padding: '3px 9px', borderRadius: 10, fontSize: 10, fontWeight: 700,
      background: expired ? 'rgba(220,38,38,.25)' : 'rgba(245,158,11,.25)',
      color: expired ? '#FCA5A5' : '#FDE68A',
      marginRight: 5, marginTop: 4,
    }}>
      <AlertTriangle size={9} strokeWidth={2.5} />
      {label}: {expired ? `EXPIRED ${Math.abs(daysLeft)}d ago` : `${daysLeft}d left`}
    </span>
  )
}

function ProgressBar({ value, max, color, label }) {
  const pct = max > 0 ? Math.round(value / max * 100) : 0
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4, color: 'rgba(255,255,255,.6)' }}>
        <span style={{ fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.04em' }}>{label}</span>
        <span style={{ fontWeight: 800, color: '#fff' }}>{value}<span style={{ opacity: .5 }}>/{max}</span></span>
      </div>
      <div style={{ height: 5, borderRadius: 3, background: 'rgba(255,255,255,.12)', overflow: 'hidden' }}>
        <div style={{
          height: '100%', width: `${pct}%`, borderRadius: 3,
          background: color, transition: 'width .5s ease',
        }} />
      </div>
    </div>
  )
}

export default function DriverDashboard() {
  const [info, setInfo] = useState(null)
  const [loading, setLoading] = useState(true)
  const [tracking, setTracking] = useState(false)
  const [tripStart, setTripStart] = useState(null)
  const [, tick] = useState(0)
  const [lastPing, setLastPing] = useState(null)
  const [roster, setRoster] = useState([])
  const [isMobile, setIsMobile] = useState(() => window.innerWidth < 640)
  const [isOnline, setIsOnline] = useState(navigator.onLine)
  const [pendingCount, setPendingCount] = useState(() => getQueue().length)
  const [syncing, setSyncing] = useState(false)
  const watchIdRef = useRef(null)
  const lastSentRef = useRef(0)
  const tripStartRef = useRef(null)

  const loadRoster = useCallback(() => {
    api.get('/transport/manifest/today')
      .then(r => setRoster(r.data.roster || []))
      .catch(() => {})
  }, [])

  // Flush queued boarding events to the server
  const syncQueue = useCallback(async (quiet = false) => {
    const queue = getQueue()
    if (!queue.length) return
    setSyncing(true)
    const synced = []
    for (const event of queue) {
      try {
        if (event.type === 'board') await api.post(`/transport/manifest/${event.studentId}/board`)
        if (event.type === 'drop') await api.post(`/transport/manifest/${event.studentId}/drop`)
        synced.push(event._id)
      } catch {
        break // stop on first network error — will retry next online event
      }
    }
    if (synced.length) {
      removeFromQueue(synced)
      setPendingCount(getQueue().length)
      if (!quiet) toast.success(`${synced.length} offline event${synced.length > 1 ? 's' : ''} synced`)
      loadRoster()
    }
    setSyncing(false)
  }, [loadRoster])

  useEffect(() => {
    api.get('/transport/my-vehicle')
      .then(r => setInfo(r.data))
      .catch(() => setInfo(null))
      .finally(() => setLoading(false))
    loadRoster()

    const onResize = () => setIsMobile(window.innerWidth < 640)
    const onOnline = () => { setIsOnline(true); syncQueue() }
    const onOffline = () => setIsOnline(false)

    window.addEventListener('resize', onResize)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      stopTrackingCleanup()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [loadRoster, syncQueue])

  // Re-render elapsed timer every 30s while tracking
  useEffect(() => {
    if (!tracking) return
    const t = setInterval(() => tick(n => n + 1), 30000)
    return () => clearInterval(t)
  }, [tracking])

  // Optimistic board/drop — queues event if offline, lets UI feel instant
  const handleBoard = async (studentId) => {
    // Optimistic update
    setRoster(r => r.map(s => s.student_id === studentId ? { ...s, boarded_at: new Date().toISOString() } : s))
    try {
      await api.post(`/transport/manifest/${studentId}/board`)
      loadRoster()
    } catch {
      if (!navigator.onLine) {
        const ev = { _id: makeQueueId(), type: 'board', studentId, at: new Date().toISOString() }
        enqueue(ev)
        setPendingCount(getQueue().length)
        toast('Saved offline — will sync when signal returns', { icon: '📶' })
      } else {
        setRoster(r => r.map(s => s.student_id === studentId ? { ...s, boarded_at: null } : s))
        toast.error('Failed to mark boarded')
      }
    }
  }

  const handleDrop = async (studentId) => {
    setRoster(r => r.map(s => s.student_id === studentId ? { ...s, dropped_at: new Date().toISOString() } : s))
    try {
      await api.post(`/transport/manifest/${studentId}/drop`)
      loadRoster()
    } catch {
      if (!navigator.onLine) {
        const ev = { _id: makeQueueId(), type: 'drop', studentId, at: new Date().toISOString() }
        enqueue(ev)
        setPendingCount(getQueue().length)
        toast('Saved offline — will sync when signal returns', { icon: '📶' })
      } else {
        setRoster(r => r.map(s => s.student_id === studentId ? { ...s, dropped_at: null } : s))
        toast.error('Failed to mark dropped off')
      }
    }
  }

  const sendLocation = async (lat, lng) => {
    try {
      await api.post('/transport/location', { lat, lng })
      setLastPing({ lat, lng, at: new Date() })
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to send location')
    }
  }

  const startTracking = () => {
    if (!navigator.geolocation) return toast.error('Geolocation not supported by this browser')
    const now = new Date()
    setTracking(true)
    setTripStart(now)
    tripStartRef.current = now
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const t = Date.now()
        if (t - lastSentRef.current >= PING_INTERVAL_MS) {
          lastSentRef.current = t
          sendLocation(pos.coords.latitude, pos.coords.longitude)
        }
      },
      (err) => toast.error(err.message || 'Location error'),
      { enableHighAccuracy: true, maximumAge: 5000 }
    )
    toast.success('Trip started — sharing live location')
  }

  const stopTrackingCleanup = () => {
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current)
      watchIdRef.current = null
    }
  }

  const handleStop = () => {
    stopTrackingCleanup()
    setTracking(false)
    setTripStart(null)
    tripStartRef.current = null
    toast('Trip ended', { icon: <StopCircle size={18} color="#DC2626" /> })
  }

  if (loading) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 64 }}>
      <div className="loading">Loading…</div>
    </div>
  )

  if (!info) {
    return (
      <div>
        <div className="page-header">
          <h1 className="page-title">Driver Dashboard</h1>
        </div>
        <div className="empty">
          <div className="empty-icon"><Bus size={40} strokeWidth={1.5} /></div>
          <div className="empty-title">No vehicle assigned</div>
          <p className="text-muted" style={{ textAlign: 'center', marginTop: 8, fontSize: 13 }}>
            Contact the school admin to assign a vehicle and route to your account.
          </p>
        </div>
      </div>
    )
  }

  const { vehicle, route, stops } = info
  const boarded = roster.filter(s => s.boarded_at)
  const dropped = roster.filter(s => s.dropped_at)
  const waiting = roster.filter(s => !s.boarded_at)

  const insExpiring = vehicle.insurance_expiry &&
    Math.ceil((new Date(vehicle.insurance_expiry) - Date.now()) / 86400000) <= 30
  const taxExpiring = vehicle.road_tax_expiry &&
    Math.ceil((new Date(vehicle.road_tax_expiry) - Date.now()) / 86400000) <= 30
  const svcExpiring = vehicle.next_service_date &&
    Math.ceil((new Date(vehicle.next_service_date) - Date.now()) / 86400000) <= 30

  return (
    <div>
      {/* ── Offline / sync banner ───────────────────────────────── */}
      {(!isOnline || pendingCount > 0) && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 10,
          background: isOnline ? '#FEF3C7' : '#1E293B',
          border: `1px solid ${isOnline ? '#FDE68A' : '#334155'}`,
          borderRadius: 10, padding: '10px 16px', marginBottom: 12,
          color: isOnline ? '#92400E' : '#CBD5E1', fontSize: 13,
        }}>
          <WifiOff size={15} strokeWidth={2} style={{ flexShrink: 0, color: isOnline ? '#D97706' : '#64748B' }} />
          <span style={{ flex: 1 }}>
            {isOnline
              ? `Back online — ${pendingCount} event${pendingCount !== 1 ? 's' : ''} waiting to sync`
              : `No signal — boarding events will save and upload when connection returns`}
          </span>
          {isOnline && pendingCount > 0 && (
            <button onClick={() => syncQueue()} disabled={syncing}
              style={{ display: 'flex', alignItems: 'center', gap: 5, background: '#D97706', color: '#fff', border: 'none', borderRadius: 6, padding: '5px 12px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
              <RefreshCw size={12} strokeWidth={2} style={syncing ? { animation: 'spin 1s linear infinite' } : {}} />
              {syncing ? 'Syncing…' : 'Sync now'}
            </button>
          )}
        </div>
      )}

      {/* ── Vehicle Hero ─────────────────────────────────────────── */}
      <div style={{
        background: 'linear-gradient(135deg, #1E3A8A 0%, #1C4ED8 60%, #2563EB 100%)',
        borderRadius: 14, padding: '20px 24px', marginBottom: 14, color: '#fff',
        position: 'relative', overflow: 'hidden',
      }}>
        {/* Decorative circles */}
        <div style={{ position: 'absolute', right: -24, top: -24, width: 160, height: 160, borderRadius: '50%', background: 'rgba(255,255,255,.05)', pointerEvents: 'none' }} />
        <div style={{ position: 'absolute', right: 48, top: 40, width: 80, height: 80, borderRadius: '50%', background: 'rgba(255,255,255,.04)', pointerEvents: 'none' }} />

        <div style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.1em', color: 'rgba(255,255,255,.5)', marginBottom: 4 }}>
              Your Vehicle
            </div>
            <div style={{ fontSize: 26, fontWeight: 900, letterSpacing: '-.01em', fontFamily: 'monospace', lineHeight: 1 }}>
              {vehicle.plate_number}
            </div>
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,.6)', marginTop: 4 }}>
              {vehicle.capacity} seat capacity
            </div>
            {route && (
              <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span style={{
                  background: 'rgba(255,255,255,.12)', border: '1px solid rgba(255,255,255,.15)',
                  padding: '4px 11px', borderRadius: 20, fontSize: 12, fontWeight: 600,
                  display: 'flex', alignItems: 'center', gap: 5,
                }}>
                  <Bus size={11} strokeWidth={2} /> {route.name}
                </span>
                <span style={{ fontSize: 12, color: 'rgba(255,255,255,.45)' }}>{stops.length} stops</span>
              </div>
            )}
          </div>

          {/* Live status pill */}
          <div style={{
            display: 'flex', alignItems: 'center', gap: 7,
            background: tracking ? 'rgba(16,185,129,.2)' : 'rgba(255,255,255,.08)',
            border: `1px solid ${tracking ? 'rgba(16,185,129,.45)' : 'rgba(255,255,255,.12)'}`,
            borderRadius: 20, padding: '7px 14px', alignSelf: 'flex-start',
          }}>
            <span style={{
              width: 7, height: 7, borderRadius: '50%', flexShrink: 0,
              background: tracking ? '#10B981' : 'rgba(255,255,255,.25)',
              boxShadow: tracking ? '0 0 0 3px rgba(16,185,129,.25)' : 'none',
            }} />
            <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '.05em', color: tracking ? '#6EE7B7' : 'rgba(255,255,255,.4)' }}>
              {tracking ? 'LIVE' : 'OFFLINE'}
            </span>
          </div>
        </div>

        {/* Compliance warnings */}
        {(insExpiring || taxExpiring || svcExpiring) && (
          <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid rgba(255,255,255,.1)' }}>
            <ComplianceBadge label="Insurance" date={vehicle.insurance_expiry} />
            <ComplianceBadge label="Road Tax" date={vehicle.road_tax_expiry} />
            <ComplianceBadge label="Service" date={vehicle.next_service_date} />
          </div>
        )}
      </div>

      {/* ── Active Trip Banner ───────────────────────────────────── */}
      {tracking ? (
        <div style={{
          background: 'linear-gradient(135deg, #064E3B 0%, #065F46 100%)',
          borderRadius: 14, padding: '18px 20px', marginBottom: 14, color: '#fff',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{
                display: 'flex', alignItems: 'center', gap: 5,
                background: '#10B981', color: '#fff',
                padding: '3px 10px', borderRadius: 20,
                fontSize: 10, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.08em',
              }}>
                <Radio size={10} strokeWidth={2.5} /> Active Trip
              </span>
              {tripStart && (
                <>
                  <span style={{ fontSize: 12, color: 'rgba(255,255,255,.5)' }}>
                    Started {fmtTime(tripStart)}
                  </span>
                  <span style={{ fontSize: 12, color: 'rgba(255,255,255,.3)' }}>·</span>
                  <span style={{ fontSize: 12, color: 'rgba(255,255,255,.7)', fontWeight: 600 }}>
                    {elapsedStr(tripStart)} elapsed
                  </span>
                </>
              )}
            </div>
            <button
              onClick={handleStop}
              style={{
                display: 'flex', alignItems: 'center', gap: 6,
                background: '#DC2626', color: '#fff',
                border: 'none', borderRadius: 8,
                padding: '8px 16px', fontSize: 12, fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <Square size={12} strokeWidth={2} fill="currentColor" /> End Trip
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <ProgressBar value={boarded.length} max={roster.length} color="#34D399" label="Boarding" />
            <ProgressBar value={dropped.length} max={roster.length} color="#60A5FA" label="Drop-off" />
          </div>

          {lastPing && (
            <div style={{ marginTop: 10, fontSize: 11, color: 'rgba(255,255,255,.4)', display: 'flex', alignItems: 'center', gap: 4, overflow: 'hidden' }}>
              <Navigation size={10} strokeWidth={2} style={{ flexShrink: 0 }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                Last ping: {lastPing.lat.toFixed(3)}, {lastPing.lng.toFixed(3)} at {fmtTime(lastPing.at)}
              </span>
            </div>
          )}
        </div>
      ) : (
        /* ── Pre-trip CTA ───────────────────────────────────────── */
        <div style={{
          background: 'var(--card)', border: '1px solid var(--border)',
          borderRadius: 14, padding: '16px 20px', marginBottom: 14,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          flexWrap: 'wrap', gap: 12,
        }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink)', marginBottom: 3 }}>
              Ready to start today's trip?
            </div>
            <div style={{ fontSize: 13, color: 'var(--muted)' }}>
              {roster.length > 0
                ? `${roster.length} student${roster.length !== 1 ? 's' : ''} on roster`
                : 'No students on roster today'
              }
              {stops.length > 0 && ` · ${stops.length} stop${stops.length !== 1 ? 's' : ''}`}
            </div>
          </div>
          <button
            onClick={startTracking}
            style={{
              display: 'flex', alignItems: 'center', gap: 7,
              background: '#1C4ED8', color: '#fff',
              border: 'none', borderRadius: 8,
              padding: '10px 20px', fontSize: 14, fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <Navigation size={16} strokeWidth={2} /> Start Trip
          </button>
        </div>
      )}

      {/* ── Quick Stats Row ──────────────────────────────────────── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(90px, 1fr))', gap: 10, marginBottom: 14 }}>
        {[
          { label: 'Waiting', count: waiting.length, color: '#64748B', bg: 'var(--surface)' },
          { label: 'On Bus', count: boarded.length - dropped.length, color: '#059669', bg: '#F0FDF4' },
          { label: 'Dropped', count: dropped.length, color: '#1C4ED8', bg: '#EFF6FF' },
        ].map(item => (
          <div key={item.label} style={{
            background: item.bg, borderRadius: 10, padding: '12px 14px',
            border: '1px solid var(--border)', textAlign: 'center',
          }}>
            <div style={{ fontSize: 22, fontWeight: 800, color: item.color, lineHeight: 1 }}>
              {Math.max(0, item.count)}
            </div>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.04em' }}>
              {item.label}
            </div>
          </div>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 240px', gap: 14, alignItems: 'start' }}>
        {/* ── Roster ──────────────────────────────────────────────── */}
        <div className="card" style={{ overflow: 'hidden' }}>
          <div className="card-header" style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface)' }}>
            <span className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <Users size={14} strokeWidth={2} /> Today's Roster
            </span>
          </div>

          {roster.length === 0 ? (
            <div className="card-body">
              <div className="empty" style={{ padding: '24px 0' }}>
                <div className="empty-icon"><Users size={28} strokeWidth={1.5} /></div>
                <div className="empty-title" style={{ fontSize: 13 }}>No students assigned to your route</div>
              </div>
            </div>
          ) : (
            roster.map((s, idx) => {
              const isDropped = !!s.dropped_at
              const isBoarded = !!s.boarded_at && !isDropped
              const accentColor = isDropped ? '#3B82F6' : isBoarded ? '#10B981' : 'transparent'
              const rowBg = isDropped
                ? 'rgba(59,130,246,.04)'
                : isBoarded
                ? 'rgba(16,185,129,.04)'
                : 'transparent'

              return (
                <div key={s.student_id} style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: isMobile ? '10px 12px' : '11px 16px',
                  borderBottom: idx < roster.length - 1 ? '1px solid var(--border)' : 'none',
                  borderLeft: `3px solid ${accentColor}`,
                  background: rowBg,
                  opacity: isDropped ? 0.6 : 1,
                  transition: 'opacity .2s',
                }}>
                  {/* Status icon */}
                  <div style={{ flexShrink: 0 }}>
                    {isDropped
                      ? <CheckCircle2 size={18} strokeWidth={2} color="#3B82F6" />
                      : isBoarded
                      ? <CheckCircle2 size={18} strokeWidth={2} color="#10B981" />
                      : <Circle size={18} strokeWidth={1.5} color="#CBD5E1" />
                    }
                  </div>

                  {/* Info */}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--ink)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {s.first_name} {s.last_name}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 2, flexWrap: 'wrap' }}>
                      {s.stop_name && (
                        <span style={{ fontSize: 11, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 3 }}>
                          <MapPin size={9} strokeWidth={2} /> {s.stop_name}
                        </span>
                      )}
                      {s.boarded_at && (
                        <span style={{
                          fontSize: 10, fontWeight: 700,
                          background: '#D1FAE5', color: '#065F46',
                          padding: '1px 6px', borderRadius: 8,
                        }}>
                          ✓ Boarded {fmtTime(s.boarded_at)}
                        </span>
                      )}
                      {s.dropped_at && (
                        <span style={{
                          fontSize: 10, fontWeight: 700,
                          background: '#DBEAFE', color: '#1E40AF',
                          padding: '1px 6px', borderRadius: 8,
                        }}>
                          ✓ Dropped {fmtTime(s.dropped_at)}
                        </span>
                      )}
                      {!s.boarded_at && (
                        <span style={{ fontSize: 11, color: 'var(--muted)' }}>Awaiting</span>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div style={{ flexShrink: 0 }}>
                    {!s.boarded_at && (
                      <button
                        onClick={() => handleBoard(s.student_id)}
                        style={{
                          padding: isMobile ? '5px 10px' : '6px 14px',
                          borderRadius: 7, fontSize: isMobile ? 11 : 12, fontWeight: 700,
                          background: '#1C4ED8', color: '#fff', border: 'none', cursor: 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        Board
                      </button>
                    )}
                    {s.boarded_at && !s.dropped_at && (
                      <button
                        onClick={() => handleDrop(s.student_id)}
                        style={{
                          padding: isMobile ? '5px 8px' : '6px 14px',
                          borderRadius: 7, fontSize: isMobile ? 11 : 12, fontWeight: 700,
                          background: '#059669', color: '#fff', border: 'none', cursor: 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {isMobile ? 'Drop' : 'Drop off'}
                      </button>
                    )}
                    {s.dropped_at && (
                      <span style={{ fontSize: 12, color: 'var(--muted)' }}>Done</span>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>

        {/* ── Route Stop Timeline ──────────────────────────────── */}
        <div className="card">
          <div className="card-header" style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface)' }}>
            <span className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <MapPin size={14} strokeWidth={2} /> Route Stops
            </span>
          </div>
          <div className="card-body" style={{ padding: '16px' }}>
            {stops.length === 0 ? (
              <p style={{ color: 'var(--muted)', fontSize: 13 }}>No stops configured</p>
            ) : (
              <div style={{ position: 'relative', paddingLeft: 22 }}>
                {/* Vertical connector line */}
                <div style={{
                  position: 'absolute', left: 6, top: 8, bottom: 8,
                  width: 2, background: 'var(--border)', borderRadius: 2,
                }} />

                {stops.map((s, i) => {
                  const isFirst = i === 0
                  const isLast = i === stops.length - 1
                  const dotColor = isFirst ? '#1C4ED8' : isLast ? '#DC2626' : 'var(--muted)'
                  const dotBg = isFirst ? '#DBEAFE' : isLast ? '#FEE2E2' : 'var(--border)'

                  return (
                    <div key={s.id} style={{
                      position: 'relative',
                      display: 'flex', flexDirection: 'column',
                      marginBottom: i < stops.length - 1 ? 16 : 0,
                    }}>
                      {/* Stop dot */}
                      <div style={{
                        position: 'absolute', left: -22, top: 2,
                        width: 14, height: 14, borderRadius: '50%',
                        background: dotBg,
                        border: `2px solid ${dotColor}`,
                      }} />

                      <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink)', lineHeight: 1.3 }}>
                        {s.name}
                      </div>
                      {s.pickup_time && (
                        <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2, display: 'flex', alignItems: 'center', gap: 3 }}>
                          <Clock size={9} strokeWidth={2} />
                          {s.pickup_time.slice(0, 5)}
                        </div>
                      )}
                      {isFirst && (
                        <div style={{ fontSize: 10, color: '#1C4ED8', fontWeight: 700, marginTop: 2 }}>START</div>
                      )}
                      {isLast && (
                        <div style={{ fontSize: 10, color: '#DC2626', fontWeight: 700, marginTop: 2 }}>END</div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {route && (
            <div style={{ padding: '12px 16px', borderTop: '1px solid var(--border)', background: 'var(--surface)' }}>
              <div style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 4 }}>Route</div>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)' }}>{route.name}</div>
              {route.description && (
                <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>{route.description}</div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
