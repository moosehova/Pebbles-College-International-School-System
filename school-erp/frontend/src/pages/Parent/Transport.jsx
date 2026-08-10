import { useState, useEffect, useRef } from 'react'
import { Bus, CheckCircle2, Home } from 'lucide-react'
import api from '../../utils/api'
import useChildren from '../../hooks/useChildren'
import ChildPicker from '../../components/Shared/ChildPicker'

const timeAgo = (iso) => {
  const seconds = Math.floor((Date.now() - new Date(iso)) / 1000)
  if (seconds < 60) return `${seconds}s ago`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  return `${Math.floor(seconds / 3600)}h ago`
}

export default function ParentTransport() {
  const { children, loading, selectedId, selectedChild, selectChild } = useChildren()
  const [data, setData] = useState(null)
  const pollRef = useRef(null)

  const load = () => {
    if (!selectedId) return
    api.get(`/transport/my-transport/${selectedId}`).then(r => setData(r.data)).catch(() => setData(null))
  }

  useEffect(() => {
    load()
    clearInterval(pollRef.current)
    pollRef.current = setInterval(load, 10000)
    return () => clearInterval(pollRef.current)
  }, [selectedId])

  if (loading) return <div className="loading">Loading...</div>

  const assignment = data?.assignment
  const location = data?.location
  const mapsUrl = location ? `https://www.google.com/maps?q=${location.latitude},${location.longitude}` : null

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div>
          <h1 className="page-title">Bus Tracking</h1>
          <p className="page-subtitle">{selectedChild ? `${selectedChild.first_name} ${selectedChild.last_name}` : ''}</p>
        </div>
        <ChildPicker children={children} selectedId={selectedId} onChange={selectChild} />
      </div>

      {!assignment ? (
        <div className="empty">
          <div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}><Bus size={32} strokeWidth={1.5} /></div>
          <div className="empty-title">Not assigned to a bus route</div>
          <p className="text-muted text-sm">Contact the school office to arrange school transport.</p>
        </div>
      ) : (
        <>
          {data?.manifest && (data.manifest.boarded_at || data.manifest.dropped_at) && (
            <div className="alert alert-success mb-4 flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
              {data.manifest.boarded_at && <span className="flex items-center gap-2"><CheckCircle2 size={15} strokeWidth={2} /> Boarded at {new Date(data.manifest.boarded_at).toLocaleTimeString()}</span>}
              {data.manifest.boarded_at && data.manifest.dropped_at && <span>·</span>}
              {data.manifest.dropped_at && <span className="flex items-center gap-2"><Home size={15} strokeWidth={2} /> Dropped off at {new Date(data.manifest.dropped_at).toLocaleTimeString()}</span>}
            </div>
          )}

          <div className="card mb-4">
            <div className="card-header"><span className="card-title">Route Details</span></div>
            <div className="card-body">
              <div className="stat-grid" style={{ marginBottom: 0 }}>
                <div className="stat-card"><div className="stat-label">Route</div><div className="stat-value" style={{ fontSize: 16 }}>{assignment.route_name || '—'}</div></div>
                <div className="stat-card"><div className="stat-label">Stop</div><div className="stat-value" style={{ fontSize: 16 }}>{assignment.stop_name || '—'}</div></div>
                <div className="stat-card"><div className="stat-label">Pickup Time</div><div className="stat-value" style={{ fontSize: 16 }}>{assignment.pickup_time ? assignment.pickup_time.slice(0, 5) : '—'}</div></div>
                <div className="stat-card"><div className="stat-label">Vehicle</div><div className="stat-value" style={{ fontSize: 16 }}>{assignment.plate_number || '—'}</div></div>
              </div>
              <div style={{ marginTop: 16, fontSize: 12, color: 'var(--muted)' }}>
                Driver: {assignment.driver_name || 'TBA'} {assignment.driver_phone ? `· ${assignment.driver_phone}` : ''}
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header"><span className="card-title">Live Location</span></div>
            <div className="card-body">
              {!location ? (
                <p className="text-muted text-sm">No location updates yet — the driver hasn't started a trip.</p>
              ) : (
                <div>
                  <div className="alert alert-info">
                    <Bus size={16} strokeWidth={2} style={{ flexShrink: 0 }} /> Last seen {timeAgo(location.recorded_at)} at {parseFloat(location.latitude).toFixed(5)}, {parseFloat(location.longitude).toFixed(5)}
                  </div>
                  <a href={mapsUrl} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">Open in Maps</a>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
