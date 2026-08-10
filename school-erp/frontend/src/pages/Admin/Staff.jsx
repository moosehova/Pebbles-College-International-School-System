import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, User } from 'lucide-react'
import api, { resolveMediaUrl } from '../../utils/api'
import toast from 'react-hot-toast'
import PhotoUpload from '../../components/Shared/PhotoUpload'

const DEMO = [
  { id:'1', staff_number:'STF-001', first_name:'James', last_name:'Banda', position:'HOD Mathematics', department:'Mathematics', phone:'+260 977 001001', basic_salary:8500, is_active:true, employment_type:'permanent' },
  { id:'2', staff_number:'STF-002', first_name:'Agnes', last_name:'Mutale', position:'English Teacher', department:'Languages', phone:'+260 966 002002', basic_salary:6800, is_active:true, employment_type:'permanent' },
  { id:'3', staff_number:'STF-003', first_name:'Kennedy', last_name:'Phiri', position:'Science Teacher', department:'Sciences', phone:'+260 955 003003', basic_salary:7200, is_active:false, employment_type:'permanent' },
  { id:'4', staff_number:'STF-004', first_name:'Patricia', last_name:'Zulu', position:'Class Teacher', department:'Primary', phone:'+260 979 004004', basic_salary:5500, is_active:true, employment_type:'contract' },
]

export default function Staff() {
  const navigate = useNavigate()
  const [staff, setStaff] = useState([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ first_name:'', last_name:'', gender:'', position:'', department:'', phone:'', basic_salary:'', employment_type:'permanent', email:'', password:'', photo_url:'', portal_role:'teacher' })

  useEffect(() => {
    api.get('/staff').then(r => setStaff(r.data)).catch(() => setStaff(DEMO)).finally(() => setLoading(false))
  }, [])

  const handleCreate = async (e) => {
    e.preventDefault()
    try {
      const res = await api.post('/staff', form)
      setStaff(prev => [res.data, ...prev])
      toast.success('Staff member added')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to add staff member')
      return
    }
    setShowForm(false)
    setForm({ first_name:'', last_name:'', gender:'', position:'', department:'', phone:'', basic_salary:'', employment_type:'permanent', email:'', password:'', photo_url:'', portal_role:'teacher' })
  }

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div><h1 className="page-title">Staff Management</h1><p className="page-subtitle">{staff.length} staff members registered</p></div>
        <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}><Plus size={15} strokeWidth={2} /> Add staff</button>
      </div>

      {showForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Add Staff Member</span></div>
          <div className="card-body">
            <form onSubmit={handleCreate}>
              <PhotoUpload value={form.photo_url} onChange={url => setForm({ ...form, photo_url: url })} />
              <div className="form-row">
                <div className="form-group"><label className="form-label">First Name *</label><input className="form-control" required value={form.first_name} onChange={e=>setForm({...form,first_name:e.target.value})} /></div>
                <div className="form-group"><label className="form-label">Last Name *</label><input className="form-control" required value={form.last_name} onChange={e=>setForm({...form,last_name:e.target.value})} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Position *</label><input className="form-control" required value={form.position} onChange={e=>setForm({...form,position:e.target.value})} /></div>
                <div className="form-group"><label className="form-label">Department</label><input className="form-control" value={form.department} onChange={e=>setForm({...form,department:e.target.value})} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Basic Salary (ZMW)</label><input className="form-control" type="number" value={form.basic_salary} onChange={e=>setForm({...form,basic_salary:e.target.value})} /></div>
                <div className="form-group"><label className="form-label">Employment Type</label>
                  <select className="form-control" value={form.employment_type} onChange={e=>setForm({...form,employment_type:e.target.value})}>
                    <option value="permanent">Permanent</option><option value="contract">Contract</option><option value="part_time">Part-time</option>
                  </select>
                </div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Portal Email</label><input className="form-control" type="email" value={form.email} onChange={e=>setForm({...form,email:e.target.value})} /></div>
                <div className="form-group"><label className="form-label">Portal Password</label><input className="form-control" type="password" value={form.password} onChange={e=>setForm({...form,password:e.target.value})} /></div>
              </div>
              <div className="form-group" style={{ maxWidth: 220 }}>
                <label className="form-label">Portal Role</label>
                <select className="form-control" value={form.portal_role} onChange={e=>setForm({...form,portal_role:e.target.value})}>
                  <option value="teacher">Teacher</option>
                  <option value="receptionist">Receptionist</option>
                  <option value="librarian">Librarian</option>
                </select>
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Add staff member</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="card">
        <div className="table-wrap">
          <table>
            <thead><tr><th>Staff ID</th><th>Name</th><th>Position</th><th>Department</th><th>Phone</th><th>Salary</th><th>Type</th><th>Status</th></tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</td></tr>
              ) : staff.length === 0 ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No staff registered</td></tr>
              ) : staff.map(s => (
                <tr key={s.id} onClick={() => navigate(`/admin/staff/${s.id}`)} style={{ cursor: 'pointer' }}>
                  <td style={{ fontFamily:'monospace', fontSize:11, color:'#1C4ED8' }}>{s.staff_number}</td>
                  <td>
                    <div className="flex items-center gap-2">
                      <div style={{ width: 26, height: 26, borderRadius: '50%', overflow: 'hidden', background: '#F1F5F9', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)' }}>
                        {s.photo_url ? <img src={resolveMediaUrl(s.photo_url)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <User size={13} strokeWidth={1.75} />}
                      </div>
                      <span style={{ fontWeight:600, color:'var(--ink)' }}>{s.first_name} {s.last_name}</span>
                    </div>
                  </td>
                  <td>{s.position}</td>
                  <td style={{ fontSize:12, color:'var(--muted)' }}>{s.department}</td>
                  <td style={{ fontSize:12 }}>{s.phone}</td>
                  <td style={{ fontWeight:600 }}>K {parseFloat(s.basic_salary||0).toLocaleString()}</td>
                  <td><span className="badge badge-gray" style={{ textTransform:'capitalize' }}>{s.employment_type}</span></td>
                  <td><span className={`badge ${s.is_active?'badge-green':'badge-gray'}`}>{s.is_active?'Active':'Inactive'}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
