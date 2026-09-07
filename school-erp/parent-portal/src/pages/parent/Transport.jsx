import { useState, useEffect } from 'react'
import { Bus, MapPin, Clock, Phone, User, CheckCircle, XCircle } from 'lucide-react'
import api from '../../utils/api'

function TransportCard({ studentId, studentName }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get(`/transport/my-transport/${studentId}`)
      .then(r => setData(r.data))
      .catch(() => setData(null))
      .finally(() => setLoading(false))
  }, [studentId])

  if (loading) return <div className="loading" style={{ padding: 24 }}>Loading transport info...</div>

  if (!data?.assignment) {
    return (
      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">{studentName}</span>
        </div>
        <div className="card-body">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--muted)', fontSize: 13 }}>
            <Bus size={16} />
            <span>No transport assignment found for this student.</span>
          </div>
        </div>
      </div>
    )
  }

  const { assignment, location, manifest } = data

  return (
    <div className="card mb-4 fade-up">
      <div className="card-header">
        <span className="card-title">{studentName}</span>
        <span className="badge badge-blue" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <Bus size={11} /> On Bus
        </span>
      </div>
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>

        {/* Route */}
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
          <div style={{ width: 32, height: 32, borderRadius: 8, background: 'var(--blue-l)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Bus size={16} color="var(--blue)" />
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--muted)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.04em' }}>Route</div>
            <div style={{ fontWeight: 600, marginTop: 2 }}>{assignment.route_name || '—'}</div>
            {assignment.plate_number && (
              <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>Plate: {assignment.plate_number}</div>
            )}
          </div>
        </div>

        {/* Stop & pickup time */}
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
          <div style={{ width: 32, height: 32, borderRadius: 8, background: '#EFF6FF', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <MapPin size={16} color="#1C4ED8" />
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--muted)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.04em' }}>Pickup Stop</div>
            <div style={{ fontWeight: 600, marginTop: 2 }}>{assignment.stop_name || '—'}</div>
            {assignment.pickup_time && (
              <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2, display: 'flex', alignItems: 'center', gap: 4 }}>
                <Clock size={11} /> {assignment.pickup_time}
              </div>
            )}
          </div>
        </div>

        {/* Driver */}
        {(assignment.driver_name || assignment.driver_phone) && (
          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
            <div style={{ width: 32, height: 32, borderRadius: 8, background: 'var(--green-l)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <User size={16} color="var(--green)" />
            </div>
            <div>
              <div style={{ fontSize: 12, color: 'var(--muted)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.04em' }}>Driver</div>
              <div style={{ fontWeight: 600, marginTop: 2 }}>{assignment.driver_name || '—'}</div>
              {assignment.driver_phone && (
                <a href={`tel:${assignment.driver_phone}`} style={{ fontSize: 12, color: 'var(--blue)', display: 'flex', alignItems: 'center', gap: 4, marginTop: 2, textDecoration: 'none' }}>
                  <Phone size={11} /> {assignment.driver_phone}
                </a>
              )}
            </div>
          </div>
        )}

        {/* Today's status */}
        <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, display: 'flex', gap: 8 }}>
          <div style={{
            flex: 1, textAlign: 'center', padding: '10px 8px', borderRadius: 8,
            background: manifest?.boarded_at ? 'var(--green-l)' : 'var(--bg)',
            border: `1px solid ${manifest?.boarded_at ? '#A7F3D0' : 'var(--border)'}`,
          }}>
            {manifest?.boarded_at
              ? <CheckCircle size={16} color="var(--green)" style={{ margin: '0 auto 4px' }} />
              : <XCircle size={16} color="var(--muted)" style={{ margin: '0 auto 4px' }} />}
            <div style={{ fontSize: 11, fontWeight: 600, color: manifest?.boarded_at ? 'var(--green)' : 'var(--muted)' }}>
              {manifest?.boarded_at ? 'Boarded' : 'Not boarded'}
            </div>
            {manifest?.boarded_at && (
              <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 2 }}>
                {new Date(manifest.boarded_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </div>
            )}
          </div>
          <div style={{
            flex: 1, textAlign: 'center', padding: '10px 8px', borderRadius: 8,
            background: manifest?.dropped_at ? 'var(--blue-l)' : 'var(--bg)',
            border: `1px solid ${manifest?.dropped_at ? '#BFDBFE' : 'var(--border)'}`,
          }}>
            {manifest?.dropped_at
              ? <CheckCircle size={16} color="var(--blue)" style={{ margin: '0 auto 4px' }} />
              : <XCircle size={16} color="var(--muted)" style={{ margin: '0 auto 4px' }} />}
            <div style={{ fontSize: 11, fontWeight: 600, color: manifest?.dropped_at ? 'var(--blue)' : 'var(--muted)' }}>
              {manifest?.dropped_at ? 'Dropped off' : 'Not dropped'}
            </div>
            {manifest?.dropped_at && (
              <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 2 }}>
                {new Date(manifest.dropped_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </div>
            )}
          </div>
        </div>

        {/* Live location */}
        {location && (
          <a
            href={`https://maps.google.com/?q=${location.latitude},${location.longitude}`}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary btn-block"
            style={{ marginTop: 4 }}
          >
            <MapPin size={14} /> View bus on map
          </a>
        )}
      </div>
    </div>
  )
}

export default function ParentTransport() {
  const [children, setChildren] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get('/fees/family')
      .then(r => setChildren(r.data?.children ?? []))
      .catch(() => setChildren([]))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="loading">Loading...</div>

  return (
    <div className="fade-up">
      <div className="page-header">
        <h1 className="page-title">Transport</h1>
        <p className="page-subtitle">Bus assignments and live tracking for your children</p>
      </div>

      {children.length === 0 ? (
        <div className="card">
          <div className="card-body empty">
            <Bus size={32} style={{ margin: '0 auto 12px', opacity: .3 }} />
            <div className="empty-title">No children linked</div>
            <p className="text-sm text-muted">Contact the school office to link your children.</p>
          </div>
        </div>
      ) : (
        children.map(child => (
          <TransportCard
            key={child.student_id}
            studentId={child.student_id}
            studentName={`${child.first_name} ${child.last_name}`}
          />
        ))
      )}
    </div>
  )
}
