import { useState, useEffect } from 'react'
import { MapPin, CheckCircle2 } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

function getPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Geolocation is not supported by this browser'))
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      (err) => reject(new Error(err.message || 'Failed to get your location')),
      { enableHighAccuracy: true, timeout: 10000 }
    )
  })
}

export default function StaffCheckIn() {
  const [status, setStatus] = useState(null) // { today, history }
  const [loading, setLoading] = useState(true)
  const [working, setWorking] = useState(false)

  const load = () => {
    api.get('/staff-attendance/me').then(r => setStatus(r.data)).catch(() => setStatus(null)).finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [])

  const handleCheckIn = async () => {
    setWorking(true)
    try {
      const { lat, lng } = await getPosition()
      await api.post('/staff-attendance/check-in', { lat, lng })
      toast.success('Checked in!')
      load()
    } catch (err) {
      toast.error(err.response?.data?.error || err.message || 'Check-in failed')
    } finally {
      setWorking(false)
    }
  }

  const handleCheckOut = async () => {
    setWorking(true)
    try {
      const { lat, lng } = await getPosition()
      await api.post('/staff-attendance/check-out', { lat, lng })
      toast.success('Checked out!')
      load()
    } catch (err) {
      toast.error(err.response?.data?.error || err.message || 'Check-out failed')
    } finally {
      setWorking(false)
    }
  }

  if (loading) return null

  const today = status?.today

  return (
    <div className="card mb-4">
      <div className="card-header"><span className="card-title">Attendance Check-in</span></div>
      <div className="card-body">
        {!today ? (
          <div className="flex justify-between items-center staff-checkin-row">
            <div style={{ fontSize: 13, color: 'var(--muted)' }}>You haven't checked in today.</div>
            <button className="btn btn-primary" onClick={handleCheckIn} disabled={working}>{working ? 'Locating...' : <><MapPin size={14} strokeWidth={2} /> Check in</>}</button>
          </div>
        ) : !today.check_out_at ? (
          <div className="flex justify-between items-center">
            <div>
              <div style={{ fontSize: 13, fontWeight: 600 }}>
                Checked in at {new Date(today.check_in_at).toLocaleTimeString()}
                {today.status === 'late' && <span className="badge badge-amber" style={{ marginLeft: 8 }}>Late</span>}
              </div>
              <div style={{ fontSize: 11, color: 'var(--muted)' }}>{today.check_in_distance_m}m from campus</div>
            </div>
            <button className="btn btn-secondary" onClick={handleCheckOut} disabled={working}>{working ? 'Locating...' : <><MapPin size={14} strokeWidth={2} /> Check out</>}</button>
          </div>
        ) : (
          <div className="flex items-center gap-2" style={{ fontSize: 13 }}>
            <CheckCircle2 size={16} strokeWidth={2} color="var(--green)" />
            Checked in {new Date(today.check_in_at).toLocaleTimeString()} · Checked out {new Date(today.check_out_at).toLocaleTimeString()}
          </div>
        )}
      </div>
    </div>
  )
}
