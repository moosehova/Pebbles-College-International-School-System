import { useState, useEffect } from 'react'
import { Plus } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

export default function TeacherLeave() {
  const [balance, setBalance] = useState([])
  const [requests, setRequests] = useState([])
  const [types, setTypes] = useState([])
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ leave_type_id: '', start_date: '', end_date: '', reason: '' })

  const load = () => {
    api.get('/hr/leave-balance').then(r => setBalance(r.data)).catch(() => setBalance([]))
    api.get('/hr/leave-requests').then(r => setRequests(r.data)).catch(() => setRequests([]))
    api.get('/hr/leave-types').then(r => setTypes(r.data)).catch(() => setTypes([]))
  }
  useEffect(() => { load() }, [])

  const handleSubmit = async (e) => {
    e.preventDefault()
    try {
      await api.post('/hr/leave-requests', form)
      toast.success('Leave request submitted')
      setShowForm(false)
      setForm({ leave_type_id: '', start_date: '', end_date: '', reason: '' })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to submit request') }
  }

  const statusBadge = { pending: 'badge-amber', approved: 'badge-green', rejected: 'badge-red', cancelled: 'badge-gray' }

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div><h1 className="page-title">My Leave</h1><p className="page-subtitle">Requests & balance</p></div>
        <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}><Plus size={15} strokeWidth={2} /> Request leave</button>
      </div>

      <div className="stat-grid">
        {balance.map(b => (
          <div className="stat-card" key={b.id}>
            <div className="stat-label">{b.name}</div>
            <div className="stat-value" style={{ color: b.days_remaining <= 0 ? 'var(--red)' : 'var(--green)' }}>{b.days_remaining}</div>
            <div className="stat-sub">of {b.days_per_year} days</div>
          </div>
        ))}
      </div>

      {showForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Request Leave</span></div>
          <div className="card-body">
            <form onSubmit={handleSubmit}>
              <div className="form-group">
                <label className="form-label">Leave Type *</label>
                <select className="form-control" required value={form.leave_type_id} onChange={e => setForm({ ...form, leave_type_id: e.target.value })}>
                  <option value="">Select leave type</option>
                  {types.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Start Date *</label><input className="form-control" type="date" required value={form.start_date} onChange={e => setForm({ ...form, start_date: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">End Date *</label><input className="form-control" type="date" required value={form.end_date} onChange={e => setForm({ ...form, end_date: e.target.value })} /></div>
              </div>
              <div className="form-group"><label className="form-label">Reason</label><textarea className="form-control" rows={3} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} style={{ resize: 'vertical' }} /></div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Submit request</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-header"><span className="card-title">My Requests</span></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Type</th><th>Dates</th><th>Days</th><th>Status</th></tr></thead>
            <tbody>
              {requests.length === 0 ? (
                <tr><td colSpan={4} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No leave requests yet</td></tr>
              ) : requests.map(r => (
                <tr key={r.id}>
                  <td style={{ fontWeight: 600 }}>{r.leave_type_name}</td>
                  <td style={{ fontSize: 12 }}>{new Date(r.start_date).toLocaleDateString()} – {new Date(r.end_date).toLocaleDateString()}</td>
                  <td>{r.days}</td>
                  <td><span className={`badge ${statusBadge[r.status]}`} style={{ textTransform: 'capitalize' }}>{r.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
