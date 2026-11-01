import { useState, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, User, Download, Archive, RotateCcw, Trash2, AlertCircle } from 'lucide-react'
import api, { resolveMediaUrl } from '../../utils/api'
import toast from 'react-hot-toast'
import PhotoUpload from '../../components/Shared/PhotoUpload'
import { usePdfPreview } from '../../context/PdfPreviewContext'
import { useAuth } from '../../context/AuthContext'
import { useConfirm } from '../../context/ConfirmContext'

const EMPTY_FORM = {
  first_name: '', last_name: '', gender: '', date_of_birth: '', address: '', house: '', email: '', password: '', photo_url: '',
  class_id: '',
  blood_type: '', allergies: '', medical_conditions: '', medications: '', emergency_contact_name: '', emergency_contact_phone: '', medical_notes: '',
}
const DRAFT_KEY = 'pcis_student_enroll_draft'

export default function Students() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { user } = useAuth()
  const basePath = user?.role === 'admin_officer' ? '/admin-officer' : user?.role === 'librarian' ? '/librarian' : '/admin'
  const { previewPdf } = usePdfPreview()
  const confirm = useConfirm()
  const [students, setStudents] = useState([])
  const [studentTotal, setStudentTotal] = useState(0)
  const [search, setSearch] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [showMedical, setShowMedical] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [hasDraft, setHasDraft] = useState(() => !!localStorage.getItem(DRAFT_KEY))
  const [classes, setClasses] = useState([])
  const [classFilter, setClassFilter] = useState('')

  const load = () => {
    setLoadError(false)
    const params = { search, status: showArchived ? 'inactive' : 'active', limit: 500 }
    if (classFilter) params.class_id = classFilter
    api.get('/students', { params })
      .then(r => { setStudents(r.data.students); setStudentTotal(r.data.total_filtered ?? r.data.students.length); setLoadError(false) })
      .catch(() => { setLoadError(true) })
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [search, showArchived, classFilter])

  // Auto-open enrol form when navigated here via Quick Action (?action=enrol)
  useEffect(() => {
    if (searchParams.get('action') === 'enrol') setShowForm(true)
  }, [searchParams])

  useEffect(() => {
    api.get('/classes').then(r => setClasses(r.data)).catch(() => setClasses([]))
  }, [])

  // Autosave the enrolment form to localStorage as it's filled in, so a
  // crashed browser/dead battery doesn't wipe out a half-completed enrolment.
  useEffect(() => {
    if (!showForm) return
    localStorage.setItem(DRAFT_KEY, JSON.stringify(form))
  }, [form, showForm])

  const resumeDraft = () => {
    try {
      const draft = JSON.parse(localStorage.getItem(DRAFT_KEY))
      if (draft) setForm(draft)
    } catch { /* corrupt draft, ignore */ }
    setShowForm(true)
    setHasDraft(false)
  }

  const discardDraft = () => {
    localStorage.removeItem(DRAFT_KEY)
    setHasDraft(false)
  }

  const handleCreate = async (e) => {
    e.preventDefault()
    try {
      const res = await api.post('/students', form)
      setStudents(prev => [res.data, ...prev])
      setShowForm(false)
      setShowMedical(false)
      setForm(EMPTY_FORM)
      localStorage.removeItem(DRAFT_KEY)
      setHasDraft(false)
      toast.success('Student enrolled successfully')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to enrol student')
    }
  }

  const handleArchive = async (s) => {
    const ok = await confirm({
      title: 'Archive student?',
      message: `Archive ${s.first_name} ${s.last_name}? Their fee, grade and attendance history is kept and they can be restored later.`,
      confirmLabel: 'Archive',
      danger: true,
    })
    if (!ok) return
    try {
      await api.delete(`/students/${s.id}`)
      toast.success('Student archived')
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to archive student') }
  }

  const handleRestore = async (s) => {
    try {
      await api.post(`/students/${s.id}/restore`)
      toast.success('Student restored')
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to restore student') }
  }

  const handlePermanentDelete = async (s) => {
    const ok = await confirm({
      title: 'Permanently delete student?',
      message: `This will permanently delete ${s.first_name} ${s.last_name} and ALL their records (fees, grades, attendance). This cannot be undone.`,
      confirmLabel: 'Delete permanently',
      danger: true,
    })
    if (!ok) return
    try {
      await api.delete(`/students/${s.id}/permanent`)
      toast.success('Student permanently deleted')
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to delete student') }
  }

  const balanceCell = (b) => {
    if (b === null || b === undefined) return <span style={{ color: 'var(--muted)' }}>—</span>
    const n = parseFloat(b)
    if (n > 0) return <span style={{ color: 'var(--red)', fontWeight: 600, fontSize: 12 }}>K {n.toLocaleString()}</span>
    return <span className="badge badge-green">Paid</span>
  }

  const handleReportCard = (s) => previewPdf(`/grades/student/${s.id}/report-card.pdf`, `report-card-${s.student_number}.pdf`)

  return (
    <div>
      <div className="page-header flex justify-between items-center" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h1 className="page-title">Students</h1>
          <p className="page-subtitle">{studentTotal} {showArchived ? 'archived' : 'active'} student{studentTotal !== 1 ? 's' : ''}</p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}><Plus size={15} strokeWidth={2} /> Enrol student</button>
      </div>

      {hasDraft && !showForm && (
        <div className="alert alert-info mb-4">
          <span>You have an unfinished enrolment draft saved from before.</span>
          <div className="flex gap-2" style={{ marginLeft: 'auto' }}>
            <button className="btn btn-primary btn-sm" onClick={resumeDraft}>Resume</button>
            <button className="btn btn-ghost btn-sm" onClick={discardDraft}>Discard</button>
          </div>
        </div>
      )}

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
                <div className="form-group"><label className="form-label">Address</label><input className="form-control" value={form.address} onChange={e => setForm({...form, address: e.target.value})} placeholder="Home address" /></div>
                <div className="form-group"><label className="form-label">House <span style={{ color:'var(--muted)', fontWeight:400 }}>(optional)</span></label><input className="form-control" value={form.house} onChange={e => setForm({...form, house: e.target.value})} placeholder="e.g. Red, Blue, Eagles" /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Portal Email</label><input className="form-control" type="email" placeholder="student@school.edu.zm" value={form.email} onChange={e => setForm({...form, email: e.target.value})} /></div>
                <div className="form-group"><label className="form-label">Portal Password</label><input className="form-control" type="password" placeholder="Min 8 characters" value={form.password} onChange={e => setForm({...form, password: e.target.value})} /></div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Assign to Class <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(optional)</span></label>
                  <select className="form-control" value={form.class_id} onChange={e => setForm({...form, class_id: e.target.value})}>
                    <option value="">— No class yet —</option>
                    {classes.map(c => (
                      <option key={c.id} value={c.id}>{c.grade_name} · {c.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <button type="button" className="btn btn-ghost btn-sm mb-4" onClick={() => setShowMedical(!showMedical)}>
                {showMedical ? 'Hide' : '+ Add'} medical information
              </button>
              {showMedical && (
                <div style={{ padding: 12, background: '#F8FAFC', borderRadius: 8, marginBottom: 16 }}>
                  <div className="form-row">
                    <div className="form-group"><label className="form-label">Blood Type</label>
                      <select className="form-control" value={form.blood_type} onChange={e => setForm({ ...form, blood_type: e.target.value })}>
                        <option value="">Unknown</option>
                        {['A+','A-','B+','B-','AB+','AB-','O+','O-'].map(bt => <option key={bt} value={bt}>{bt}</option>)}
                      </select>
                    </div>
                    <div className="form-group"><label className="form-label">Allergies</label><input className="form-control" placeholder="e.g. Peanuts, Penicillin" value={form.allergies} onChange={e => setForm({ ...form, allergies: e.target.value })} /></div>
                  </div>
                  <div className="form-row">
                    <div className="form-group"><label className="form-label">Medical Conditions</label><input className="form-control" placeholder="e.g. Asthma, Epilepsy" value={form.medical_conditions} onChange={e => setForm({ ...form, medical_conditions: e.target.value })} /></div>
                    <div className="form-group"><label className="form-label">Current Medications</label><input className="form-control" value={form.medications} onChange={e => setForm({ ...form, medications: e.target.value })} /></div>
                  </div>
                  <div className="form-row">
                    <div className="form-group"><label className="form-label">Emergency Contact Name</label><input className="form-control" value={form.emergency_contact_name} onChange={e => setForm({ ...form, emergency_contact_name: e.target.value })} /></div>
                    <div className="form-group"><label className="form-label">Emergency Contact Phone</label><input className="form-control" value={form.emergency_contact_phone} onChange={e => setForm({ ...form, emergency_contact_phone: e.target.value })} /></div>
                  </div>
                  <div className="form-group"><label className="form-label">Other Medical Notes</label><textarea className="form-control" rows={2} value={form.medical_notes} onChange={e => setForm({ ...form, medical_notes: e.target.value })} /></div>
                </div>
              )}

              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Enrol student</button>
                <button type="button" className="btn btn-ghost" onClick={() => { setShowForm(false); discardDraft(); setForm(EMPTY_FORM) }}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Search */}
      <div className="flex gap-2 mb-4 items-center" style={{ flexWrap: 'wrap' }}>
        <input className="form-control" placeholder="Search by name or ID..." style={{ maxWidth: 280 }} value={search} onChange={e => setSearch(e.target.value)} />
        <select className="form-control" style={{ maxWidth: 220 }} value={classFilter} onChange={e => setClassFilter(e.target.value)}>
          <option value="">All classes</option>
          {classes.map(c => <option key={c.id} value={c.id}>{c.name}{c.grade_name ? ` — ${c.grade_name}` : ''}</option>)}
        </select>
        <label className="flex items-center gap-2" style={{ fontSize: 13, color: 'var(--muted)', cursor: 'pointer' }}>
          <input type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.target.checked)} /> Show archived
        </label>
      </div>

      {loadError && (
        <div role="alert" className="state-error mb-4">
          <AlertCircle size={16} aria-hidden="true" />
          <span className="state-error-msg">Couldn't load the student list.</span>
          <button onClick={() => { setLoading(true); load() }} className="btn btn-ghost btn-sm">Try again</button>
        </div>
      )}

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
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }} aria-busy="true">Loading...</td></tr>
              ) : loadError ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>—</td></tr>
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
                  <td>{balanceCell(s.balance)}</td>
                  <td><span className={`badge ${s.is_active ? 'badge-green' : 'badge-gray'}`}>{s.is_active ? 'Active' : 'Archived'}</span></td>
                  <td className="flex gap-2">
                    <button className="btn btn-ghost btn-sm" onClick={(e) => { e.stopPropagation(); handleReportCard(s) }}><Download size={13} strokeWidth={2} /> Report card</button>
                    {s.is_active ? (
                      <button className="btn btn-ghost btn-sm" onClick={(e) => { e.stopPropagation(); handleArchive(s) }}><Archive size={13} strokeWidth={2} /> Archive</button>
                    ) : (
                      <>
                        <button className="btn btn-ghost btn-sm" onClick={(e) => { e.stopPropagation(); handleRestore(s) }}><RotateCcw size={13} strokeWidth={2} /> Restore</button>
                        <button className="btn btn-ghost btn-sm" style={{ color: 'var(--red)' }} onClick={(e) => { e.stopPropagation(); handlePermanentDelete(s) }}><Trash2 size={13} strokeWidth={2} /> Delete</button>
                      </>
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
