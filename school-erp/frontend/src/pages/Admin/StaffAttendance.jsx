import { useState, useEffect } from 'react'
import { MapPin } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const todayStr = () => new Date().toISOString().split('T')[0]

export default function StaffAttendance() {
  const [date, setDate] = useState(todayStr())
  const [records, setRecords] = useState([])
  const [loading, setLoading] = useState(true)
  const [location, setLocation] = useState({ latitude: '', longitude: '', geofence_radius_m: 250 })
  const [locating, setLocating] = useState(false)

  useEffect(() => {
    api.get('/staff-attendance/school-location').then(r => setLocation({
      latitude: r.data.latitude ?? '',
      longitude: r.data.longitude ?? '',
      geofence_radius_m: r.data.geofence_radius_m ?? 250,
    })).catch(() => {})
  }, [])

  useEffect(() => {
    setLoading(true)
    api.get('/staff-attendance', { params: { date } }).then(r => setRecords(r.data.records)).catch(() => setRecords([])).finally(() => setLoading(false))
  }, [date])

  const useCurrentLocation = () => {
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocation(l => ({ ...l, latitude: pos.coords.latitude.toFixed(7), longitude: pos.coords.longitude.toFixed(7) }))
        setLocating(false)
      },
      (err) => { toast.error(err.message || 'Failed to get location'); setLocating(false) },
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }

  const saveLocation = async (e) => {
    e.preventDefault()
    try {
      await api.put('/staff-attendance/school-location', location)
      toast.success('Campus location saved')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to save location')
    }
  }

  const fmtTime = (t) => t ? new Date(t).toLocaleTimeString() : '—'

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Staff Attendance</h1>
        <p className="page-subtitle">Geo-verified daily check-in / check-out</p>
      </div>

      <div className="card mb-4">
        <div className="card-header"><span className="card-title">Campus Location (geofence)</span></div>
        <div className="card-body">
          <form onSubmit={saveLocation}>
            <div className="form-row">
              <div className="form-group"><label className="form-label">Latitude</label><input className="form-control" type="number" step="any" required value={location.latitude} onChange={e => setLocation({ ...location, latitude: e.target.value })} /></div>
              <div className="form-group"><label className="form-label">Longitude</label><input className="form-control" type="number" step="any" required value={location.longitude} onChange={e => setLocation({ ...location, longitude: e.target.value })} /></div>
            </div>
            <div className="form-row">
              <div className="form-group"><label className="form-label">Check-in radius (metres)</label><input className="form-control" type="number" min={20} value={location.geofence_radius_m} onChange={e => setLocation({ ...location, geofence_radius_m: e.target.value })} /></div>
              <div className="form-group" style={{ display: 'flex', alignItems: 'flex-end' }}>
                <button type="button" className="btn btn-secondary w-full" onClick={useCurrentLocation} disabled={locating}>{locating ? 'Locating...' : <><MapPin size={14} strokeWidth={2} /> Use my current location</>}</button>
              </div>
            </div>
            <button type="submit" className="btn btn-primary">Save campus location</button>
          </form>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <span className="card-title">Daily Report</span>
          <input className="form-control" type="date" style={{ maxWidth: 180 }} value={date} onChange={e => setDate(e.target.value)} />
        </div>
        <div className="table-wrap">
          <table style={{ minWidth: 480 }}>
            <thead><tr><th>Staff</th><th>Check-in</th><th>Check-out</th><th>Distance (in)</th><th>Status</th></tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={5} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</td></tr>
              ) : records.length === 0 ? (
                <tr><td colSpan={5} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No check-ins for this date</td></tr>
              ) : records.map(r => (
                <tr key={r.id}>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{r.first_name} {r.last_name}</td>
                  <td style={{ fontSize: 12 }}>{fmtTime(r.check_in_at)}</td>
                  <td style={{ fontSize: 12 }}>{fmtTime(r.check_out_at)}</td>
                  <td style={{ fontSize: 12 }}>
                    {r.check_in_distance_m}m {r.check_in_within_geofence ? <span className="badge badge-green">on campus</span> : <span className="badge badge-red">outside</span>}
                  </td>
                  <td><span className={`badge ${r.status === 'late' ? 'badge-amber' : 'badge-green'}`} style={{ textTransform: 'capitalize' }}>{r.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
