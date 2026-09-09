import { useState, useEffect, useRef } from 'react'
import { useParams, Link } from 'react-router-dom'
import { ArrowLeft, Download, Plus, Trash2, User, Bus, HeartPulse, Archive, RotateCcw, Pencil } from 'lucide-react'
import api, { resolveMediaUrl } from '../../utils/api'
import toast from 'react-hot-toast'
import { usePdfPreview } from '../../context/PdfPreviewContext'
import { useAuth } from '../../context/AuthContext'
import { useConfirm } from '../../context/ConfirmContext'

const EMPTY_MEDICAL = { blood_type: '', allergies: '', medical_conditions: '', medications: '', emergency_contact_name: '', emergency_contact_phone: '', medical_notes: '' }

export default function StudentProfile() {
  const { id } = useParams()
  const { user } = useAuth()
  const basePath = user?.role === 'admin_officer' ? '/admin-officer' : user?.role === 'librarian' ? '/librarian' : '/admin'
  const { previewPdf } = usePdfPreview()
  const confirm = useConfirm()
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [showLinkForm, setShowLinkForm] = useState(false)
  const [linkForm, setLinkForm] = useState({ email: '', first_name: '', last_name: '', phone: '', relationship: 'guardian', password: '' })
  const [parentLookup, setParentLookup] = useState(null) // { found, first_name, last_name, phone, has_portal }
  const lookupTimer = useRef(null)
  const [editingMedical, setEditingMedical] = useState(false)
  const [medicalForm, setMedicalForm] = useState(EMPTY_MEDICAL)
  const [terms, setTerms] = useState([])
  const [selectedTermId, setSelectedTermId] = useState(null)
  const [termGrades, setTermGrades] = useState(null)
  const [showPortalForm, setShowPortalForm] = useState(false)
  const [portalForm, setPortalForm] = useState({ email: '', password: '' })
  const [grantingParentId, setGrantingParentId] = useState(null)
  const [grantPassword, setGrantPassword] = useState('')
  const [resetingParentId, setResetingParentId] = useState(null)
  const [resetParentPw, setResetParentPw] = useState('')
  const [editingInfo, setEditingInfo] = useState(false)
  const [infoForm, setInfoForm] = useState({})
  const [classes, setClasses] = useState([])

  const load = () => {
    api.get(`/students/${id}/profile`).then(r => setProfile(r.data)).catch(() => setProfile(null)).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [id])

  useEffect(() => {
    api.get('/reports/meta').then(r => setTerms(r.data.terms || [])).catch(() => {})
    api.get('/classes').then(r => setClasses(r.data || [])).catch(() => {})
  }, [])

  const startEditInfo = (s) => {
    setInfoForm({
      first_name: s.first_name || '',
      last_name: s.last_name || '',
      gender: s.gender || '',
      date_of_birth: s.date_of_birth ? s.date_of_birth.slice(0, 10) : '',
      address: s.address || '',
      house: s.house || '',
      class_id: s.class_id || '',
    })
    setEditingInfo(true)
  }

  const handleSaveInfo = async (e) => {
    e.preventDefault()
    const s = profile.student
    try {
      await api.put(`/students/${id}`, {
        first_name: infoForm.first_name,
        last_name: infoForm.last_name,
        gender: infoForm.gender || null,
        date_of_birth: infoForm.date_of_birth || null,
        address: infoForm.address || null,
        house: infoForm.house || null,
        is_active: s.is_active,
        blood_type: s.blood_type,
        allergies: s.allergies,
        medical_conditions: s.medical_conditions,
        medications: s.medications,
        emergency_contact_name: s.emergency_contact_name,
        emergency_contact_phone: s.emergency_contact_phone,
        medical_notes: s.medical_notes,
      })
      if (infoForm.class_id && infoForm.class_id !== s.class_id) {
        await api.post(`/students/${id}/enroll`, { class_id: infoForm.class_id }).catch(() => {})
      }
      toast.success('Student information updated')
      setEditingInfo(false)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to save') }
  }

  useEffect(() => {
    if (!id || !profile) return
    if (selectedTermId === null) { setTermGrades(null); return }
    api.get(`/grades/student/${id}?term_id=${selectedTermId}`).then(r => setTermGrades(r.data)).catch(() => setTermGrades([]))
  }, [id, selectedTermId, profile])

  const startEditMedical = () => {
    const s = profile.student
    setMedicalForm({
      blood_type: s.blood_type || '', allergies: s.allergies || '', medical_conditions: s.medical_conditions || '',
      medications: s.medications || '', emergency_contact_name: s.emergency_contact_name || '', emergency_contact_phone: s.emergency_contact_phone || '', medical_notes: s.medical_notes || '',
    })
    setEditingMedical(true)
  }

  const handleSaveMedical = async (e) => {
    e.preventDefault()
    try {
      const s = profile.student
      await api.put(`/students/${id}`, {
        first_name: s.first_name, last_name: s.last_name, gender: s.gender, date_of_birth: s.date_of_birth, address: s.address, is_active: s.is_active,
        ...medicalForm,
      })
      toast.success('Medical information updated')
      setEditingMedical(false)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to save') }
  }

  const handleArchive = async () => {
    const ok = await confirm({
      title: 'Archive student?',
      message: 'Archive this student? Their history is kept and they can be restored later.',
      confirmLabel: 'Archive',
      danger: true,
    })
    if (!ok) return
    try { await api.delete(`/students/${id}`); toast.success('Student archived'); load() }
    catch (err) { toast.error(err.response?.data?.error || 'Failed to archive') }
  }

  const handleRestore = async () => {
    try { await api.post(`/students/${id}/restore`); toast.success('Student restored'); load() }
    catch (err) { toast.error(err.response?.data?.error || 'Failed to restore') }
  }

  const handleLinkEmailChange = (email) => {
    setLinkForm(f => ({ ...f, email }))
    setParentLookup(null)
    clearTimeout(lookupTimer.current)
    if (!email || !email.includes('@')) return
    lookupTimer.current = setTimeout(async () => {
      try {
        const res = await api.get(`/students/parent-lookup?email=${encodeURIComponent(email)}`)
        const data = res.data
        setParentLookup(data)
        if (data.found) {
          setLinkForm(f => ({ ...f, first_name: data.first_name, last_name: data.last_name, phone: data.phone || '' }))
        }
      } catch { /* silent */ }
    }, 500)
  }

  const handleLinkParent = async (e) => {
    e.preventDefault()
    try {
      await api.post(`/students/${id}/link-parent`, linkForm)
      toast.success('Guardian linked')
      setShowLinkForm(false)
      setLinkForm({ email: '', first_name: '', last_name: '', phone: '', relationship: 'guardian', password: '' })
      setParentLookup(null)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to link guardian') }
  }

  const handleUnlink = async (parentId) => {
    try { await api.delete(`/students/${id}/link-parent/${parentId}`); toast.success('Guardian unlinked'); load() }
    catch { toast.error('Failed to unlink guardian') }
  }

  const handleSetStudentPortal = async (e) => {
    e.preventDefault()
    try {
      await api.post(`/students/${id}/portal-access`, portalForm)
      toast.success(student?.user_id ? 'Portal credentials updated' : 'Portal access created')
      setShowPortalForm(false)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to set portal access') }
  }

  const handleGrantParentAccess = async (parentId) => {
    if (!grantPassword || grantPassword.length < 8) { toast.error('Password must be at least 8 characters'); return }
    try {
      await api.post(`/students/${id}/link-parent/${parentId}/portal-access`, { password: grantPassword })
      toast.success('Portal access granted')
      setGrantingParentId(null)
      setGrantPassword('')
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to grant access') }
  }

  const handleResetParentPassword = async (userId) => {
    if (!resetParentPw || resetParentPw.length < 8) { toast.error('Password must be at least 8 characters'); return }
    try {
      await api.post(`/users/${userId}/reset-password`, { password: resetParentPw })
      toast.success('Password updated — parent can now log in')
      setResetingParentId(null)
      setResetParentPw('')
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to reset password') }
  }

  const handleReportCard = () => {
    const termParam = selectedTermId ? `?term_id=${selectedTermId}` : ''
    previewPdf(`/grades/student/${id}/report-card.pdf${termParam}`, `report-card-${profile.student.student_number}.pdf`)
  }

  if (loading) return <div className="loading">Loading...</div>
  if (!profile) return <div className="empty"><div className="empty-title">Student not found</div></div>

  const { student, parents, attendance, grades, fees, transport } = profile
  const displayGrades = termGrades ?? grades
  const overall = displayGrades.filter(g => g.average !== null)
  const overallAvg = overall.length ? Math.round(overall.reduce((a, b) => a + parseFloat(b.average), 0) / overall.length * 10) / 10 : null
  const canSeeFees = ['admin', 'super_admin', 'finance'].includes(user?.role)

  return (
    <div>
      <Link to={`${basePath}/students`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--muted)', textDecoration: 'none', marginBottom: 14 }}>
        <ArrowLeft size={14} strokeWidth={2} /> Back to Students
      </Link>

      <div className="page-header flex justify-between items-center">
        <div className="flex items-center gap-3">
          <div style={{ width: 56, height: 56, borderRadius: '50%', overflow: 'hidden', background: '#F1F5F9', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)' }}>
            {student.photo_url ? <img src={resolveMediaUrl(student.photo_url)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <User size={26} strokeWidth={1.5} />}
          </div>
          <div>
            <h1 className="page-title">{student.first_name} {student.last_name}</h1>
            <p className="page-subtitle">
              <span style={{ fontFamily: 'monospace', color: '#1C4ED8' }}>{student.student_number}</span>
              {' · '}{student.class_name || 'No class'} {student.grade_name ? `(${student.grade_name})` : ''}
              {' · '}<span className={`badge ${student.is_active ? 'badge-green' : 'badge-gray'}`}>{student.is_active ? 'Active' : 'Inactive'}</span>
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <button className="btn btn-secondary" onClick={handleReportCard}>
            <Download size={14} strokeWidth={2} />
            {selectedTermId ? `Report card — ${terms.find(t => t.id === selectedTermId)?.name ?? ''}` : 'Report card'}
          </button>
          {student.is_active ? (
            <button className="btn btn-ghost" onClick={handleArchive}><Archive size={14} strokeWidth={2} /> Archive</button>
          ) : (
            <button className="btn btn-ghost" onClick={handleRestore}><RotateCcw size={14} strokeWidth={2} /> Restore</button>
          )}
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat-card"><div className="stat-label">Attendance Rate</div><div className="stat-value" style={{ color: 'var(--green)' }}>{attendance.rate ?? '—'}%</div></div>
        <div className="stat-card"><div className="stat-label">Overall Average</div><div className="stat-value">{overallAvg !== null ? `${overallAvg}%` : '—'}</div></div>
        {canSeeFees && <div className="stat-card"><div className="stat-label">Fee Balance</div><div className="stat-value" style={{ color: fees.balance > 0 ? 'var(--red)' : 'var(--green)' }}>K {fees.balance.toLocaleString()}</div></div>}
        <div className="stat-card"><div className="stat-label">Subjects Graded</div><div className="stat-value">{displayGrades.length}</div></div>
      </div>

      {/* ── Student Information ──────────────────────────────────────────── */}
      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Student Information</span>
          {!editingInfo ? (
            <button className="btn btn-ghost btn-sm" onClick={() => startEditInfo(student)}>
              <Pencil size={13} strokeWidth={2} /> Edit
            </button>
          ) : (
            <button className="btn btn-ghost btn-sm" onClick={() => setEditingInfo(false)}>Cancel</button>
          )}
        </div>
        <div className="card-body">
          {editingInfo ? (
            <form onSubmit={handleSaveInfo}>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">First Name *</label>
                  <input className="form-control" required value={infoForm.first_name} onChange={e => setInfoForm({ ...infoForm, first_name: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Last Name *</label>
                  <input className="form-control" required value={infoForm.last_name} onChange={e => setInfoForm({ ...infoForm, last_name: e.target.value })} />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Gender</label>
                  <select className="form-control" value={infoForm.gender} onChange={e => setInfoForm({ ...infoForm, gender: e.target.value })}>
                    <option value="">— Select —</option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Date of Birth</label>
                  <input className="form-control" type="date" value={infoForm.date_of_birth} onChange={e => setInfoForm({ ...infoForm, date_of_birth: e.target.value })} />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Class</label>
                  <select className="form-control" value={infoForm.class_id} onChange={e => setInfoForm({ ...infoForm, class_id: e.target.value })}>
                    <option value="">— No class —</option>
                    {classes.map(c => <option key={c.id} value={c.id}>{c.grade_name ? `${c.grade_name} — ${c.name}` : c.name}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">House</label>
                  <input className="form-control" value={infoForm.house} onChange={e => setInfoForm({ ...infoForm, house: e.target.value })} placeholder="e.g. Red, Blue" />
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">Address</label>
                <input className="form-control" value={infoForm.address} onChange={e => setInfoForm({ ...infoForm, address: e.target.value })} />
              </div>
              <div className="flex gap-2 mt-2">
                <button type="submit" className="btn btn-primary btn-sm">Save changes</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingInfo(false)}>Cancel</button>
              </div>
            </form>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '8px 24px', fontSize: 13 }}>
              <div><span style={{ color: 'var(--muted)', fontSize: 11, display: 'block', marginBottom: 2 }}>FULL NAME</span>{student.first_name} {student.last_name}</div>
              <div><span style={{ color: 'var(--muted)', fontSize: 11, display: 'block', marginBottom: 2 }}>GENDER</span>{student.gender ? student.gender.charAt(0).toUpperCase() + student.gender.slice(1) : '—'}</div>
              <div><span style={{ color: 'var(--muted)', fontSize: 11, display: 'block', marginBottom: 2 }}>DATE OF BIRTH</span>{student.date_of_birth ? new Date(student.date_of_birth).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</div>
              <div><span style={{ color: 'var(--muted)', fontSize: 11, display: 'block', marginBottom: 2 }}>CLASS</span>{student.class_name ? `${student.grade_name ? student.grade_name + ' — ' : ''}${student.class_name}` : '—'}</div>
              <div><span style={{ color: 'var(--muted)', fontSize: 11, display: 'block', marginBottom: 2 }}>HOUSE</span>{student.house || '—'}</div>
              <div><span style={{ color: 'var(--muted)', fontSize: 11, display: 'block', marginBottom: 2 }}>ADDRESS</span>{student.address || '—'}</div>
            </div>
          )}
        </div>
      </div>

      <div className="grid-2">
        <div className="card mb-4">
          <div className="card-header">
            <span className="card-title">Guardians</span>
            <button className="btn btn-ghost btn-sm" onClick={() => setShowLinkForm(!showLinkForm)}><Plus size={13} strokeWidth={2} /> Link guardian</button>
          </div>
          <div className="card-body">
            {showLinkForm && (
              <form onSubmit={handleLinkParent} className="mb-4" style={{ paddingBottom: 16, borderBottom: '1px solid var(--border)' }}>
                <div style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: 8, padding: '10px 14px', marginBottom: 16, fontSize: 13, color: '#1E40AF', lineHeight: 1.5 }}>
                  <strong>Parent already registered?</strong> Just enter their email — the name and phone will fill in automatically.
                </div>

                {/* Email first so lookup fires before other fields */}
                <div className="form-group">
                  <label className="form-label">Email *</label>
                  <input className="form-control" type="email" required value={linkForm.email} onChange={e => handleLinkEmailChange(e.target.value)} placeholder="parent@example.com" />
                  {parentLookup?.found && (
                    <p style={{ marginTop: 5, fontSize: 12, color: 'var(--teal)', fontWeight: 600 }}>
                      ✓ Found: {parentLookup.first_name} {parentLookup.last_name}{parentLookup.has_portal ? ' · has portal access' : ''} — details auto-filled, leave password blank to link.
                    </p>
                  )}
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label className="form-label">First Name *</label>
                    <input className="form-control" required value={linkForm.first_name}
                      onChange={e => setLinkForm(f => ({ ...f, first_name: e.target.value }))}
                      style={parentLookup?.found ? { background: '#F0FDF4', borderColor: 'var(--teal)' } : {}} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Last Name *</label>
                    <input className="form-control" required value={linkForm.last_name}
                      onChange={e => setLinkForm(f => ({ ...f, last_name: e.target.value }))}
                      style={parentLookup?.found ? { background: '#F0FDF4', borderColor: 'var(--teal)' } : {}} />
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label className="form-label">Phone</label>
                    <input className="form-control" value={linkForm.phone}
                      onChange={e => setLinkForm(f => ({ ...f, phone: e.target.value }))}
                      style={parentLookup?.found ? { background: '#F0FDF4', borderColor: 'var(--teal)' } : {}} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Relationship</label>
                    <select className="form-control" value={linkForm.relationship} onChange={e => setLinkForm(f => ({ ...f, relationship: e.target.value }))}>
                      <option value="mother">Mother</option><option value="father">Father</option><option value="guardian">Guardian</option>
                    </select>
                  </div>
                </div>
                {!parentLookup?.found && (
                  <div className="form-group">
                    <label className="form-label">Portal Password <span style={{ fontWeight: 400, color: 'var(--muted)' }}>(optional)</span></label>
                    <input className="form-control" type="password" placeholder="Leave blank for no portal access" value={linkForm.password} onChange={e => setLinkForm(f => ({ ...f, password: e.target.value }))} />
                  </div>
                )}
                <div className="flex gap-2">
                  <button type="submit" className="btn btn-primary btn-sm">Link guardian</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowLinkForm(false)}>Cancel</button>
                </div>
              </form>
            )}
            {parents.length === 0 ? (
              <p className="text-muted text-sm">No guardians linked yet</p>
            ) : parents.map(p => (
              <div key={p.id} style={{ padding: '8px 0', borderBottom: '1px solid #F1F5F9' }}>
                <div className="flex justify-between items-center">
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{p.first_name} {p.last_name} <span className="badge badge-blue" style={{ textTransform: 'capitalize', marginLeft: 4 }}>{p.relationship}</span></div>
                    <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                      {p.email}{p.phone ? ` · ${p.phone}` : ''}{' · '}
                      {p.user_id
                        ? <span style={{ color: 'var(--green)', fontWeight: 600 }}>Has portal access</span>
                        : <span style={{ color: 'var(--muted)' }}>No portal access</span>}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    {!p.user_id ? (
                      <button className="btn btn-ghost btn-sm" style={{ fontSize: 11 }} onClick={() => { setGrantingParentId(p.id); setGrantPassword('') }}>
                        Grant access
                      </button>
                    ) : (
                      <button className="btn btn-ghost btn-sm" style={{ fontSize: 11 }} onClick={() => { setResetingParentId(p.id); setResetParentPw('') }}>
                        Reset password
                      </button>
                    )}
                    <button className="btn btn-ghost btn-sm" onClick={() => handleUnlink(p.id)}><Trash2 size={13} strokeWidth={2} /></button>
                  </div>
                </div>
                {grantingParentId === p.id && (
                  <div style={{ marginTop: 8, padding: '10px 12px', background: '#F8FAFC', borderRadius: 8, border: '1px solid var(--border)' }}>
                    <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 6 }}>Set a portal password for {p.first_name} — they'll log in with <strong>{p.email}</strong></div>
                    <div className="flex gap-2" style={{ alignItems: 'center' }}>
                      <input className="form-control" type="password" placeholder="Min 8 characters" value={grantPassword} onChange={e => setGrantPassword(e.target.value)} style={{ flex: 1, fontSize: 13 }} />
                      <button className="btn btn-primary btn-sm" onClick={() => handleGrantParentAccess(p.id)}>Save</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => setGrantingParentId(null)}>Cancel</button>
                    </div>
                  </div>
                )}
                {resetingParentId === p.id && (
                  <div style={{ marginTop: 8, padding: '10px 12px', background: '#FFF7ED', borderRadius: 8, border: '1px solid #FED7AA' }}>
                    <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 6 }}>Set a new portal password for <strong>{p.first_name}</strong> — they log in with <strong>{p.email}</strong></div>
                    <div className="flex gap-2" style={{ alignItems: 'center' }}>
                      <input className="form-control" type="password" placeholder="New password (min 8 chars)" value={resetParentPw} onChange={e => setResetParentPw(e.target.value)} style={{ flex: 1, fontSize: 13 }} autoFocus />
                      <button className="btn btn-primary btn-sm" onClick={() => handleResetParentPassword(p.user_id)}>Save</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => setResetingParentId(null)}>Cancel</button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Transport</span></div>
          <div className="card-body">
            {!transport ? (
              <p className="text-muted text-sm flex items-center gap-2"><Bus size={14} strokeWidth={2} /> Not assigned to a bus route</p>
            ) : (
              <div style={{ fontSize: 13 }}>
                <div><strong>{transport.route_name}</strong></div>
                <div style={{ color: 'var(--muted)', fontSize: 12, marginTop: 4 }}>Stop: {transport.stop_name || '—'} · Vehicle: {transport.plate_number || '—'}</div>
              </div>
            )}
          </div>
        </div>

        <div className="card mb-4">
          <div className="card-header">
            <span className="card-title flex items-center gap-2"><HeartPulse size={14} strokeWidth={2} /> Medical Information</span>
            <button className="btn btn-ghost btn-sm" onClick={editingMedical ? () => setEditingMedical(false) : startEditMedical}>{editingMedical ? 'Cancel' : 'Edit'}</button>
          </div>
          <div className="card-body">
            {editingMedical ? (
              <form onSubmit={handleSaveMedical}>
                <div className="form-row">
                  <div className="form-group"><label className="form-label">Blood Type</label>
                    <select className="form-control" value={medicalForm.blood_type} onChange={e => setMedicalForm({ ...medicalForm, blood_type: e.target.value })}>
                      <option value="">Unknown</option>
                      {['A+','A-','B+','B-','AB+','AB-','O+','O-'].map(bt => <option key={bt} value={bt}>{bt}</option>)}
                    </select>
                  </div>
                  <div className="form-group"><label className="form-label">Allergies</label><input className="form-control" value={medicalForm.allergies} onChange={e => setMedicalForm({ ...medicalForm, allergies: e.target.value })} /></div>
                </div>
                <div className="form-row">
                  <div className="form-group"><label className="form-label">Medical Conditions</label><input className="form-control" value={medicalForm.medical_conditions} onChange={e => setMedicalForm({ ...medicalForm, medical_conditions: e.target.value })} /></div>
                  <div className="form-group"><label className="form-label">Medications</label><input className="form-control" value={medicalForm.medications} onChange={e => setMedicalForm({ ...medicalForm, medications: e.target.value })} /></div>
                </div>
                <div className="form-row">
                  <div className="form-group"><label className="form-label">Emergency Contact Name</label><input className="form-control" value={medicalForm.emergency_contact_name} onChange={e => setMedicalForm({ ...medicalForm, emergency_contact_name: e.target.value })} /></div>
                  <div className="form-group"><label className="form-label">Emergency Contact Phone</label><input className="form-control" value={medicalForm.emergency_contact_phone} onChange={e => setMedicalForm({ ...medicalForm, emergency_contact_phone: e.target.value })} /></div>
                </div>
                <div className="form-group"><label className="form-label">Other Notes</label><textarea className="form-control" rows={2} value={medicalForm.medical_notes} onChange={e => setMedicalForm({ ...medicalForm, medical_notes: e.target.value })} /></div>
                <button type="submit" className="btn btn-primary btn-sm">Save</button>
              </form>
            ) : !student.blood_type && !student.allergies && !student.medical_conditions && !student.medications && !student.emergency_contact_name && !student.medical_notes ? (
              <p className="text-muted text-sm">No medical information recorded</p>
            ) : (
              <div style={{ fontSize: 13, lineHeight: 1.8 }}>
                {student.blood_type && <div><strong>Blood Type:</strong> {student.blood_type}</div>}
                {student.allergies && <div><strong>Allergies:</strong> <span style={{ color: 'var(--red)' }}>{student.allergies}</span></div>}
                {student.medical_conditions && <div><strong>Conditions:</strong> {student.medical_conditions}</div>}
                {student.medications && <div><strong>Medications:</strong> {student.medications}</div>}
                {student.emergency_contact_name && <div><strong>Emergency Contact:</strong> {student.emergency_contact_name} {student.emergency_contact_phone ? `(${student.emergency_contact_phone})` : ''}</div>}
                {student.medical_notes && <div><strong>Notes:</strong> {student.medical_notes}</div>}
              </div>
            )}
          </div>
        </div>
        <div className="card mb-4">
          <div className="card-header">
            <span className="card-title">Student Portal Access</span>
            {student.user_id && !showPortalForm && (
              <button className="btn btn-ghost btn-sm" onClick={() => { setShowPortalForm(true); setPortalForm({ email: student.email || '', password: '' }) }}>
                Reset password
              </button>
            )}
          </div>
          <div className="card-body">
            {student.user_id ? (
              <>
                <div style={{ fontSize: 13, marginBottom: showPortalForm ? 12 : 0 }}>
                  <span className="badge badge-green" style={{ marginRight: 8 }}>Active</span>
                  <span style={{ color: 'var(--muted)' }}>{student.email}</span>
                </div>
                {showPortalForm && (
                  <form onSubmit={handleSetStudentPortal} style={{ marginTop: 8 }}>
                    <div className="form-group"><label className="form-label">Email</label>
                      <input className="form-control" type="email" required value={portalForm.email} onChange={e => setPortalForm({ ...portalForm, email: e.target.value })} />
                    </div>
                    <div className="form-group"><label className="form-label">New Password</label>
                      <input className="form-control" type="password" minLength={8} required placeholder="Min 8 characters" value={portalForm.password} onChange={e => setPortalForm({ ...portalForm, password: e.target.value })} />
                    </div>
                    <div className="flex gap-2">
                      <button type="submit" className="btn btn-primary btn-sm">Save</button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowPortalForm(false)}>Cancel</button>
                    </div>
                  </form>
                )}
              </>
            ) : (
              <>
                <p className="text-muted text-sm" style={{ marginBottom: showPortalForm ? 12 : 8 }}>No portal access set up yet</p>
                {!showPortalForm ? (
                  <button className="btn btn-primary btn-sm" onClick={() => { setShowPortalForm(true); setPortalForm({ email: '', password: '' }) }}>
                    Set up portal access
                  </button>
                ) : (
                  <form onSubmit={handleSetStudentPortal}>
                    <div className="form-group"><label className="form-label">Email</label>
                      <input className="form-control" type="email" required value={portalForm.email} onChange={e => setPortalForm({ ...portalForm, email: e.target.value })} />
                    </div>
                    <div className="form-group"><label className="form-label">Password</label>
                      <input className="form-control" type="password" minLength={8} required placeholder="Min 8 characters" value={portalForm.password} onChange={e => setPortalForm({ ...portalForm, password: e.target.value })} />
                    </div>
                    <div className="flex gap-2">
                      <button type="submit" className="btn btn-primary btn-sm">Create access</button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowPortalForm(false)}>Cancel</button>
                    </div>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      <div className="card mb-4">
        <div className="card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
          <span className="card-title">Subject Performance</span>
          {terms.length > 0 && (
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              <button
                className={`btn btn-sm ${!selectedTermId ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setSelectedTermId(null)}
              >All terms</button>
              {terms.map(t => (
                <button
                  key={t.id}
                  className={`btn btn-sm ${selectedTermId === t.id ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setSelectedTermId(t.id)}
                >{t.name} {t.year}</button>
              ))}
            </div>
          )}
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Subject</th><th>Assessments</th><th>Average</th></tr></thead>
            <tbody>
              {displayGrades.length === 0 ? (
                <tr><td colSpan={3} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No grades recorded yet</td></tr>
              ) : displayGrades.map(g => (
                <tr key={g.subject}>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{g.subject}</td>
                  <td>{g.assessment_count ?? g.assessments?.length ?? '—'}</td>
                  <td>{g.average !== null ? `${g.average}%` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {canSeeFees && (
        <div className="card">
          <div className="card-header"><span className="card-title">Fee Invoices</span></div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Fee Type</th><th>Due</th><th>Paid</th><th>Status</th></tr></thead>
              <tbody>
                {fees.invoices.length === 0 ? (
                  <tr><td colSpan={4} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No invoices yet</td></tr>
                ) : fees.invoices.map(inv => (
                  <tr key={inv.id}>
                    <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{inv.fee_type}</td>
                    <td>K {parseFloat(inv.amount_due).toLocaleString()}</td>
                    <td>K {parseFloat(inv.amount_paid).toLocaleString()}</td>
                    <td><span className={`badge ${inv.status === 'paid' ? 'badge-green' : inv.status === 'partial' ? 'badge-amber' : 'badge-red'}`}>{inv.status}</span></td>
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
