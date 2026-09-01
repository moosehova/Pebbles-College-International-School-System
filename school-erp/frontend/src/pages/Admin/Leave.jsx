import { useState, useEffect } from 'react'
import { Plus, Check, X } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

export default function Leave() {
  const [types, setTypes] = useState([])
  const [requests, setRequests] = useState([])
  const [statusFilter, setStatusFilter] = useState('pending')
  const [showTypeForm, setShowTypeForm] = useState(false)
  const [typeForm, setTypeForm] = useState({ name: '', days_per_year: 21, is_paid: true })

  const load = () => {
    api.get('/hr/leave-types').then(r => setTypes(r.data)).catch(() => setTypes([]))
    api.get('/hr/leave-requests', { params: { status: statusFilter || undefined } }).then(r => setRequests(r.data)).catch(() => setRequests([]))
  }
  useEffect(() => { load() }, [statusFilter])

  const handleAddType = async (e) => {
    e.preventDefault()
    try {
      await api.post('/hr/leave-types', typeForm)
      toast.success('Leave type added')
      setShowTypeForm(false)
      setTypeForm({ name: '', days_per_year: 21, is_paid: true })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to add leave type') }
  }

  const handleApprove = async (id) => {
    try { await api.put(`/hr/leave-requests/${id}/approve`); toast.success('Leave approved'); load() }
    catch (err) { toast.error(err.response?.data?.error || 'Failed to approve') }
  }
  const handleReject = async (id) => {
    try { await api.put(`/hr/leave-requests/${id}/reject`); toast.success('Leave rejected'); load() }
    catch (err) { toast.error(err.response?.data?.error || 'Failed to reject') }
  }

  const statusBadge = { pending: 'badge-amber', approved: 'badge-green', rejected: 'badge-red', cancelled: 'badge-gray' }

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div>
          <h1 className="page-title">Leave Management</h1>
          <p className="page-subtitle">Leave types & staff requests</p>
        </div>
        <button className="btn btn-secondary" onClick={() => setShowTypeForm(!showTypeForm)}><Plus size={15} strokeWidth={2} /> Add leave type</button>
      </div>

      {showTypeForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">New Leave Type</span></div>
          <div className="card-body">
            <form onSubmit={handleAddType}>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Name *</label><input className="form-control" placeholder="e.g. Annual Leave" required value={typeForm.name} onChange={e => setTypeForm({ ...typeForm, name: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Days per Year</label><input className="form-control" type="number" min={0} value={typeForm.days_per_year} onChange={e => setTypeForm({ ...typeForm, days_per_year: e.target.value })} /></div>
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Add leave type</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowTypeForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="card mb-4">
        <div className="card-header"><span className="card-title">Leave Types</span></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>Days/Year</th><th>Paid</th></tr></thead>
            <tbody>
              {types.length === 0 ? (
                <tr><td colSpan={3} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No leave types configured yet</td></tr>
              ) : types.map(t => (
                <tr key={t.id}>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{t.name}</td>
                  <td>{t.days_per_year}</td>
                  <td>{t.is_paid ? <span className="badge badge-green">Paid</span> : <span className="badge badge-gray">Unpaid</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <span className="card-title">Leave Requests</span>
          <select className="form-control" style={{ maxWidth: 160 }} value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="">All</option>
          </select>
        </div>
        <div className="table-wrap">
          <table style={{ minWidth: 520 }}>
            <thead><tr><th>Staff</th><th>Type</th><th>Dates</th><th>Days</th><th>Reason</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {requests.length === 0 ? (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No leave requests</td></tr>
              ) : requests.map(r => (
                <tr key={r.id}>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{r.first_name} {r.last_name}</td>
                  <td>{r.leave_type_name}</td>
                  <td style={{ fontSize: 12 }}>{new Date(r.start_date).toLocaleDateString()} – {new Date(r.end_date).toLocaleDateString()}</td>
                  <td>{r.days}</td>
                  <td style={{ fontSize: 12, color: 'var(--muted)', maxWidth: 200 }}>{r.reason || '—'}</td>
                  <td><span className={`badge ${statusBadge[r.status]}`} style={{ textTransform: 'capitalize' }}>{r.status}</span></td>
                  <td>
                    {r.status === 'pending' && (
                      <div className="flex gap-2">
                        <button className="btn btn-secondary btn-sm" onClick={() => handleApprove(r.id)}><Check size={12} strokeWidth={2} /></button>
                        <button className="btn btn-ghost btn-sm" onClick={() => handleReject(r.id)}><X size={12} strokeWidth={2} /></button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
