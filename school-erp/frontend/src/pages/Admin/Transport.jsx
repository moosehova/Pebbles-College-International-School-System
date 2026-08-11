import { useState, useEffect } from 'react'
import { Plus, Pencil, AlertTriangle } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const EMPTY_VEHICLE = {
  plate_number: '', capacity: 30, driver_name: '', driver_phone: '', driver_email: '', driver_password: '',
  insurance_expiry: '', road_tax_expiry: '', last_service_date: '', next_service_date: '',
}
const EMPTY_ROUTE = { name: '', description: '', vehicle_id: '', monthly_fee: '' }

export default function Transport() {
  const [vehicles, setVehicles] = useState([])
  const [routes, setRoutes] = useState([])
  const [assignments, setAssignments] = useState([])
  const [students, setStudents] = useState([])
  const [alerts, setAlerts] = useState([])

  const [showVehicleForm, setShowVehicleForm] = useState(false)
  const [editingVehicleId, setEditingVehicleId] = useState(null)
  const [vehicleForm, setVehicleForm] = useState(EMPTY_VEHICLE)

  const [showRouteForm, setShowRouteForm] = useState(false)
  const [editingRouteId, setEditingRouteId] = useState(null)
  const [routeForm, setRouteForm] = useState(EMPTY_ROUTE)

  const [stopForms, setStopForms] = useState({}) // routeId -> { name, latitude, longitude, pickup_time }

  const [assignForm, setAssignForm] = useState({ student_id: '', route_id: '', stop_id: '' })

  const load = () => {
    api.get('/transport/vehicles').then(r => setVehicles(r.data)).catch(() => setVehicles([]))
    api.get('/transport/routes').then(r => setRoutes(r.data)).catch(() => setRoutes([]))
    api.get('/transport/assignments').then(r => setAssignments(r.data)).catch(() => setAssignments([]))
    api.get('/transport/alerts').then(r => setAlerts(r.data)).catch(() => setAlerts([]))
  }

  useEffect(() => { load() }, [])
  useEffect(() => { api.get('/students', { params: { limit: 500 } }).then(r => setStudents(r.data.students)).catch(() => setStudents([])) }, [])

  const handleSaveVehicle = async (e) => {
    e.preventDefault()
    try {
      if (editingVehicleId) {
        await api.put(`/transport/vehicles/${editingVehicleId}`, vehicleForm)
        toast.success('Vehicle updated')
      } else {
        await api.post('/transport/vehicles', vehicleForm)
        toast.success('Vehicle added')
      }
      setShowVehicleForm(false)
      setEditingVehicleId(null)
      setVehicleForm(EMPTY_VEHICLE)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to save vehicle') }
  }

  const startEditVehicle = (v) => {
    setEditingVehicleId(v.id)
    setVehicleForm({
      plate_number: v.plate_number, capacity: v.capacity, driver_name: v.driver_name || '', driver_phone: v.driver_phone || '', driver_email: '', driver_password: '',
      insurance_expiry: v.insurance_expiry ? v.insurance_expiry.slice(0, 10) : '',
      road_tax_expiry: v.road_tax_expiry ? v.road_tax_expiry.slice(0, 10) : '',
      last_service_date: v.last_service_date ? v.last_service_date.slice(0, 10) : '',
      next_service_date: v.next_service_date ? v.next_service_date.slice(0, 10) : '',
    })
    setShowVehicleForm(true)
  }

  const handleSaveRoute = async (e) => {
    e.preventDefault()
    try {
      if (editingRouteId) {
        await api.put(`/transport/routes/${editingRouteId}`, routeForm)
        toast.success('Route updated')
      } else {
        await api.post('/transport/routes', routeForm)
        toast.success('Route created')
      }
      setShowRouteForm(false)
      setEditingRouteId(null)
      setRouteForm(EMPTY_ROUTE)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to save route') }
  }

  const startEditRoute = (r) => {
    setEditingRouteId(r.id)
    setRouteForm({ name: r.name, description: r.description || '', vehicle_id: r.vehicle_id || '', monthly_fee: r.monthly_fee || '' })
    setShowRouteForm(true)
  }

  const handleAddStop = async (routeId, e) => {
    e.preventDefault()
    const form = stopForms[routeId] || {}
    try {
      await api.post(`/transport/routes/${routeId}/stops`, form)
      toast.success('Stop added')
      setStopForms({ ...stopForms, [routeId]: { name: '', latitude: '', longitude: '', pickup_time: '' } })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to add stop') }
  }

  const handleRemoveStop = async (stopId) => {
    try { await api.delete(`/transport/stops/${stopId}`); load() } catch { toast.error('Failed to remove stop') }
  }

  const handleAssign = async (e) => {
    e.preventDefault()
    try {
      const res = await api.post('/transport/assign', assignForm)
      toast.success(res.data.invoice ? `Assigned — K ${parseFloat(res.data.invoice.amount_due).toLocaleString()} transport fee invoiced` : 'Student assigned to route')
      setAssignForm({ student_id: '', route_id: '', stop_id: '' })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to assign student') }
  }

  const handleUnassign = async (studentId) => {
    try { await api.delete(`/transport/assign/${studentId}`); load() } catch { toast.error('Failed to unassign') }
  }

  const selectedRouteStops = routes.find(r => r.id === assignForm.route_id)?.stops || []

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div>
          <h1 className="page-title">Transport</h1>
          <p className="page-subtitle">Fleet, routes & live bus tracking</p>
        </div>
        <div className="flex gap-2">
          <button className="btn btn-secondary" onClick={() => { setEditingRouteId(null); setRouteForm(EMPTY_ROUTE); setShowRouteForm(!showRouteForm) }}><Plus size={15} strokeWidth={2} /> Add route</button>
          <button className="btn btn-primary" onClick={() => { setEditingVehicleId(null); setVehicleForm(EMPTY_VEHICLE); setShowVehicleForm(!showVehicleForm) }}><Plus size={15} strokeWidth={2} /> Add vehicle</button>
        </div>
      </div>

      {alerts.length > 0 && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title flex items-center gap-2"><AlertTriangle size={14} strokeWidth={2} /> Compliance Alerts</span></div>
          <div className="card-body" style={{ padding: 0 }}>
            <table>
              <thead><tr><th>Vehicle</th><th>Driver</th><th>Type</th><th>Date</th><th>Status</th></tr></thead>
              <tbody>
                {alerts.map((a, i) => (
                  <tr key={i}>
                    <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{a.plate_number}</td>
                    <td>{a.driver_name || '—'}</td>
                    <td>{a.type}</td>
                    <td style={{ fontSize: 12 }}>{new Date(a.date).toLocaleDateString()}</td>
                    <td>
                      {a.severity === 'expired' ? (
                        <span className="badge badge-red">Expired {Math.abs(a.days_left)}d ago</span>
                      ) : (
                        <span className="badge badge-amber">Due in {a.days_left}d</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showVehicleForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">{editingVehicleId ? 'Edit Vehicle' : 'Add Vehicle'}</span></div>
          <div className="card-body">
            <form onSubmit={handleSaveVehicle}>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Plate Number *</label><input className="form-control" required value={vehicleForm.plate_number} onChange={e => setVehicleForm({ ...vehicleForm, plate_number: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Capacity</label><input className="form-control" type="number" value={vehicleForm.capacity} onChange={e => setVehicleForm({ ...vehicleForm, capacity: e.target.value })} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Driver Name</label><input className="form-control" value={vehicleForm.driver_name} onChange={e => setVehicleForm({ ...vehicleForm, driver_name: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Driver Phone</label><input className="form-control" value={vehicleForm.driver_phone} onChange={e => setVehicleForm({ ...vehicleForm, driver_phone: e.target.value })} /></div>
              </div>
              {!editingVehicleId && (
                <div className="form-row">
                  <div className="form-group"><label className="form-label">Driver Portal Email</label><input className="form-control" type="email" placeholder="driver@school.edu.zm" value={vehicleForm.driver_email} onChange={e => setVehicleForm({ ...vehicleForm, driver_email: e.target.value })} /></div>
                  <div className="form-group"><label className="form-label">Driver Portal Password</label><input className="form-control" type="password" placeholder="Min 8 characters" value={vehicleForm.driver_password} onChange={e => setVehicleForm({ ...vehicleForm, driver_password: e.target.value })} /></div>
                </div>
              )}
              <div className="form-row">
                <div className="form-group"><label className="form-label">Insurance Expiry</label><input className="form-control" type="date" value={vehicleForm.insurance_expiry} onChange={e => setVehicleForm({ ...vehicleForm, insurance_expiry: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Road Tax Expiry</label><input className="form-control" type="date" value={vehicleForm.road_tax_expiry} onChange={e => setVehicleForm({ ...vehicleForm, road_tax_expiry: e.target.value })} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Last Service Date</label><input className="form-control" type="date" value={vehicleForm.last_service_date} onChange={e => setVehicleForm({ ...vehicleForm, last_service_date: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Next Service Due</label><input className="form-control" type="date" value={vehicleForm.next_service_date} onChange={e => setVehicleForm({ ...vehicleForm, next_service_date: e.target.value })} /></div>
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">{editingVehicleId ? 'Save changes' : 'Add vehicle'}</button>
                <button type="button" className="btn btn-ghost" onClick={() => { setShowVehicleForm(false); setEditingVehicleId(null) }}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showRouteForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">{editingRouteId ? 'Edit Route' : 'Add Route'}</span></div>
          <div className="card-body">
            <form onSubmit={handleSaveRoute}>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Route Name *</label><input className="form-control" placeholder="e.g. Route A — Kabulonga" required value={routeForm.name} onChange={e => setRouteForm({ ...routeForm, name: e.target.value })} /></div>
                <div className="form-group">
                  <label className="form-label">Vehicle</label>
                  <select className="form-control" value={routeForm.vehicle_id} onChange={e => setRouteForm({ ...routeForm, vehicle_id: e.target.value })}>
                    <option value="">Unassigned</option>
                    {vehicles.map(v => <option key={v.id} value={v.id}>{v.plate_number} {v.driver_name ? `(${v.driver_name})` : ''}</option>)}
                  </select>
                </div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Description</label><input className="form-control" value={routeForm.description} onChange={e => setRouteForm({ ...routeForm, description: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Monthly Fee (ZMW)</label><input className="form-control" type="number" min={0} placeholder="0 = no charge" value={routeForm.monthly_fee} onChange={e => setRouteForm({ ...routeForm, monthly_fee: e.target.value })} /></div>
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">{editingRouteId ? 'Save changes' : 'Create route'}</button>
                <button type="button" className="btn btn-ghost" onClick={() => { setShowRouteForm(false); setEditingRouteId(null) }}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="card mb-4">
        <div className="card-header"><span className="card-title">Fleet</span></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Plate</th><th>Driver</th><th>Phone</th><th>Capacity</th><th>Route</th><th></th></tr></thead>
            <tbody>
              {vehicles.length === 0 ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No vehicles yet</td></tr>
              ) : vehicles.map(v => (
                <tr key={v.id}>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{v.plate_number}</td>
                  <td>{v.driver_name || '—'}</td>
                  <td style={{ fontSize: 12 }}>{v.driver_phone || '—'}</td>
                  <td>{v.capacity}</td>
                  <td>{v.route_name ? <span className="badge badge-blue">{v.route_name}</span> : <span className="text-muted text-sm">Unassigned</span>}</td>
                  <td><button className="btn btn-ghost btn-sm" onClick={() => startEditVehicle(v)}><Pencil size={13} strokeWidth={2} /> Edit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card mb-4">
        <div className="card-header"><span className="card-title">Routes & Stops</span></div>
        <div className="card-body">
          {routes.length === 0 ? (
            <p className="text-muted text-sm">No routes yet</p>
          ) : routes.map(r => (
            <div key={r.id} style={{ marginBottom: 20, paddingBottom: 16, borderBottom: '1px solid #F1F5F9' }}>
              <div className="flex justify-between items-center mb-4">
                <div>
                  <span style={{ fontWeight: 700 }}>{r.name}</span>
                  {r.plate_number && <span className="badge badge-blue" style={{ marginLeft: 8 }}>{r.plate_number}</span>}
                  {parseFloat(r.monthly_fee) > 0 && <span className="badge badge-green" style={{ marginLeft: 8 }}>K {parseFloat(r.monthly_fee).toLocaleString()}/term</span>}
                </div>
                <button className="btn btn-ghost btn-sm" onClick={() => startEditRoute(r)}><Pencil size={13} strokeWidth={2} /> Edit</button>
              </div>
              {r.stops.length > 0 && (
                <div style={{ marginBottom: 10 }}>
                  {r.stops.map(s => (
                    <div key={s.id} className="flex justify-between items-center" style={{ padding: '6px 0', fontSize: 12 }}>
                      <span>{s.sequence_order}. {s.name} {s.pickup_time ? `— ${s.pickup_time.slice(0, 5)}` : ''}</span>
                      <button className="btn btn-ghost btn-sm" onClick={() => handleRemoveStop(s.id)}>Remove</button>
                    </div>
                  ))}
                </div>
              )}
              <form onSubmit={(e) => handleAddStop(r.id, e)} className="flex gap-2" style={{ flexWrap: 'wrap' }}>
                <input className="form-control" placeholder="Stop name" style={{ maxWidth: 160 }}
                  value={stopForms[r.id]?.name || ''} onChange={e => setStopForms({ ...stopForms, [r.id]: { ...stopForms[r.id], name: e.target.value } })} />
                <input className="form-control" placeholder="Latitude" type="number" step="any" style={{ maxWidth: 120 }}
                  value={stopForms[r.id]?.latitude || ''} onChange={e => setStopForms({ ...stopForms, [r.id]: { ...stopForms[r.id], latitude: e.target.value } })} />
                <input className="form-control" placeholder="Longitude" type="number" step="any" style={{ maxWidth: 120 }}
                  value={stopForms[r.id]?.longitude || ''} onChange={e => setStopForms({ ...stopForms, [r.id]: { ...stopForms[r.id], longitude: e.target.value } })} />
                <input className="form-control" type="time" style={{ maxWidth: 120 }}
                  value={stopForms[r.id]?.pickup_time || ''} onChange={e => setStopForms({ ...stopForms, [r.id]: { ...stopForms[r.id], pickup_time: e.target.value } })} />
                <button type="submit" className="btn btn-secondary btn-sm"><Plus size={13} strokeWidth={2} /> Add stop</button>
              </form>
            </div>
          ))}
        </div>
      </div>

      <div className="card mb-4">
        <div className="card-header"><span className="card-title">Assign Student to Route</span></div>
        <div className="card-body">
          <form onSubmit={handleAssign} className="form-row" style={{ alignItems: 'flex-end' }}>
            <div className="form-group">
              <label className="form-label">Student</label>
              <select className="form-control" required value={assignForm.student_id} onChange={e => setAssignForm({ ...assignForm, student_id: e.target.value })}>
                <option value="">Select student</option>
                {students.map(s => <option key={s.id} value={s.id}>{s.first_name} {s.last_name} ({s.student_number})</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Route</label>
              <select className="form-control" required value={assignForm.route_id} onChange={e => setAssignForm({ ...assignForm, route_id: e.target.value, stop_id: '' })}>
                <option value="">Select route</option>
                {routes.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Stop</label>
              <select className="form-control" value={assignForm.stop_id} onChange={e => setAssignForm({ ...assignForm, stop_id: e.target.value })}>
                <option value="">No specific stop</option>
                {selectedRouteStops.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div className="form-group"><button type="submit" className="btn btn-primary">Assign</button></div>
          </form>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="card-title">Student Assignments</span></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Student</th><th>Route</th><th>Stop</th><th></th></tr></thead>
            <tbody>
              {assignments.length === 0 ? (
                <tr><td colSpan={4} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No students assigned yet</td></tr>
              ) : assignments.map(a => (
                <tr key={a.id}>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{a.first_name} {a.last_name} <span style={{ fontFamily: 'monospace', fontSize: 11, color: '#1C4ED8' }}>({a.student_number})</span></td>
                  <td>{a.route_name || '—'}</td>
                  <td>{a.stop_name || '—'}</td>
                  <td><button className="btn btn-ghost btn-sm" onClick={() => handleUnassign(a.student_id)}>Unassign</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
