import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { Plus, Check, X } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { useAuth } from '../../context/AuthContext'

export default function Admissions() {
  const { user } = useAuth()
  const basePath = user?.role === 'admin_officer' ? '/admin-officer' : '/admin'
  const [admissions, setAdmissions] = useState([])
  const [classes, setClasses] = useState([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('all')
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ first_name: '', last_name: '', date_of_birth: '', gender: '', grade_applied: '', parent_name: '', parent_phone: '', parent_email: '', previous_school: '' })
  const [approvingId, setApprovingId] = useState(null)
  const [approveClassId, setApproveClassId] = useState('')
  const [approving, setApproving] = useState(false)

  const load = () => {
    api.get('/admissions').then(r => setAdmissions(r.data)).catch(() => setAdmissions([])).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])
  useEffect(() => { api.get('/classes').then(r => setClasses(r.data)).catch(() => setClasses([])) }, [])

  const filtered = filter === 'all' ? admissions : admissions.filter(a => a.status === filter)

  const startApprove = (id) => { setApprovingId(id); setApproveClassId('') }

  const confirmApprove = async (id) => {
    if (approving) return
    setApproving(true)
    try {
      const res = await api.put(`/admissions/${id}/status`, { status: 'approved', class_id: approveClassId || undefined })
      toast.success(res.data.student ? `Enrolled as ${res.data.student.student_number}` : 'Application approved')
      setApprovingId(null)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to approve') }
    finally { setApproving(false) }
  }

  const handleReject = async (id) => {
    try {
      await api.put(`/admissions/${id}/status`, { status: 'rejected' })
      toast.success('Application rejected')
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to reject') }
  }

  const handleCreate = async (e) => {
    e.preventDefault()
    try {
      await api.post('/admissions', form)
      toast.success('Application submitted')
      setShowForm(false)
      setForm({ first_name: '', last_name: '', date_of_birth: '', gender: '', grade_applied: '', parent_name: '', parent_phone: '', parent_email: '', previous_school: '' })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to submit application') }
  }

  const statusBadge = { pending: 'badge-amber', approved: 'badge-green', rejected: 'badge-red', waitlisted: 'badge-blue' }

  return (
    <div>
      <div className="page-header flex justify-between items-center" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h1 className="page-title">Admissions</h1>
          <p className="page-subtitle">{admissions.filter(a => a.status === 'pending').length} applications pending review</p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}><Plus size={15} strokeWidth={2} /> New Application</button>
      </div>

      {showForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">New Admission Application</span></div>
          <div className="card-body">
            <form onSubmit={handleCreate}>
              <div className="form-row">
                <div className="form-group"><label className="form-label">First Name *</label><input className="form-control" required value={form.first_name} onChange={e => setForm({ ...form, first_name: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Last Name *</label><input className="form-control" required value={form.last_name} onChange={e => setForm({ ...form, last_name: e.target.value })} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Grade Applied</label>
                  <select className="form-control" value={form.grade_applied} onChange={e => setForm({ ...form, grade_applied: e.target.value })}>
                    <option value="">Select grade</option>
                    {['ELC', 'Year 1', 'Year 2', 'Year 3', 'Year 4', 'Year 5', 'Year 6', 'Year 7'].map(g => <option key={g}>{g}</option>)}
                  </select>
                </div>
                <div className="form-group"><label className="form-label">Date of Birth</label><input className="form-control" type="date" value={form.date_of_birth} onChange={e => setForm({ ...form, date_of_birth: e.target.value })} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Parent / Guardian Name *</label><input className="form-control" required value={form.parent_name} onChange={e => setForm({ ...form, parent_name: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Parent Phone</label><input className="form-control" placeholder="+260 9XX XXX XXX" value={form.parent_phone} onChange={e => setForm({ ...form, parent_phone: e.target.value })} /></div>
              </div>
              <div className="form-group"><label className="form-label">Parent Email</label><input className="form-control" type="email" value={form.parent_email} onChange={e => setForm({ ...form, parent_email: e.target.value })} /></div>
              <div className="form-group"><label className="form-label">Previous School</label><input className="form-control" value={form.previous_school} onChange={e => setForm({ ...form, previous_school: e.target.value })} /></div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Submit application</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="flex gap-2 mb-4" style={{ flexWrap: 'wrap' }}>
        {['all', 'pending', 'approved', 'rejected', 'waitlisted'].map(s => (
          <button key={s} className={`btn ${filter === s ? 'btn-primary' : 'btn-ghost'} btn-sm`} onClick={() => setFilter(s)} style={{ textTransform: 'capitalize' }}>{s}</button>
        ))}
      </div>

      <div className="card">
        <div className="table-wrap">
          <table style={{ minWidth: 620 }}>
            <thead><tr><th>Name</th><th>Grade Applied</th><th>Parent / Guardian</th><th>Phone</th><th>Applied</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No applications</td></tr>
              ) : filtered.map(a => (
                <tr key={a.id}>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{a.first_name} {a.last_name}</td>
                  <td>{a.grade_applied}</td>
                  <td>{a.parent_name}</td>
                  <td style={{ fontSize: 12 }}>{a.parent_phone}</td>
                  <td style={{ fontSize: 12 }}>{new Date(a.applied_at).toLocaleDateString()}</td>
                  <td><span className={`badge ${statusBadge[a.status] || 'badge-gray'}`} style={{ textTransform: 'capitalize' }}>{a.status}</span></td>
                  <td>
                    {approvingId === a.id ? (
                      <div className="flex gap-2 items-center">
                        <select className="form-control" style={{ maxWidth: 160 }} value={approveClassId} onChange={e => setApproveClassId(e.target.value)}>
                          <option value="">No class yet</option>
                          {classes.map(c => <option key={c.id} value={c.id}>{c.name} — {c.grade_name}</option>)}
                        </select>
                        <button className="btn btn-primary btn-sm" disabled={approving} onClick={() => confirmApprove(a.id)}><Check size={12} strokeWidth={2} /></button>
                        <button className="btn btn-ghost btn-sm" onClick={() => setApprovingId(null)}><X size={12} strokeWidth={2} /></button>
                      </div>
                    ) : (
                      <div className="flex gap-2">
                        {a.status === 'pending' && <>
                          <button className="btn btn-primary btn-sm" onClick={() => startApprove(a.id)}>Approve</button>
                          <button className="btn btn-danger btn-sm" onClick={() => handleReject(a.id)}>Reject</button>
                        </>}
                        {a.student_id && <Link to={`${basePath}/students/${a.student_id}`} className="btn btn-ghost btn-sm">View student</Link>}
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
