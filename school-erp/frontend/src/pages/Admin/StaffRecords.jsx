import { useState, useEffect } from 'react'
import { Plus, Trash2, AlertTriangle, Star, ClipboardList } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const TYPE_META = {
  disciplinary: { badge: 'badge-red', icon: AlertTriangle },
  performance: { badge: 'badge-blue', icon: ClipboardList },
  commendation: { badge: 'badge-green', icon: Star },
}

export default function StaffRecords() {
  const [staff, setStaff] = useState([])
  const [staffId, setStaffId] = useState('')
  const [records, setRecords] = useState([])
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ record_type: 'performance', title: '', description: '', record_date: new Date().toISOString().split('T')[0] })

  useEffect(() => { api.get('/staff').then(r => setStaff(r.data)).catch(() => setStaff([])) }, [])

  const load = () => {
    if (!staffId) { setRecords([]); return }
    api.get(`/hr/staff/${staffId}/records`).then(r => setRecords(r.data)).catch(() => setRecords([]))
  }
  useEffect(() => { load() }, [staffId])

  const handleAdd = async (e) => {
    e.preventDefault()
    try {
      await api.post(`/hr/staff/${staffId}/records`, form)
      toast.success('Record added')
      setShowForm(false)
      setForm({ record_type: 'performance', title: '', description: '', record_date: new Date().toISOString().split('T')[0] })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to add record') }
  }

  const handleDelete = async (id) => {
    try { await api.delete(`/hr/records/${id}`); toast.success('Record removed'); load() }
    catch { toast.error('Failed to remove record') }
  }

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div>
          <h1 className="page-title">Conduct & Performance</h1>
          <p className="page-subtitle">Disciplinary, performance & commendation records</p>
        </div>
        {staffId && <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}><Plus size={15} strokeWidth={2} /> Add record</button>}
      </div>

      <div className="flex gap-2 mb-4">
        <select className="form-control" style={{ maxWidth: 260 }} value={staffId} onChange={e => setStaffId(e.target.value)}>
          <option value="">Select a staff member</option>
          {staff.map(s => <option key={s.id} value={s.id}>{s.first_name} {s.last_name} ({s.staff_number})</option>)}
        </select>
      </div>

      {staffId && (
        <>
          {showForm && (
            <div className="card mb-4">
              <div className="card-header"><span className="card-title">New Record</span></div>
              <div className="card-body">
                <form onSubmit={handleAdd}>
                  <div className="form-row">
                    <div className="form-group">
                      <label className="form-label">Type *</label>
                      <select className="form-control" value={form.record_type} onChange={e => setForm({ ...form, record_type: e.target.value })}>
                        <option value="performance">Performance</option>
                        <option value="disciplinary">Disciplinary</option>
                        <option value="commendation">Commendation</option>
                      </select>
                    </div>
                    <div className="form-group"><label className="form-label">Date</label><input className="form-control" type="date" value={form.record_date} onChange={e => setForm({ ...form, record_date: e.target.value })} /></div>
                  </div>
                  <div className="form-group"><label className="form-label">Title *</label><input className="form-control" required value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></div>
                  <div className="form-group"><label className="form-label">Details</label><textarea className="form-control" rows={4} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} style={{ resize: 'vertical' }} /></div>
                  <div className="flex gap-2">
                    <button type="submit" className="btn btn-primary">Add record</button>
                    <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancel</button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {records.length === 0 ? (
            <div className="empty"><div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}><ClipboardList size={32} strokeWidth={1.5} /></div><div className="empty-title">No records yet</div></div>
          ) : records.map(r => {
            const meta = TYPE_META[r.record_type]
            return (
              <div key={r.id} className="card mb-4">
                <div className="card-body">
                  <div className="flex justify-between items-center mb-4">
                    <div className="flex items-center gap-2">
                      <meta.icon size={15} strokeWidth={2} />
                      <span style={{ fontWeight: 700, fontSize: 14 }}>{r.title}</span>
                      <span className={`badge ${meta.badge}`} style={{ textTransform: 'capitalize' }}>{r.record_type}</span>
                    </div>
                    <button className="btn btn-ghost btn-sm" onClick={() => handleDelete(r.id)}><Trash2 size={13} strokeWidth={2} /></button>
                  </div>
                  {r.description && <p style={{ fontSize: 13, color: '#475569', marginBottom: 8 }}>{r.description}</p>}
                  <div style={{ fontSize: 11, color: 'var(--muted)' }}>{new Date(r.record_date).toLocaleDateString()}</div>
                </div>
              </div>
            )
          })}
        </>
      )}
    </div>
  )
}
