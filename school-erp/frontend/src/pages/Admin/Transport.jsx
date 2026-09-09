import { useState, useEffect } from 'react'
import { Plus, Pencil, Trash2, AlertTriangle, Bus, Users, Route, ShieldAlert, MapPin, ChevronDown, ChevronRight, X, CheckCircle2, Circle, Clock, RefreshCw } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const EMPTY_VEHICLE = {
  plate_number: '', capacity: 30, driver_name: '', driver_phone: '', driver_email: '', driver_password: '',
  driver_user_id: '',
  insurance_expiry: '', road_tax_expiry: '', last_service_date: '', next_service_date: '',
}
const EMPTY_ROUTE = { name: '', description: '', vehicle_id: '', monthly_fee: '' }

function SummaryCard({ label, value, icon: Icon, accent, sub }) {
  return (
    <div className="stat-card" style={{ borderTop: `3px solid ${accent}` }}>
      <div className="stat-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {Icon && <Icon size={12} strokeWidth={2} />} {label}
      </div>
      <div className="stat-value">{value ?? '—'}</div>
      {sub && <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>{sub}</div>}
    </div>
  )
}

function AlertSeverityBadge({ severity, daysLeft }) {
  const expired = severity === 'expired'
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 3,
      padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 700,
      background: expired ? '#FEE2E2' : '#FEF3C7',
      color: expired ? '#B91C1C' : '#92400E',
    }}>
      {expired ? `Expired ${Math.abs(daysLeft)}d ago` : `Due in ${daysLeft}d`}
    </span>
  )
}

export default function Transport() {
  const [vehicles, setVehicles] = useState([])
  const [routes, setRoutes] = useState([])
  const [assignments, setAssignments] = useState([])
  const [students, setStudents] = useState([])
  const [alerts, setAlerts] = useState([])
  const [manifest, setManifest] = useState([])
  const [manifestLoading, setManifestLoading] = useState(false)
  const [expandedRoute, setExpandedRoute] = useState(null)
  const [expandedManifestRoute, setExpandedManifestRoute] = useState(null)

  const [driverUsers, setDriverUsers] = useState([])
  const [showVehicleForm, setShowVehicleForm] = useState(false)
  const [editingVehicleId, setEditingVehicleId] = useState(null)
  const [vehicleForm, setVehicleForm] = useState(EMPTY_VEHICLE)

  const [showRouteForm, setShowRouteForm] = useState(false)
  const [editingRouteId, setEditingRouteId] = useState(null)
  const [routeForm, setRouteForm] = useState(EMPTY_ROUTE)

  const [stopForms, setStopForms] = useState({})
  const [assignForm, setAssignForm] = useState({ student_id: '', route_id: '', stop_id: '' })
  const [showAssignForm, setShowAssignForm] = useState(false)

  const load = () => {
    api.get('/transport/vehicles').then(r => setVehicles(r.data)).catch(() => setVehicles([]))
    api.get('/transport/routes').then(r => setRoutes(r.data)).catch(() => setRoutes([]))
    api.get('/transport/assignments').then(r => setAssignments(r.data)).catch(() => setAssignments([]))
    api.get('/transport/alerts').then(r => setAlerts(r.data)).catch(() => setAlerts([]))
    api.get('/users', { params: { role: 'driver', limit: 200 } }).then(r => setDriverUsers(r.data.users || r.data || [])).catch(() => setDriverUsers([]))
  }

  const loadManifest = () => {
    setManifestLoading(true)
    api.get('/transport/manifest/admin')
      .then(r => setManifest(r.data))
      .catch(() => setManifest([]))
      .finally(() => setManifestLoading(false))
  }

  useEffect(() => { load(); loadManifest() }, [])
  useEffect(() => {
    api.get('/students', { params: { limit: 500 } })
      .then(r => setStudents(r.data.students))
      .catch(() => setStudents([]))
  }, [])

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
      setShowVehicleForm(false); setEditingVehicleId(null); setVehicleForm(EMPTY_VEHICLE)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to save vehicle') }
  }

  const startEditVehicle = (v) => {
    setEditingVehicleId(v.id)
    setVehicleForm({
      plate_number: v.plate_number, capacity: v.capacity,
      driver_name: v.driver_name || '', driver_phone: v.driver_phone || '',
      driver_email: '', driver_password: '',
      driver_user_id: v.driver_user_id || '',
      insurance_expiry: v.insurance_expiry ? v.insurance_expiry.slice(0, 10) : '',
      road_tax_expiry: v.road_tax_expiry ? v.road_tax_expiry.slice(0, 10) : '',
      last_service_date: v.last_service_date ? v.last_service_date.slice(0, 10) : '',
      next_service_date: v.next_service_date ? v.next_service_date.slice(0, 10) : '',
    })
    setShowVehicleForm(true)
    window.scrollTo({ top: 0, behavior: 'smooth' })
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
      setShowRouteForm(false); setEditingRouteId(null); setRouteForm(EMPTY_ROUTE)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to save route') }
  }

  const startEditRoute = (r) => {
    setEditingRouteId(r.id)
    setRouteForm({ name: r.name, description: r.description || '', vehicle_id: r.vehicle_id || '', monthly_fee: r.monthly_fee || '' })
    setShowRouteForm(true)
    window.scrollTo({ top: 0, behavior: 'smooth' })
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
    try { await api.delete(`/transport/stops/${stopId}`); load() }
    catch { toast.error('Failed to remove stop') }
  }

  const handleAssign = async (e) => {
    e.preventDefault()
    try {
      const res = await api.post('/transport/assign', assignForm)
      toast.success(res.data.invoice
        ? `Assigned — K ${parseFloat(res.data.invoice.amount_due).toLocaleString()} transport fee invoiced`
        : 'Student assigned to route')
      setAssignForm({ student_id: '', route_id: '', stop_id: '' })
      setShowAssignForm(false)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to assign student') }
  }

  const handleUnassign = async (studentId) => {
    try { await api.delete(`/transport/assign/${studentId}`); load() }
    catch { toast.error('Failed to unassign') }
  }

  const handleDeleteVehicle = async (v) => {
    if (!window.confirm(`Delete vehicle ${v.plate_number}? This cannot be undone.`)) return
    try {
      await api.delete(`/transport/vehicles/${v.id}`)
      toast.success('Vehicle deleted')
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to delete vehicle') }
  }

  const handleDeleteRoute = async (r) => {
    if (!window.confirm(`Delete route "${r.name}"? Stops will also be removed.`)) return
    try {
      await api.delete(`/transport/routes/${r.id}`)
      toast.success('Route deleted')
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Cannot delete route') }
  }

  const selectedRouteStops = routes.find(r => String(r.id) === String(assignForm.route_id))?.stops || []
  const studentsOnRoute = (routeId) => assignments.filter(a => a.route_id === routeId).length
  const activeVehicles = vehicles.filter(v => v.route_id).length
  const expiredAlerts = alerts.filter(a => a.severity === 'expired').length

  return (
    <div>
      {/* ── Page Header ──────────────────────────────────────────── */}
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 className="page-title">Transport</h1>
          <p className="page-subtitle">Fleet management, routes, and student assignments</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" onClick={() => { setShowAssignForm(s => !s) }}>
            <Users size={14} strokeWidth={2} /> Assign Student
          </button>
          <button className="btn btn-secondary" onClick={() => { setEditingRouteId(null); setRouteForm(EMPTY_ROUTE); setShowRouteForm(s => !s) }}>
            <Plus size={14} strokeWidth={2} /> Add Route
          </button>
          <button className="btn btn-primary" onClick={() => { setEditingVehicleId(null); setVehicleForm(EMPTY_VEHICLE); setShowVehicleForm(s => !s) }}>
            <Plus size={14} strokeWidth={2} /> Add Vehicle
          </button>
        </div>
      </div>

      {/* ── Summary Cards ─────────────────────────────────────────── */}
      <div className="stat-grid" style={{ marginBottom: 20 }}>
        <SummaryCard label="Total Vehicles" value={vehicles.length} icon={Bus} accent="#1C4ED8" sub={`${activeVehicles} on routes`} />
        <SummaryCard label="Routes" value={routes.length} icon={Route} accent="#059669" />
        <SummaryCard label="Students Assigned" value={assignments.length} icon={Users} accent="#D97706" />
        <SummaryCard label="Compliance Alerts" value={alerts.length} icon={ShieldAlert} accent={expiredAlerts > 0 ? '#DC2626' : '#D97706'} sub={expiredAlerts > 0 ? `${expiredAlerts} expired` : 'All current'} />
      </div>

      {/* ── Compliance Alerts ──────────────────────────────────────── */}
      {alerts.length > 0 && (
        <div className="card mb-4" style={{ borderLeft: `4px solid ${expiredAlerts > 0 ? '#DC2626' : '#D97706'}` }}>
          <div className="card-header" style={{ background: expiredAlerts > 0 ? '#FEF2F2' : '#FFFBEB' }}>
            <span className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 7, color: expiredAlerts > 0 ? '#DC2626' : '#B45309' }}>
              <AlertTriangle size={14} strokeWidth={2} />
              {expiredAlerts > 0 ? `${expiredAlerts} Expired — Action Required` : 'Compliance Alerts'}
            </span>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Vehicle</th><th>Driver</th><th>Alert Type</th><th>Date</th><th>Status</th></tr>
              </thead>
              <tbody>
                {alerts.map((a, i) => (
                  <tr key={i} style={{ background: a.severity === 'expired' ? '#FFF5F5' : 'transparent' }}>
                    <td style={{ fontWeight: 700, color: 'var(--ink)', fontFamily: 'monospace' }}>{a.plate_number}</td>
                    <td>{a.driver_name || '—'}</td>
                    <td>{a.type}</td>
                    <td style={{ fontSize: 12, color: 'var(--muted)' }}>{new Date(a.date).toLocaleDateString('en-GB')}</td>
                    <td><AlertSeverityBadge severity={a.severity} daysLeft={a.days_left} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Vehicle Form ───────────────────────────────────────────── */}
      {showVehicleForm && (
        <div className="card mb-4">
          <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="card-title">{editingVehicleId ? 'Edit Vehicle' : 'Add Vehicle'}</span>
            <button onClick={() => { setShowVehicleForm(false); setEditingVehicleId(null) }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)' }}>
              <X size={16} strokeWidth={2} />
            </button>
          </div>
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
              {!editingVehicleId ? (
                <div className="form-row">
                  <div className="form-group"><label className="form-label">Driver Portal Email</label><input className="form-control" type="email" placeholder="driver@school.edu.zm" value={vehicleForm.driver_email} onChange={e => setVehicleForm({ ...vehicleForm, driver_email: e.target.value })} /></div>
                  <div className="form-group"><label className="form-label">Driver Portal Password</label><input className="form-control" type="password" placeholder="Min 8 characters" value={vehicleForm.driver_password} onChange={e => setVehicleForm({ ...vehicleForm, driver_password: e.target.value })} /></div>
                </div>
              ) : (
                <div className="form-group">
                  <label className="form-label">Link Driver Account</label>
                  <select className="form-control" value={vehicleForm.driver_user_id} onChange={e => setVehicleForm({ ...vehicleForm, driver_user_id: e.target.value })}>
                    <option value="">— Select driver account —</option>
                    {driverUsers.map(u => (
                      <option key={u.id} value={u.id}>{u.first_name} {u.last_name} ({u.email})</option>
                    ))}
                  </select>
                  <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>Link an existing driver user account so they can access the Driver Dashboard.</p>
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
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="submit" className="btn btn-primary">{editingVehicleId ? 'Save changes' : 'Add vehicle'}</button>
                <button type="button" className="btn btn-ghost" onClick={() => { setShowVehicleForm(false); setEditingVehicleId(null) }}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Route Form ─────────────────────────────────────────────── */}
      {showRouteForm && (
        <div className="card mb-4">
          <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="card-title">{editingRouteId ? 'Edit Route' : 'Add Route'}</span>
            <button onClick={() => { setShowRouteForm(false); setEditingRouteId(null) }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)' }}>
              <X size={16} strokeWidth={2} />
            </button>
          </div>
          <div className="card-body">
            <form onSubmit={handleSaveRoute}>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Route Name *</label><input className="form-control" placeholder="e.g. Route A — Kabulonga" required value={routeForm.name} onChange={e => setRouteForm({ ...routeForm, name: e.target.value })} /></div>
                <div className="form-group">
                  <label className="form-label">Vehicle</label>
                  <select className="form-control" value={routeForm.vehicle_id} onChange={e => setRouteForm({ ...routeForm, vehicle_id: e.target.value })}>
                    <option value="">Unassigned</option>
                    {vehicles.map(v => <option key={v.id} value={v.id}>{v.plate_number}{v.driver_name ? ` — ${v.driver_name}` : ''}</option>)}
                  </select>
                </div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Description</label><input className="form-control" value={routeForm.description} onChange={e => setRouteForm({ ...routeForm, description: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Monthly Fee (ZMW)</label><input className="form-control" type="number" min={0} placeholder="0 = no charge" value={routeForm.monthly_fee} onChange={e => setRouteForm({ ...routeForm, monthly_fee: e.target.value })} /></div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="submit" className="btn btn-primary">{editingRouteId ? 'Save changes' : 'Create route'}</button>
                <button type="button" className="btn btn-ghost" onClick={() => { setShowRouteForm(false); setEditingRouteId(null) }}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Assign Student Form ────────────────────────────────────── */}
      {showAssignForm && (
        <div className="card mb-4">
          <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="card-title">Assign Student to Route</span>
            <button onClick={() => setShowAssignForm(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)' }}>
              <X size={16} strokeWidth={2} />
            </button>
          </div>
          <div className="card-body">
            <form onSubmit={handleAssign} className="form-row" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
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
              <div className="form-group">
                <button type="submit" className="btn btn-primary" disabled={!assignForm.student_id || !assignForm.route_id}>Assign</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Fleet ──────────────────────────────────────────────────── */}
      <div className="card mb-4">
        <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <Bus size={14} strokeWidth={2} /> Fleet
          </span>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>{vehicles.length} vehicle{vehicles.length !== 1 ? 's' : ''}</span>
        </div>
        {vehicles.length === 0 ? (
          <div className="card-body">
            <div className="empty" style={{ padding: '24px 0' }}>
              <div className="empty-icon"><Bus size={28} strokeWidth={1.5} /></div>
              <div className="empty-title" style={{ fontSize: 13 }}>No vehicles yet</div>
              <p className="text-muted" style={{ fontSize: 12, textAlign: 'center', marginTop: 4 }}>Add a vehicle to get started</p>
            </div>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Plate</th><th>Driver</th><th>Phone</th><th>Cap.</th><th>Route</th><th>Compliance</th><th></th><th></th></tr>
              </thead>
              <tbody>
                {vehicles.map(v => {
                  const ins = v.insurance_expiry ? Math.ceil((new Date(v.insurance_expiry) - Date.now()) / 86400000) : null
                  const tax = v.road_tax_expiry ? Math.ceil((new Date(v.road_tax_expiry) - Date.now()) / 86400000) : null
                  const svc = v.next_service_date ? Math.ceil((new Date(v.next_service_date) - Date.now()) / 86400000) : null
                  const hasAlert = (ins !== null && ins <= 30) || (tax !== null && tax <= 30) || (svc !== null && svc <= 30)
                  return (
                    <tr key={v.id}>
                      <td style={{ fontWeight: 700, color: 'var(--ink)', fontFamily: 'monospace' }}>{v.plate_number}</td>
                      <td>{v.driver_name || <span className="text-muted" style={{ fontSize: 12 }}>Unassigned</span>}</td>
                      <td style={{ fontSize: 12, color: 'var(--muted)' }}>{v.driver_phone || '—'}</td>
                      <td>{v.capacity}</td>
                      <td>
                        {v.route_name
                          ? <span style={{ fontSize: 12, background: '#EFF6FF', color: '#1C4ED8', padding: '2px 8px', borderRadius: 8, fontWeight: 600 }}>{v.route_name}</span>
                          : <span style={{ fontSize: 12, color: 'var(--muted)' }}>Unassigned</span>
                        }
                      </td>
                      <td>
                        {hasAlert
                          ? <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: '#DC2626', fontSize: 12, fontWeight: 600 }}><AlertTriangle size={12} strokeWidth={2} /> Alert</span>
                          : <span style={{ fontSize: 12, color: '#059669', fontWeight: 600 }}>✓ Current</span>
                        }
                      </td>
                      <td>
                        <button className="btn btn-ghost btn-sm" onClick={() => startEditVehicle(v)}>
                          <Pencil size={12} strokeWidth={2} /> Edit
                        </button>
                      </td>
                      <td>
                        <button className="btn btn-ghost btn-sm" style={{ color: '#DC2626' }} onClick={() => handleDeleteVehicle(v)}>
                          <Trash2 size={12} strokeWidth={2} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── Routes & Stops ─────────────────────────────────────────── */}
      <div className="card mb-4">
        <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <MapPin size={14} strokeWidth={2} /> Routes & Stops
          </span>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>{routes.length} route{routes.length !== 1 ? 's' : ''}</span>
        </div>
        <div className="card-body" style={{ padding: routes.length === 0 ? undefined : 0 }}>
          {routes.length === 0 ? (
            <div className="empty" style={{ padding: '24px 0' }}>
              <div className="empty-icon"><MapPin size={28} strokeWidth={1.5} /></div>
              <div className="empty-title" style={{ fontSize: 13 }}>No routes configured</div>
            </div>
          ) : routes.map((r, idx) => {
            const isOpen = expandedRoute === r.id
            const studentCount = studentsOnRoute(r.id)
            return (
              <div key={r.id} style={{ borderBottom: idx < routes.length - 1 ? '1px solid var(--border)' : 'none' }}>
                {/* Route header row */}
                <div
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
                    padding: '14px 20px', cursor: 'pointer',
                    background: isOpen ? 'var(--surface)' : 'transparent',
                    transition: 'background .15s',
                  }}
                  onClick={() => setExpandedRoute(isOpen ? null : r.id)}
                >
                  <div style={{ color: 'var(--muted)', flexShrink: 0 }}>
                    {isOpen ? <ChevronDown size={16} strokeWidth={2} /> : <ChevronRight size={16} strokeWidth={2} />}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--ink)' }}>{r.name}</div>
                    {r.description && <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 1 }}>{r.description}</div>}
                  </div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0, flexWrap: 'wrap' }}>
                    {r.plate_number && (
                      <span style={{ fontSize: 11, fontFamily: 'monospace', fontWeight: 700, background: '#EFF6FF', color: '#1C4ED8', padding: '2px 8px', borderRadius: 8 }}>{r.plate_number}</span>
                    )}
                    <span style={{ fontSize: 11, fontWeight: 600, background: '#F0FDF4', color: '#166534', padding: '2px 8px', borderRadius: 8 }}>
                      <Users size={10} strokeWidth={2} style={{ display: 'inline', marginRight: 3 }} />{studentCount} students
                    </span>
                    {parseFloat(r.monthly_fee) > 0 && (
                      <span style={{ fontSize: 11, fontWeight: 600, background: '#FFF7ED', color: '#9A3412', padding: '2px 8px', borderRadius: 8 }}>
                        K {parseFloat(r.monthly_fee).toLocaleString()}/mo
                      </span>
                    )}
                    <span style={{ fontSize: 11, color: 'var(--muted)' }}>{r.stops.length} stops</span>
                  </div>
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={e => { e.stopPropagation(); startEditRoute(r) }}
                  >
                    <Pencil size={12} strokeWidth={2} /> Edit
                  </button>
                  <button
                    className="btn btn-ghost btn-sm"
                    style={{ color: '#DC2626' }}
                    onClick={e => { e.stopPropagation(); handleDeleteRoute(r) }}
                  >
                    <Trash2 size={12} strokeWidth={2} />
                  </button>
                </div>

                {/* Expanded: stops + add stop form */}
                {isOpen && (
                  <div style={{ padding: '12px 20px 16px 48px', borderTop: '1px solid var(--border)', background: 'var(--surface)' }}>
                    {/* Stops list */}
                    {r.stops.length > 0 && (
                      <div style={{ position: 'relative', paddingLeft: 18, marginBottom: 14 }}>
                        <div style={{ position: 'absolute', left: 5, top: 6, bottom: 6, width: 2, background: 'var(--border)', borderRadius: 2 }} />
                        {r.stops.map((s, si) => (
                          <div key={s.id} style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 10, marginBottom: si < r.stops.length - 1 ? 10 : 0 }}>
                            <div style={{
                              position: 'absolute', left: -18, top: '50%', transform: 'translateY(-50%)',
                              width: 12, height: 12, borderRadius: '50%',
                              background: si === 0 ? '#1C4ED8' : si === r.stops.length - 1 ? '#DC2626' : 'var(--border)',
                              border: `2px solid ${si === 0 ? '#1C4ED8' : si === r.stops.length - 1 ? '#DC2626' : 'var(--muted)'}`,
                            }} />
                            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>{s.name}</span>
                            {s.pickup_time && <span style={{ fontSize: 11, color: 'var(--muted)' }}>{s.pickup_time.slice(0, 5)}</span>}
                            <button
                              className="btn btn-ghost btn-sm"
                              style={{ marginLeft: 'auto', color: '#DC2626', fontSize: 11 }}
                              onClick={() => handleRemoveStop(s.id)}
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Add stop form */}
                    <form onSubmit={(e) => handleAddStop(r.id, e)} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                      <input
                        className="form-control" placeholder="Stop name" required style={{ maxWidth: 160, flex: '1 1 120px' }}
                        value={stopForms[r.id]?.name || ''}
                        onChange={e => setStopForms({ ...stopForms, [r.id]: { ...stopForms[r.id], name: e.target.value } })}
                      />
                      <input
                        className="form-control" placeholder="Lat" type="number" step="any" style={{ maxWidth: 100, flex: '0 0 80px' }}
                        value={stopForms[r.id]?.latitude || ''}
                        onChange={e => setStopForms({ ...stopForms, [r.id]: { ...stopForms[r.id], latitude: e.target.value } })}
                      />
                      <input
                        className="form-control" placeholder="Lng" type="number" step="any" style={{ maxWidth: 100, flex: '0 0 80px' }}
                        value={stopForms[r.id]?.longitude || ''}
                        onChange={e => setStopForms({ ...stopForms, [r.id]: { ...stopForms[r.id], longitude: e.target.value } })}
                      />
                      <input
                        className="form-control" type="time" style={{ maxWidth: 120, flex: '0 0 100px' }}
                        value={stopForms[r.id]?.pickup_time || ''}
                        onChange={e => setStopForms({ ...stopForms, [r.id]: { ...stopForms[r.id], pickup_time: e.target.value } })}
                      />
                      <button type="submit" className="btn btn-secondary btn-sm" disabled={!stopForms[r.id]?.name}>
                        <Plus size={12} strokeWidth={2} /> Add stop
                      </button>
                    </form>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* ── Today's Activity (Live Manifest) ──────────────────────────── */}
      <div className="card mb-4">
        <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <span className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <CheckCircle2 size={14} strokeWidth={2} color="#059669" /> Today's Activity
            </span>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
              Live boarding &amp; drop-off status — {new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
            </div>
          </div>
          <button
            className="btn btn-ghost btn-sm"
            onClick={loadManifest}
            disabled={manifestLoading}
            style={{ display: 'flex', alignItems: 'center', gap: 5 }}
          >
            <RefreshCw size={12} strokeWidth={2} style={manifestLoading ? { animation: 'spin 1s linear infinite' } : {}} />
            Refresh
          </button>
        </div>

        {manifest.length === 0 ? (
          <div className="card-body">
            <div className="empty" style={{ padding: '24px 0' }}>
              <div className="empty-icon"><Bus size={28} strokeWidth={1.5} /></div>
              <div className="empty-title" style={{ fontSize: 13 }}>
                {assignments.length === 0 ? 'No students assigned to routes yet' : 'No trips started today'}
              </div>
              <p className="text-muted" style={{ fontSize: 12, textAlign: 'center', marginTop: 4 }}>
                Boarding data appears here once drivers start their trips
              </p>
            </div>
          </div>
        ) : (
          <div>
            {manifest.map((route, ri) => {
              const boarded = route.students.filter(s => s.boarded_at).length
              const dropped = route.students.filter(s => s.dropped_at).length
              const waiting = route.students.filter(s => !s.boarded_at).length
              const onBus = boarded - dropped
              const isOpen = expandedManifestRoute === route.route_id
              return (
                <div key={route.route_id} style={{ borderBottom: ri < manifest.length - 1 ? '1px solid var(--border)' : 'none' }}>
                  {/* Route summary row */}
                  <div
                    style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 20px', cursor: 'pointer', flexWrap: 'wrap', background: isOpen ? 'var(--surface)' : 'transparent' }}
                    onClick={() => setExpandedManifestRoute(isOpen ? null : route.route_id)}
                  >
                    <div style={{ color: 'var(--muted)', flexShrink: 0 }}>
                      {isOpen ? <ChevronDown size={15} strokeWidth={2} /> : <ChevronRight size={15} strokeWidth={2} />}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--ink)' }}>{route.route_name}</div>
                      {(route.plate_number || route.driver_name) && (
                        <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 1 }}>
                          {route.plate_number && <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{route.plate_number}</span>}
                          {route.driver_name && <span> · {route.driver_name}</span>}
                        </div>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', flexShrink: 0 }}>
                      {waiting > 0 && (
                        <span style={{ padding: '2px 8px', borderRadius: 8, fontSize: 11, fontWeight: 700, background: '#F1F5F9', color: '#475569' }}>
                          {waiting} waiting
                        </span>
                      )}
                      {onBus > 0 && (
                        <span style={{ padding: '2px 8px', borderRadius: 8, fontSize: 11, fontWeight: 700, background: '#ECFDF5', color: '#065F46' }}>
                          {onBus} on bus
                        </span>
                      )}
                      {dropped > 0 && (
                        <span style={{ padding: '2px 8px', borderRadius: 8, fontSize: 11, fontWeight: 700, background: '#EFF6FF', color: '#1E40AF' }}>
                          {dropped} dropped
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Expanded student list */}
                  {isOpen && (
                    <div style={{ borderTop: '1px solid var(--border)', background: 'var(--surface)', padding: '8px 0 4px' }}>
                      {route.students.map((s, si) => {
                        const isDropped = !!s.dropped_at
                        const isBoarded = !!s.boarded_at
                        return (
                          <div key={s.student_id} style={{
                            display: 'flex', alignItems: 'center', gap: 10,
                            padding: '8px 20px 8px 52px',
                            borderBottom: si < route.students.length - 1 ? '1px solid var(--border)' : 'none',
                            opacity: isDropped ? 0.65 : 1,
                          }}>
                            <div style={{ flexShrink: 0 }}>
                              {isDropped
                                ? <CheckCircle2 size={16} strokeWidth={2} color="#3B82F6" />
                                : isBoarded
                                ? <CheckCircle2 size={16} strokeWidth={2} color="#10B981" />
                                : <Circle size={16} strokeWidth={1.5} color="#CBD5E1" />}
                            </div>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink)' }}>{s.first_name} {s.last_name}</span>
                              {s.stop_name && <span style={{ fontSize: 11, color: 'var(--muted)', marginLeft: 6 }}><MapPin size={9} strokeWidth={2} style={{ display: 'inline' }} /> {s.stop_name}</span>}
                            </div>
                            <div style={{ fontSize: 11, textAlign: 'right', flexShrink: 0 }}>
                              {isDropped && <span style={{ color: '#3B82F6', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 3 }}><Clock size={10} strokeWidth={2} /> Dropped {new Date(s.dropped_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>}
                              {isBoarded && !isDropped && <span style={{ color: '#10B981', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 3 }}><Clock size={10} strokeWidth={2} /> Boarded {new Date(s.boarded_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>}
                              {!isBoarded && <span style={{ color: 'var(--muted)' }}>Awaiting</span>}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* ── Student Assignments ─────────────────────────────────────── */}
      <div className="card">
        <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <Users size={14} strokeWidth={2} /> Student Assignments
          </span>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>{assignments.length} assigned</span>
        </div>
        {assignments.length === 0 ? (
          <div className="card-body">
            <div className="empty" style={{ padding: '24px 0' }}>
              <div className="empty-icon"><Users size={28} strokeWidth={1.5} /></div>
              <div className="empty-title" style={{ fontSize: 13 }}>No students assigned yet</div>
              <p className="text-muted" style={{ fontSize: 12, textAlign: 'center', marginTop: 4 }}>
                Use "Assign Student" above to add students to routes
              </p>
            </div>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Student</th><th>Student No.</th><th>Route</th><th>Stop</th><th></th></tr>
              </thead>
              <tbody>
                {assignments.map(a => (
                  <tr key={a.id}>
                    <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{a.first_name} {a.last_name}</td>
                    <td style={{ fontFamily: 'monospace', fontSize: 11, color: '#1C4ED8' }}>{a.student_number}</td>
                    <td>
                      <span style={{ fontSize: 12, background: '#EFF6FF', color: '#1C4ED8', padding: '2px 8px', borderRadius: 8, fontWeight: 600 }}>
                        {a.route_name || '—'}
                      </span>
                    </td>
                    <td style={{ fontSize: 12, color: 'var(--muted)' }}>{a.stop_name || '—'}</td>
                    <td>
                      <button className="btn btn-ghost btn-sm" style={{ color: '#DC2626' }} onClick={() => handleUnassign(a.student_id)}>
                        Unassign
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
