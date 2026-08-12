import { useState, useEffect, useRef } from 'react'
import { Bus, MapPin, Clock, User, AlertCircle, CheckCircle2, Navigation } from 'lucide-react'
import { useMe } from '../../hooks/useMe'
import api from '../../utils/api'

function StatCard({ label, value, icon: Icon }) {
  return (
    <div className="stat-card">
      <div className="stat-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {Icon && <Icon size={13} strokeWidth={2} />}{label}
      </div>
      <div className="stat-value">{value || '—'}</div>
    </div>
  )
}

const fmtTime = (t) => t ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : null

export default function StudentTransport() {
  const { me, loading: meLoading } = useMe()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const pollRef = useRef(null)

  const load = (studentId) => {
    setLoading(true)
    api.get(`/transport/my-transport/${studentId}`)
      .then(r => { setData(r.data); setError(null) })
      .catch(err => {
        if (err.response?.status === 404) {
          setData(null)
          setError('not_assigned')
        } else {
          setError('error')
        }
      })
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    if (!me?.id) return
    load(me.id)
    pollRef.current = setInterval(() => load(me.id), 10000)
    return () => clearInterval(pollRef.current)
  }, [me?.id])

  if (meLoading || loading) return (
    <div className="loading" style={{ padding: 48, textAlign: 'center' }}>Loading transport details…</div>
  )

  if (error === 'not_assigned') return (
    <div>
      <div className="page-header">
        <h1 className="page-title">My Transport</h1>
        <p className="page-subtitle">School bus assignment and tracking</p>
      </div>
      <div className="empty">
        <div className="empty-icon"><Bus size={32} strokeWidth={1.5} /></div>
        <div className="empty-title">No transport assigned</div>
        <p className="text-muted" style={{ marginTop: 8, textAlign: 'center' }}>
          You have not been assigned to a school bus route.<br />
          Please contact the school office if this is unexpected.
        </p>
      </div>
    </div>
  )

  if (error === 'error') return (
    <div>
      <div className="page-header">
        <h1 className="page-title">My Transport</h1>
        <p className="page-subtitle">School bus assignment and tracking</p>
      </div>
      <div className="alert alert-error">
        <AlertCircle size={15} strokeWidth={2} />
        Unable to load transport details. Please try again later.
      </div>
    </div>
  )

  const { assignment, route, driver, vehicle, boarding, location } = data || {}

  const getStatusColor = (status) => {
    switch (status) {
      case 'boarded':   return '#059669'
      case 'dropped':   return '#1C4ED8'
      case 'no_show':   return '#DC2626'
      default:          return '#6B7280'
    }
  }

  const getStatusLabel = (status) => {
    switch (status) {
      case 'boarded': return 'On Bus'
      case 'dropped': return 'Dropped Off'
      case 'no_show': return 'No Show'
      default:        return 'Not Yet Boarded'
    }
  }

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">My Transport</h1>
        <p className="page-subtitle">Live bus tracking — updates every 10 seconds</p>
      </div>

      {/* Current Status Banner */}
      {boarding && (
        <div className="card" style={{
          marginBottom: 16,
          background: `linear-gradient(135deg, ${getStatusColor(boarding.status)}18, ${getStatusColor(boarding.status)}08)`,
          borderLeft: `4px solid ${getStatusColor(boarding.status)}`,
        }}>
          <div className="card-body" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <CheckCircle2 size={24} strokeWidth={2} color={getStatusColor(boarding.status)} />
            <div>
              <div style={{ fontWeight: 700, fontSize: 16, color: getStatusColor(boarding.status) }}>
                {getStatusLabel(boarding.status)}
              </div>
              <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 2 }}>
                {boarding.status === 'boarded' && boarding.boarded_at && `Boarded at ${fmtTime(boarding.boarded_at)} from ${boarding.stop_name || 'your stop'}`}
                {boarding.status === 'dropped' && boarding.dropped_at && `Dropped off at ${fmtTime(boarding.dropped_at)} at ${boarding.stop_name || 'your stop'}`}
                {boarding.status === 'no_show' && 'You were marked absent from the bus today'}
                {!boarding.status && 'Waiting for bus — not yet boarded today'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Route Details */}
      <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', marginBottom: 16 }}>
        <StatCard label="Route" value={route?.name} icon={Bus} />
        <StatCard label="Your Stop" value={assignment?.stop_name} icon={MapPin} />
        <StatCard label="Driver" value={driver ? `${driver.first_name} ${driver.last_name}` : null} icon={User} />
        <StatCard label="Vehicle" value={vehicle?.plate_number} icon={Navigation} />
        <StatCard label="Pickup Time" value={assignment?.pickup_time} icon={Clock} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
        {/* Route Info */}
        <div className="card">
          <div className="card-header"><span className="card-title">Route Details</span></div>
          <div className="card-body">
            {route ? (
              <dl style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: '6px 12px', fontSize: 13 }}>
                <dt style={{ color: 'var(--muted)', fontWeight: 600 }}>Route Name</dt>
                <dd style={{ margin: 0 }}>{route.name}</dd>
                <dt style={{ color: 'var(--muted)', fontWeight: 600 }}>Description</dt>
                <dd style={{ margin: 0 }}>{route.description || '—'}</dd>
                <dt style={{ color: 'var(--muted)', fontWeight: 600 }}>Vehicle</dt>
                <dd style={{ margin: 0 }}>{vehicle?.make} {vehicle?.model} ({vehicle?.plate_number})</dd>
                <dt style={{ color: 'var(--muted)', fontWeight: 600 }}>Capacity</dt>
                <dd style={{ margin: 0 }}>{vehicle?.capacity ? `${vehicle.capacity} seats` : '—'}</dd>
                <dt style={{ color: 'var(--muted)', fontWeight: 600 }}>Driver</dt>
                <dd style={{ margin: 0 }}>
                  {driver ? `${driver.first_name} ${driver.last_name}` : '—'}
                  {driver?.phone && <span style={{ color: 'var(--muted)', marginLeft: 6 }}>· {driver.phone}</span>}
                </dd>
              </dl>
            ) : (
              <p className="text-muted" style={{ fontSize: 13 }}>No route details available.</p>
            )}
          </div>
        </div>

        {/* Live Location */}
        <div className="card">
          <div className="card-header">
            <span className="card-title">Live Bus Location</span>
            {location && (
              <span style={{ fontSize: 11, color: 'var(--muted)', marginLeft: 'auto' }}>
                Updated {fmtTime(location.updated_at)}
              </span>
            )}
          </div>
          <div className="card-body">
            {location ? (
              <div>
                <div style={{
                  background: 'var(--surface)',
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  padding: 16,
                  marginBottom: 12,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                }}>
                  <div style={{
                    width: 40, height: 40, borderRadius: '50%',
                    background: '#EFF6FF', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    <Bus size={20} strokeWidth={2} color="#1C4ED8" />
                  </div>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{vehicle?.plate_number || 'Bus'}</div>
                    <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
                      {location.status === 'in_transit' ? 'In Transit' :
                       location.status === 'at_stop'    ? 'At a Stop' :
                       location.status === 'idle'       ? 'Parked' : location.status}
                    </div>
                  </div>
                  <div style={{ marginLeft: 'auto', textAlign: 'right' }}>
                    <div style={{ fontSize: 11, color: 'var(--muted)' }}>Speed</div>
                    <div style={{ fontWeight: 600 }}>{location.speed ? `${location.speed} km/h` : '—'}</div>
                  </div>
                </div>
                <div style={{ fontSize: 12, color: 'var(--muted)', textAlign: 'center' }}>
                  <MapPin size={12} strokeWidth={2} style={{ display: 'inline', marginRight: 4 }} />
                  {location.lat && location.lng
                    ? `GPS: ${parseFloat(location.lat).toFixed(5)}, ${parseFloat(location.lng).toFixed(5)}`
                    : 'Coordinates not available'}
                </div>
              </div>
            ) : (
              <div className="empty" style={{ padding: '24px 0' }}>
                <div className="empty-icon"><Navigation size={28} strokeWidth={1.5} /></div>
                <div className="empty-title" style={{ fontSize: 14 }}>Location unavailable</div>
                <p className="text-muted" style={{ fontSize: 12, textAlign: 'center', margin: '4px 0 0' }}>
                  No live location data for this vehicle yet
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
