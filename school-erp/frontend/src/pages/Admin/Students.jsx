import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, User, Download } from 'lucide-react'
import api, { resolveMediaUrl } from '../../utils/api'
import toast from 'react-hot-toast'
import PhotoUpload from '../../components/Shared/PhotoUpload'
import { usePdfPreview } from '../../context/PdfPreviewContext'
import { useAuth } from '../../context/AuthContext'

const DEMO_STUDENTS = [
  { id: '1', student_number: 'STU-2026-001', first_name: 'Esther', last_name: 'Kamwendo', class_name: '8A', grade_name: 'Grade 8', email: 'esther@student.edu.zm', is_active: true, balance: 0 },
  { id: '2', student_number: 'STU-2026-002', first_name: 'Mwila', last_name: 'Chileshe', class_name: '10B', grade_name: 'Grade 10', email: 'mwila@student.edu.zm', is_active: true, balance: 3650 },
  { id: '3', student_number: 'STU-2026-003', first_name: 'Tasila', last_name: 'Mwape', class_name: '7C', grade_name: 'Grade 7', email: null, is_active: true, balance: 1800 },
  { id: '4', student_number: 'STU-2026-004', first_name: 'Bwalya', last_name: 'Lungu', class_name: '11A', grade_name: 'Grade 11', email: 'bwalya@student.edu.zm', is_active: true, balance: 0 },
  { id: '5', student_number: 'STU-2026-005', first_name: 'Chanda', last_name: 'Mulenga', class_name: '9A', grade_name: 'Grade 9', email: null, is_active: false, balance: 0 },
]

export default function Students() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const basePath = user?.role === 'receptionist' ? '/receptionist' : user?.role === 'librarian' ? '/librarian' : '/admin'
  const { previewPdf } = usePdfPreview()
  const [students, setStudents] = useState([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ first_name: '', last_name: '', gender: '', date_of_birth: '', email: '', password: '', photo_url: '' })

  useEffect(() => {
    api.get('/students', { params: { search } }).then(r => setStudents(r.data.students)).catch(() => {
      setStudents(DEMO_STUDENTS.filter(s => !search || (s.first_name + ' ' + s.last_name).toLowerCase().includes(search.toLowerCase())))
    }).finally(() => setLoading(false))
  }, [search])

  const handleCreate = async (e) => {
    e.preventDefault()
    try {
      const res = await api.post('/students', form)
      setStudents(prev => [res.data, ...prev])
      setShowForm(false)
      setForm({ first_name: '', last_name: '', gender: '', date_of_birth: '', email: '', password: '', photo_url: '' })
      toast.success('Student enrolled successfully')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to enrol student')
    }
  }

  const fmtBalance = (b) => b > 0 ? `K ${parseFloat(b).toLocaleString()}` : null

  const handleReportCard = (s) => previewPdf(`/grades/student/${s.id}/report-card.pdf`, `report-card-${s.student_number}.pdf`)

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div>
          <h1 className="page-title">Students</h1>
          <p className="page-subtitle">{students.length} students enrolled</p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}><Plus size={15} strokeWidth={2} /> Enrol student</button>
      </div>

      {/* Enrol form */}
      {showForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">New Student Enrolment</span></div>
          <div className="card-body">
            <form onSubmit={handleCreate}>
              <PhotoUpload value={form.photo_url} onChange={url => setForm({ ...form, photo_url: url })} />
              <div className="form-row">
                <div className="form-group"><label className="form-label">First Name *</label><input className="form-control" required value={form.first_name} onChange={e => setForm({...form, first_name: e.target.value})} /></div>
                <div className="form-group"><label className="form-label">Last Name *</label><input className="form-control" required value={form.last_name} onChange={e => setForm({...form, last_name: e.target.value})} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Gender</label>
                  <select className="form-control" value={form.gender} onChange={e => setForm({...form, gender: e.target.value})}>
                    <option value="">Select</option><option value="male">Male</option><option value="female">Female</option>
                  </select>
                </div>
                <div className="form-group"><label className="form-label">Date of Birth</label><input className="form-control" type="date" value={form.date_of_birth} onChange={e => setForm({...form, date_of_birth: e.target.value})} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Portal Email</label><input className="form-control" type="email" placeholder="student@school.edu.zm" value={form.email} onChange={e => setForm({...form, email: e.target.value})} /></div>
                <div className="form-group"><label className="form-label">Portal Password</label><input className="form-control" type="password" placeholder="Min 8 characters" value={form.password} onChange={e => setForm({...form, password: e.target.value})} /></div>
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Enrol student</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Search */}
      <div className="flex gap-2 mb-4">
        <input className="form-control" placeholder="Search by name or ID..." style={{ maxWidth: 280 }} value={search} onChange={e => setSearch(e.target.value)} />
      </div>

      <div className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Student ID</th><th>Name</th><th>Class</th><th>Grade</th><th>Email</th><th>Balance</th><th>Status</th><th></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</td></tr>
              ) : students.length === 0 ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No students found</td></tr>
              ) : students.map(s => (
                <tr key={s.id} onClick={() => navigate(`${basePath}/students/${s.id}`)} style={{ cursor: 'pointer' }}>
                  <td><span style={{ fontFamily: 'monospace', fontSize: 12, color: '#1C4ED8' }}>{s.student_number}</span></td>
                  <td>
                    <div className="flex items-center gap-2">
                      <div style={{ width: 26, height: 26, borderRadius: '50%', overflow: 'hidden', background: '#F1F5F9', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)' }}>
                        {s.photo_url ? <img src={resolveMediaUrl(s.photo_url)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <User size={13} strokeWidth={1.75} />}
                      </div>
                      <span style={{ fontWeight: 600, color: 'var(--ink)' }}>{s.first_name} {s.last_name}</span>
                    </div>
                  </td>
                  <td>{s.class_name || '—'}</td>
                  <td>{s.grade_name || '—'}</td>
                  <td style={{ fontSize: 12 }}>{s.email || <span style={{ color: 'var(--muted)' }}>No portal</span>}</td>
                  <td>{fmtBalance(s.balance) ? <span style={{ color: 'var(--red)', fontWeight: 600, fontSize: 12 }}>{fmtBalance(s.balance)}</span> : <span className="badge badge-green">Paid</span>}</td>
                  <td><span className={`badge ${s.is_active ? 'badge-green' : 'badge-gray'}`}>{s.is_active ? 'Active' : 'Inactive'}</span></td>
                  <td><button className="btn btn-ghost btn-sm" onClick={(e) => { e.stopPropagation(); handleReportCard(s) }}><Download size={13} strokeWidth={2} /> Report card</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
