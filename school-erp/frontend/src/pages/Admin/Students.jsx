import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, User, Download, Archive, RotateCcw, Trash2, MoreVertical, Eye, Search, X } from 'lucide-react'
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

function DropItem({ icon, label, onClick, danger }) {
  const [hovered, setHovered] = useState(false)
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'flex', alignItems: 'center', gap: 8, width: '100%',
        padding: '8px 14px', background: hovered ? (danger ? '#fff1f2' : '#f8fafc') : 'transparent',
        border: 'none', cursor: 'pointer', fontSize: 13, fontWeight: 500,
        color: danger ? '#dc2626' : '#374151', textAlign: 'left',
      }}
    >
      {icon}{label}
    </button>
  )
}

export default function Students() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const basePath = user?.role === 'admin_officer' ? '/admin-officer' : user?.role === 'librarian' ? '/librarian' : '/admin'
  const { previewPdf } = usePdfPreview()
  const confirm = useConfirm()

  const [students, setStudents] = useState([])
  const [studentTotal, setStudentTotal] = useState(0)
  const [search, setSearch] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [showMedical, setShowMedical] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [hasDraft, setHasDraft] = useState(() => !!localStorage.getItem(DRAFT_KEY))
  const [classes, setClasses] = useState([])
  const [classFilter, setClassFilter] = useState('')
  const [openMenu, setOpenMenu] = useState(null)
  const [isMobile, setIsMobile] = useState(() => window.innerWidth < 768)
  const menuRefs = useRef({})

  useEffect(() => {
    const handler = () => setIsMobile(window.innerWidth < 768)
    window.addEventListener('resize', handler)
    return () => window.removeEventListener('resize', handler)
  }, [])

  useEffect(() => {
    if (!openMenu) return
    const handler = (e) => {
      const ref = menuRefs.current[openMenu]
      if (ref && !ref.contains(e.target)) setOpenMenu(null)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [openMenu])

  const load = () => {
    const params = { search, status: showArchived ? 'inactive' : 'active', limit: 500 }
    if (classFilter) params.class_id = classFilter
    api.get('/students', { params })
      .then(r => { setStudents(r.data.students); setStudentTotal(r.data.total_filtered ?? r.data.students.length) })
      .catch(() => { setStudents([]); setStudentTotal(0) })
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [search, showArchived, classFilter])

  useEffect(() => {
    api.get('/classes').then(r => setClasses(r.data)).catch(() => setClasses([]))
  }, [])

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

  const handleReportCard = (s) => previewPdf(`/grades/student/${s.id}/report-card.pdf`, `report-card-${s.student_number}.pdf`)

  // Desktop table: returns React badge element
  const balanceCell = (b) => {
    if (b === null || b === undefined) return <span style={{ color: 'var(--muted)' }}>—</span>
    const n = parseFloat(b)
    if (n > 0) return <span style={{ color: 'var(--red)', fontWeight: 600, fontSize: 12 }}>K {n.toLocaleString()}</span>
    return <span className="badge badge-green">Paid</span>
  }

  // Mobile card: returns plain text/element (no .badge class)
  const balanceMobile = (b) => {
    if (b === null || b === undefined) return <span style={{ color: '#94a3b8' }}>—</span>
    const n = parseFloat(b)
    if (n > 0) return <span style={{ color: '#dc2626', fontWeight: 700 }}>K {n.toLocaleString()}</span>
    return <span style={{ color: '#16a34a', fontWeight: 700 }}>Paid</span>
  }

  const QuickBtn = ({ icon, label, onClick }) => (
    <button
      onClick={onClick}
      style={{
        flex: 1, padding: '8px 4px', background: '#f8fafc', border: '1px solid #e2e8f0',
        borderRadius: 8, fontSize: 11, fontWeight: 500, color: '#475569', cursor: 'pointer',
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, lineHeight: 1,
      }}
    >
      {icon}{label}
    </button>
  )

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

      {/* Enrolment form */}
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
                <div className="form-group"><label className="form-label">Portal Email <span style={{ color:'var(--muted)', fontWeight:400 }}>(optional)</span></label><input className="form-control" type="email" placeholder="Leave blank to skip portal setup" value={form.email} onChange={e => setForm({...form, email: e.target.value})} /></div>
                <div className="form-group"><label className="form-label">Portal Password <span style={{ color:'var(--muted)', fontWeight:400 }}>(required if email set)</span></label><input className="form-control" type="password" placeholder="Min 8 characters" value={form.password} onChange={e => setForm({...form, password: e.target.value})} /></div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Assign to Class <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(optional)</span></label>
                  <select className="form-control" value={form.class_id} onChange={e => setForm({...form, class_id: e.target.value})}>
                    <option value="">— No class yet —</option>
                    {classes.map(c => <option key={c.id} value={c.id}>{c.grade_name} · {c.name}</option>)}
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

      {/* Search + filters */}
      <div className="flex gap-2 mb-4 items-center" style={{ flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: isMobile ? 1 : 'none' }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8', pointerEvents: 'none' }} />
          <input
            className="form-control"
            placeholder="Search by name or ID…"
            style={{ paddingLeft: 32, maxWidth: isMobile ? '100%' : 280, width: isMobile ? '100%' : undefined }}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {search && (
            <button onClick={() => setSearch('')} style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', display: 'flex', padding: 0 }}>
              <X size={13} />
            </button>
          )}
        </div>
        <select className="form-control" style={{ maxWidth: isMobile ? '100%' : 220, flex: isMobile ? 1 : 'none' }} value={classFilter} onChange={e => setClassFilter(e.target.value)}>
          <option value="">All classes</option>
          {classes.map(c => <option key={c.id} value={c.id}>{c.name}{c.grade_name ? ` — ${c.grade_name}` : ''}</option>)}
        </select>
        <label className="flex items-center gap-2" style={{ fontSize: 13, color: 'var(--muted)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
          <input type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.target.checked)} /> Show archived
        </label>
      </div>

      {/* ── MOBILE: card layout ── */}
      {isMobile ? (
        <div>
          {loading ? (
            <div style={{ textAlign: 'center', padding: 40, color: '#94a3b8', fontSize: 14 }}>Loading…</div>
          ) : students.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 40, color: '#94a3b8', fontSize: 14 }}>No students found</div>
          ) : students.map(s => {
            const isMenuOpen = openMenu === s.id
            const classInfo = [s.grade_name, s.class_name].filter(Boolean).join(' · ')
            return (
              <div
                key={s.id}
                style={{
                  background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14,
                  padding: '14px 14px 12px', boxShadow: '0 1px 4px rgba(0,0,0,0.06)', marginBottom: 10,
                }}
              >
                {/* Header row: label + status badge */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <span style={{ fontSize: 11, fontWeight: 600, color: '#94a3b8', letterSpacing: '0.03em', textTransform: 'uppercase' }}>Student profile</span>
                  <span style={{
                    background: s.is_active ? '#dcfce7' : '#f1f5f9',
                    color: s.is_active ? '#16a34a' : '#64748b',
                    border: `1px solid ${s.is_active ? '#86efac' : '#cbd5e1'}`,
                    borderRadius: 20, padding: '2px 10px', fontSize: 11, fontWeight: 600,
                  }}>
                    {s.is_active ? 'Active' : 'Archived'}
                  </span>
                </div>

                {/* Avatar + name + three-dot */}
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 12 }}>
                  <div style={{
                    width: 50, height: 50, borderRadius: 10, background: '#f1f5f9',
                    flexShrink: 0, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    {s.photo_url
                      ? <img src={resolveMediaUrl(s.photo_url)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      : <User size={22} style={{ color: '#94a3b8' }} />}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 15, color: '#0f172a', marginBottom: 2 }}>{s.first_name} {s.last_name}</div>
                    <div style={{ fontSize: 12, color: '#64748b', fontFamily: 'monospace', marginBottom: 2 }}>{s.student_number}</div>
                    <div style={{ fontSize: 12, color: '#94a3b8' }}>{classInfo || '—'}</div>
                  </div>
                  <div ref={el => { menuRefs.current[s.id] = el }} style={{ position: 'relative' }}>
                    <button
                      onClick={() => setOpenMenu(isMenuOpen ? null : s.id)}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4, color: '#94a3b8', borderRadius: 6, display: 'flex' }}
                    >
                      <MoreVertical size={18} />
                    </button>
                    {isMenuOpen && (
                      <div style={{
                        position: 'absolute', right: 0, top: '110%', zIndex: 200,
                        background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10,
                        boxShadow: '0 4px 16px rgba(0,0,0,0.12)', minWidth: 170, padding: '4px 0',
                      }}>
                        <DropItem icon={<Eye size={14}/>} label="View profile" onClick={() => { setOpenMenu(null); navigate(`${basePath}/students/${s.id}`) }} />
                        <DropItem icon={<Download size={14}/>} label="Report card" onClick={() => { setOpenMenu(null); handleReportCard(s) }} />
                        {s.is_active ? (
                          <DropItem icon={<Archive size={14}/>} label="Archive student" onClick={() => { setOpenMenu(null); handleArchive(s) }} danger />
                        ) : (
                          <>
                            <DropItem icon={<RotateCcw size={14}/>} label="Restore student" onClick={() => { setOpenMenu(null); handleRestore(s) }} />
                            <DropItem icon={<Trash2 size={14}/>} label="Delete permanently" onClick={() => { setOpenMenu(null); handlePermanentDelete(s) }} danger />
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Divider */}
                <div style={{ borderTop: '1px solid #f1f5f9', marginBottom: 12 }} />

                {/* Info grid */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 12px', marginBottom: 12 }}>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 600, color: '#94a3b8', letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: 2 }}>Email / Portal</div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#0f172a' }}>{s.email ? 'Portal linked' : 'No portal'}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 600, color: '#94a3b8', letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: 2 }}>Fee Balance</div>
                    <div style={{ fontSize: 13 }}>{balanceMobile(s.balance)}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 600, color: '#94a3b8', letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: 2 }}>Enrolment</div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: s.is_active ? '#16a34a' : '#64748b' }}>{s.is_active ? 'Active' : 'Archived'}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 600, color: '#94a3b8', letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: 2 }}>Class</div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#0f172a' }}>{s.class_name || '—'}</div>
                  </div>
                </div>

                {/* Quick action buttons */}
                <div style={{ display: 'flex', gap: 8 }}>
                  <QuickBtn icon={<Eye size={15}/>} label="Profile" onClick={() => navigate(`${basePath}/students/${s.id}`)} />
                  <QuickBtn icon={<Download size={15}/>} label="Report card" onClick={() => handleReportCard(s)} />
                  {s.is_active
                    ? <QuickBtn icon={<Archive size={15}/>} label="Archive" onClick={() => handleArchive(s)} />
                    : <QuickBtn icon={<RotateCcw size={15}/>} label="Restore" onClick={() => handleRestore(s)} />}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        /* ── DESKTOP: table layout ── */
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Student ID</th><th>Name</th><th>Class</th><th>Grade</th><th>Email / Portal</th><th>Balance</th><th>Status</th><th></th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={8} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading…</td></tr>
                ) : students.length === 0 ? (
                  <tr><td colSpan={8} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No students found</td></tr>
                ) : students.map(s => (
                  <tr key={s.id} onClick={() => navigate(`${basePath}/students/${s.id}`)} style={{ cursor: 'pointer' }}>
                    <td><span style={{ fontFamily: 'monospace', fontSize: 12, color: '#1C4ED8' }}>{s.student_number}</span></td>
                    <td>
                      <div className="flex items-center gap-2">
                        <div style={{ width: 28, height: 28, borderRadius: '50%', overflow: 'hidden', background: '#F1F5F9', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)' }}>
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
                    <td>
                      <div className="flex gap-2" onClick={e => e.stopPropagation()}>
                        <button className="btn btn-ghost btn-sm" onClick={() => handleReportCard(s)}><Download size={13} strokeWidth={2} /> Report card</button>
                        {s.is_active ? (
                          <button className="btn btn-ghost btn-sm" onClick={() => handleArchive(s)}><Archive size={13} strokeWidth={2} /> Archive</button>
                        ) : (
                          <>
                            <button className="btn btn-ghost btn-sm" onClick={() => handleRestore(s)}><RotateCcw size={13} strokeWidth={2} /> Restore</button>
                            <button className="btn btn-ghost btn-sm" style={{ color: 'var(--red)' }} onClick={() => handlePermanentDelete(s)}><Trash2 size={13} strokeWidth={2} /> Delete</button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
