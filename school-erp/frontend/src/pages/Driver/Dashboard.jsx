import { useState, useEffect, useRef } from 'react'
import { MapPin, Square, Bus, StopCircle } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const PING_INTERVAL_MS = 10000

export default function DriverDashboard() {
  const [info, setInfo] = useState(null)
  const [loading, setLoading] = useState(true)
  const [tracking, setTracking] = useState(false)
  const [lastPing, setLastPing] = useState(null)
  const [roster, setRoster] = useState([])
  const watchIdRef = useRef(null)
  const lastSentRef = useRef(0)

  const loadRoster = () => {
    api.get('/transport/manifest/today').then(r => setRoster(r.data.roster)).catch(() => setRoster([]))
  }

  useEffect(() => {
    api.get('/transport/my-vehicle').then(r => setInfo(r.data)).catch(() => setInfo(null)).finally(() => setLoading(false))
    loadRoster()
    return () => stopTracking()
  }, [])

  const handleBoard = async (studentId) => {
    try { await api.post(`/transport/manifest/${studentId}/board`); loadRoster() } catch { toast.error('Failed to mark boarded') }
  }
  const handleDrop = async (studentId) => {
    try { await api.post(`/transport/manifest/${studentId}/drop`); loadRoster() } catch { toast.error('Failed to mark dropped off') }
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
    if (!navigator.geolocation) return toast.error('Geolocation is not supported by this browser')
    setTracking(true)
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now()
        if (now - lastSentRef.current >= PING_INTERVAL_MS) {
          lastSentRef.current = now
          sendLocation(pos.coords.latitude, pos.coords.longitude)
        }
      },
      (err) => toast.error(err.message || 'Location error'),
      { enableHighAccuracy: true, maximumAge: 5000 }
    )
    toast.success('Trip started — sharing live location')
  }

  const stopTracking = () => {
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current)
      watchIdRef.current = null
    }
    setTracking(false)
  }

  const handleStop = () => {
    stopTracking()
    toast('Trip ended', { icon: <StopCircle size={18} color="#DC2626" /> })
  }

  if (loading) return <div className="loading">Loading...</div>

  if (!info) {
    return <div className="empty"><div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}><Bus size={32} strokeWidth={1.5} /></div><div className="empty-title">No vehicle assigned to your account</div></div>
  }

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Driver Dashboard</h1>
        <p className="page-subtitle">{info.vehicle.plate_number} {info.route ? `— ${info.route.name}` : ''}</p>
      </div>

      <div className="card mb-4">
        <div className="card-body flex justify-between items-center" style={{ flexWrap: 'wrap', gap: 16 }}>
          <div>
            <div className="flex items-center gap-2" style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: tracking ? 'var(--green)' : '#CBD5E1', flexShrink: 0 }} />
              {tracking ? 'Trip in progress — sharing live location' : 'Not currently tracking'}
            </div>
            {lastPing && (
              <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                Last sent {lastPing.at.toLocaleTimeString()} · {lastPing.lat.toFixed(5)}, {lastPing.lng.toFixed(5)}
              </div>
            )}
          </div>
          {!tracking ? (
            <button className="btn btn-primary" onClick={startTracking}><MapPin size={15} strokeWidth={2} /> Start trip</button>
          ) : (
            <button className="btn btn-danger" onClick={handleStop}><Square size={13} strokeWidth={2} fill="currentColor" /> End trip</button>
          )}
        </div>
      </div>

      <div className="card mb-4">
        <div className="card-header"><span className="card-title">Today's Roster</span></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Student</th><th>Stop</th><th>Boarded</th><th>Dropped off</th><th></th></tr></thead>
            <tbody>
              {roster.length === 0 ? (
                <tr><td colSpan={5} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No students assigned to your route</td></tr>
              ) : roster.map(s => (
                <tr key={s.student_id}>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{s.first_name} {s.last_name}</td>
                  <td style={{ fontSize: 12 }}>{s.stop_name || '—'}</td>
                  <td>{s.boarded_at ? <span className="badge badge-green">{new Date(s.boarded_at).toLocaleTimeString()}</span> : '—'}</td>
                  <td>{s.dropped_at ? <span className="badge badge-blue">{new Date(s.dropped_at).toLocaleTimeString()}</span> : '—'}</td>
                  <td>
                    <div className="flex gap-2">
                      <button className="btn btn-secondary btn-sm" onClick={() => handleBoard(s.student_id)} disabled={!!s.boarded_at}>Board</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => handleDrop(s.student_id)} disabled={!s.boarded_at || !!s.dropped_at}>Drop off</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="card-title">Route Stops</span></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>#</th><th>Stop</th><th>Pickup Time</th></tr></thead>
            <tbody>
              {info.stops.length === 0 ? (
                <tr><td colSpan={3} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No stops configured for this route</td></tr>
              ) : info.stops.map(s => (
                <tr key={s.id}>
                  <td>{s.sequence_order}</td>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{s.name}</td>
                  <td style={{ fontSize: 12 }}>{s.pickup_time ? s.pickup_time.slice(0, 5) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
