import { useState, useEffect, useRef } from 'react'
import { useParams, Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, User, FileText, AlertTriangle, Star, ClipboardList, UserX, UserCheck, Trash2, Pencil, Upload, X, ShieldCheck, Link as LinkIcon, ToggleLeft, ToggleRight, Lock } from 'lucide-react'
import api, { resolveMediaUrl } from '../../utils/api'
import toast from 'react-hot-toast'
import { useAuth } from '../../context/AuthContext'
import { usePermissions } from '../../context/PermissionsContext'
import PhotoUpload from '../../components/Shared/PhotoUpload'

const TYPE_META = {
  disciplinary: { badge: 'badge-red', icon: AlertTriangle },
  performance: { badge: 'badge-blue', icon: ClipboardList },
  commendation: { badge: 'badge-green', icon: Star },
}
const statusBadge = { pending: 'badge-amber', approved: 'badge-green', rejected: 'badge-red', cancelled: 'badge-gray' }

export default function StaffProfile() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user: currentUser } = useAuth()
  const { canFinance } = usePermissions()
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [actioning, setActioning] = useState(false)
  const [showEdit, setShowEdit] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editForm, setEditForm] = useState({})
  const [uploading, setUploading] = useState(false)
  const [portalRoles, setPortalRoles] = useState([])
  const [accessForm, setAccessForm] = useState({ email: '', portal_role: '' })
  const [grantingAccess, setGrantingAccess] = useState(false)
  const [copyingLink, setCopyingLink] = useState(false)
  const [overrides, setOverrides] = useState(null)
  const [overridesLoading, setOverridesLoading] = useState(true)
  const [savingOverride, setSavingOverride] = useState(false)
  const [overrideReason, setOverrideReason] = useState('')
  const [showOverrideAudit, setShowOverrideAudit] = useState(false)
  const fileRef = useRef()
  const canViewPayroll = canFinance('payroll.view')
  const canManagePayroll = canFinance('payroll.manage')

  useEffect(() => {
    api.get(`/staff/${id}/profile`).then(r => {
      setProfile(r.data)
      setAccessForm({ email: r.data.staff.email || '', portal_role: '' })
    }).catch(() => setProfile(null)).finally(() => setLoading(false))
    api.get('/roles').then(r => setPortalRoles(r.data.filter(role => !['parent','student'].includes(role.base_portal)))).catch(() => {})
  }, [id])

  useEffect(() => {
    if (!canViewPayroll) {
      setOverrides(null)
      setOverridesLoading(false)
      return
    }
    setOverridesLoading(true)
    api.get(`/payroll/staff/${id}/overrides`)
      .then(r => setOverrides(r.data))
      .catch(() => setOverrides({
        overrides: {
          napsa_enabled: true,
          nhima_enabled: true,
          paye_enabled: true,
          napsa_exemption_locked: true,
        },
        audit: [],
      }))
      .finally(() => setOverridesLoading(false))
  }, [id, canViewPayroll])

  const handleToggleOverride = async (field, currentValue) => {
    if (!canManagePayroll) return
    if (!overrideReason.trim()) {
      toast.error('Enter a reason before changing a statutory deduction.')
      return
    }
    setSavingOverride(field)
    try {
      const res = await api.put(`/payroll/staff/${id}/overrides`, {
        [field]: !currentValue,
        reason: overrideReason.trim(),
      })
      setOverrides(prev => ({ ...prev, overrides: res.data.overrides }))
      const fresh = await api.get(`/payroll/staff/${id}/overrides`)
      setOverrides(fresh.data)
      setOverrideReason('')
      toast.success(`${field === 'napsa_enabled' ? 'NAPSA' : 'NHIMA'} ${!currentValue ? 'enabled' : 'disabled'}`)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update')
    } finally {
      setSavingOverride(false)
    }
  }

  const handleDeactivate = async () => {
    if (!window.confirm('Deactivate this staff member? They will no longer appear in active lists or payroll runs. You can reactivate them at any time.')) return
    setActioning(true)
    try {
      await api.patch(`/staff/${id}/deactivate`)
      toast.success('Staff member deactivated')
      setProfile(p => ({ ...p, staff: { ...p.staff, is_active: false } }))
    } catch (err) { toast.error(err.response?.data?.error || 'Failed') }
    finally { setActioning(false) }
  }

  const handleReactivate = async () => {
    setActioning(true)
    try {
      await api.patch(`/staff/${id}/reactivate`)
      toast.success('Staff member reactivated')
      setProfile(p => ({ ...p, staff: { ...p.staff, is_active: true } }))
    } catch (err) { toast.error(err.response?.data?.error || 'Failed') }
    finally { setActioning(false) }
  }

  const handleDelete = async () => {
    if (!window.confirm('PERMANENTLY delete this staff member and all their records? This cannot be undone.')) return
    setActioning(true)
    try {
      await api.delete(`/staff/${id}`)
      toast.success('Staff member deleted')
      navigate('/admin/staff')
    } catch (err) { toast.error(err.response?.data?.error || 'Failed') }
    finally { setActioning(false) }
  }

  const openEdit = () => {
    const s = profile.staff
    setEditForm({
      first_name: s.first_name || '', last_name: s.last_name || '', gender: s.gender || '',
      date_of_birth: s.date_of_birth ? s.date_of_birth.slice(0, 10) : '',
      phone: s.phone || '', address: s.address || '', department: s.department || '',
      position: s.position || '', employment_date: s.employment_date ? s.employment_date.slice(0, 10) : '',
      employment_type: s.employment_type || 'permanent',
      basic_salary: s.basic_salary || '', housing_allowance: s.housing_allowance || '',
      transport_allowance: s.transport_allowance || '', responsibility_allowance: s.responsibility_allowance || '',
      nrc_number: s.nrc_number || '', bank_name: s.bank_name || '', bank_account: s.bank_account || '',
      is_active: s.is_active, photo_url: s.photo_url || '',
    })
    setShowEdit(true)
  }

  const handleSaveEdit = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      const res = await api.put(`/staff/${id}`, editForm)
      setProfile(p => ({ ...p, staff: { ...p.staff, ...res.data } }))
      toast.success('Staff details updated')
      setShowEdit(false)
    } catch (err) { toast.error(err.response?.data?.error || 'Save failed') }
    finally { setSaving(false) }
  }

  const handleDocUpload = async (e) => {
    e.preventDefault()
    const form = e.target
    const file = form.file.files[0]
    if (!file) return toast.error('Choose a file')
    const fd = new FormData()
    fd.append('file', file)
    fd.append('title', form.title.value || file.name)
    fd.append('doc_type', form.doc_type.value)
    setUploading(true)
    try {
      const res = await api.post(`/hr/staff/${id}/documents`, fd, { headers: { 'Content-Type': 'multipart/form-data' } })
      setProfile(p => ({ ...p, documents: [res.data, ...p.documents] }))
      toast.success('Document uploaded')
      form.reset()
    } catch (err) { toast.error(err.response?.data?.error || 'Upload failed') }
    finally { setUploading(false) }
  }

  const handleDocDelete = async (docId) => {
    try {
      await api.delete(`/hr/documents/${docId}`)
      setProfile(p => ({ ...p, documents: p.documents.filter(d => d.id !== docId) }))
      toast.success('Document removed')
    } catch { toast.error('Failed to remove document') }
  }

  const handleCopyLoginLink = async () => {
    setCopyingLink(true)
    try {
      const res = await api.post(`/staff/${id}/login-link`)
      await navigator.clipboard.writeText(res.data.link)
      toast.success('Login link copied — send it to the staff member (valid 72 hrs)')
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to generate link') }
    finally { setCopyingLink(false) }
  }

  const handleGrantAccess = async (e) => {
    e.preventDefault()
    setGrantingAccess(true)
    try {
      await api.post(`/staff/${id}/grant-access`, accessForm)
      toast.success('Portal access granted — invite email sent')
      setProfile(p => ({ ...p, staff: { ...p.staff, email: accessForm.email } }))
    } catch (err) { toast.error(err.response?.data?.error || 'Failed') }
    finally { setGrantingAccess(false) }
  }

  if (loading) return <div className="loading">Loading...</div>
  if (!profile) return <div className="empty"><div className="empty-title">Staff member not found</div></div>

  const { staff, leave, documents, records, attendance_history, payroll_history } = profile
  const monthName = (m) => ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m]

  return (
    <div>
      <Link to="/admin/staff" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--muted)', textDecoration: 'none', marginBottom: 14 }}>
        <ArrowLeft size={14} strokeWidth={2} /> Back to Staff
      </Link>

      <div className="page-header flex justify-between items-center" style={{ flexWrap:'wrap', gap:12 }}>
        <div className="flex items-center gap-3">
          <div style={{ width: 56, height: 56, borderRadius: '50%', overflow: 'hidden', background: '#F1F5F9', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)' }}>
            {staff.photo_url ? <img src={resolveMediaUrl(staff.photo_url)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <User size={26} strokeWidth={1.5} />}
          </div>
          <div>
            <h1 className="page-title">{staff.first_name} {staff.last_name}</h1>
            <p className="page-subtitle">
              <span style={{ fontFamily: 'monospace', color: '#1C4ED8' }}>{staff.staff_number}</span>
              {' · '}{staff.position || 'No position'} {staff.department ? `(${staff.department})` : ''}
              {' · '}<span className={`badge ${staff.is_active ? 'badge-green' : 'badge-gray'}`}>{staff.is_active ? 'Active' : 'Inactive'}</span>
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <button className="btn btn-secondary btn-sm" onClick={openEdit}>
            <Pencil size={13} strokeWidth={2} /> Edit
          </button>
          {staff.is_active ? (
            <button className="btn btn-ghost btn-sm" onClick={handleDeactivate} disabled={actioning} style={{ color:'var(--amber)' }}>
              <UserX size={14} strokeWidth={2} /> Deactivate
            </button>
          ) : (
            <button className="btn btn-ghost btn-sm" onClick={handleReactivate} disabled={actioning} style={{ color:'var(--green)' }}>
              <UserCheck size={14} strokeWidth={2} /> Reactivate
            </button>
          )}
          {['admin', 'super_admin'].includes(currentUser?.role) && (
            <button className="btn btn-ghost btn-sm" onClick={handleDelete} disabled={actioning} style={{ color:'var(--red)' }}>
              <Trash2 size={14} strokeWidth={2} /> Delete
            </button>
          )}
        </div>
      </div>

      {/* ── Edit panel ─────────────────────────────────────────────────────── */}
      {showEdit && (
        <div className="card mb-4" style={{ border: '2px solid var(--blue)' }}>
          <div className="card-header">
            <span className="card-title">Edit Staff Details</span>
            <button className="btn btn-ghost btn-sm btn-icon" onClick={() => setShowEdit(false)}><X size={16} strokeWidth={2} /></button>
          </div>
          <div className="card-body">
            <form onSubmit={handleSaveEdit}>
              <PhotoUpload value={editForm.photo_url} onChange={url => setEditForm(f => ({ ...f, photo_url: url }))} />
              <div className="form-row">
                <div className="form-group"><label className="form-label">First Name *</label><input className="form-control" required value={editForm.first_name} onChange={e => setEditForm(f => ({ ...f, first_name: e.target.value }))} /></div>
                <div className="form-group"><label className="form-label">Last Name *</label><input className="form-control" required value={editForm.last_name} onChange={e => setEditForm(f => ({ ...f, last_name: e.target.value }))} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Gender</label>
                  <select className="form-control" value={editForm.gender} onChange={e => setEditForm(f => ({ ...f, gender: e.target.value }))}>
                    <option value="">—</option><option value="male">Male</option><option value="female">Female</option>
                  </select>
                </div>
                <div className="form-group"><label className="form-label">Date of Birth</label><input className="form-control" type="date" value={editForm.date_of_birth} onChange={e => setEditForm(f => ({ ...f, date_of_birth: e.target.value }))} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Position</label><input className="form-control" value={editForm.position} onChange={e => setEditForm(f => ({ ...f, position: e.target.value }))} /></div>
                <div className="form-group"><label className="form-label">Department</label><input className="form-control" value={editForm.department} onChange={e => setEditForm(f => ({ ...f, department: e.target.value }))} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Phone</label><input className="form-control" value={editForm.phone} onChange={e => setEditForm(f => ({ ...f, phone: e.target.value }))} /></div>
                <div className="form-group"><label className="form-label">NRC Number</label><input className="form-control" value={editForm.nrc_number} onChange={e => setEditForm(f => ({ ...f, nrc_number: e.target.value }))} placeholder="123456/78/1" /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Employment Date</label><input className="form-control" type="date" value={editForm.employment_date} onChange={e => setEditForm(f => ({ ...f, employment_date: e.target.value }))} /></div>
                <div className="form-group"><label className="form-label">Employment Type</label>
                  <select className="form-control" value={editForm.employment_type} onChange={e => setEditForm(f => ({ ...f, employment_type: e.target.value }))}>
                    <option value="permanent">Permanent</option><option value="contract">Contract</option><option value="part_time">Part-time</option>
                  </select>
                </div>
              </div>
              <div className="form-row">
                <div className="form-group" style={{ gridColumn:'1/-1' }}><label className="form-label">Home Address</label><input className="form-control" value={editForm.address} onChange={e => setEditForm(f => ({ ...f, address: e.target.value }))} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Basic Salary (ZMW)</label><input className="form-control" type="number" min="0" value={editForm.basic_salary} onChange={e => setEditForm(f => ({ ...f, basic_salary: e.target.value }))} /></div>
                <div className="form-group"><label className="form-label">Housing Allowance</label><input className="form-control" type="number" min="0" value={editForm.housing_allowance} onChange={e => setEditForm(f => ({ ...f, housing_allowance: e.target.value }))} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Transport Allowance</label><input className="form-control" type="number" min="0" value={editForm.transport_allowance} onChange={e => setEditForm(f => ({ ...f, transport_allowance: e.target.value }))} /></div>
                <div className="form-group"><label className="form-label">Responsibility Allowance</label><input className="form-control" type="number" min="0" value={editForm.responsibility_allowance} onChange={e => setEditForm(f => ({ ...f, responsibility_allowance: e.target.value }))} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Bank Name</label><input className="form-control" value={editForm.bank_name} onChange={e => setEditForm(f => ({ ...f, bank_name: e.target.value }))} placeholder="Zanaco, Stanbic…" /></div>
                <div className="form-group"><label className="form-label">Bank Account Number</label><input className="form-control" value={editForm.bank_account} onChange={e => setEditForm(f => ({ ...f, bank_account: e.target.value }))} /></div>
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowEdit(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="stat-grid">
        <div className="stat-card"><div className="stat-label">Basic Salary</div><div className="stat-value">K {parseFloat(staff.basic_salary || 0).toLocaleString()}</div></div>
        <div className="stat-card">
          <div className="stat-label">Allowances</div>
          <div className="stat-value">K {(parseFloat(staff.housing_allowance||0)+parseFloat(staff.transport_allowance||0)+parseFloat(staff.responsibility_allowance||0)).toLocaleString()}</div>
          <div className="stat-sub" style={{ lineHeight: 1.6 }}>
            {parseFloat(staff.housing_allowance||0) > 0 && <div>Housing: K {parseFloat(staff.housing_allowance).toLocaleString()}</div>}
            {parseFloat(staff.transport_allowance||0) > 0 && <div>Transport: K {parseFloat(staff.transport_allowance).toLocaleString()}</div>}
            {parseFloat(staff.responsibility_allowance||0) > 0 && <div>Responsibility: K {parseFloat(staff.responsibility_allowance).toLocaleString()}</div>}
          </div>
        </div>
        <div className="stat-card"><div className="stat-label">Employment</div><div className="stat-value" style={{ fontSize: 16, textTransform: 'capitalize' }}>{staff.employment_type}</div></div>
        <div className="stat-card"><div className="stat-label">Documents</div><div className="stat-value">{documents.length}</div></div>
        <div className="stat-card"><div className="stat-label">Conduct Records</div><div className="stat-value">{records.length}</div></div>
      </div>

      {/* ── Portal Access card ───────────────────────────────────────────── */}
      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title"><ShieldCheck size={14} strokeWidth={2} style={{ display:'inline', marginRight:6 }} />Portal Access</span>
          {staff.email && <span className="badge badge-green">Active</span>}
        </div>
        <div className="card-body">
          {staff.email ? (
            <div>
              <div className="flex items-center gap-3" style={{ marginBottom:14, flexWrap:'wrap' }}>
                <p style={{ fontSize:13, margin:0 }}>
                  Portal account: <strong>{staff.email}</strong>
                </p>
                <button className="btn btn-secondary btn-sm" onClick={handleCopyLoginLink} disabled={copyingLink}>
                  <LinkIcon size={13} strokeWidth={2} /> {copyingLink ? 'Generating…' : 'Copy login link'}
                </button>
              </div>
              <form onSubmit={handleGrantAccess} className="flex gap-2" style={{ flexWrap:'wrap' }}>
                <input className="form-control" style={{ maxWidth:260 }} type="email" required placeholder="Update email address" value={accessForm.email} onChange={e => setAccessForm(f => ({ ...f, email: e.target.value }))} />
                <select className="form-control" style={{ maxWidth:200 }} value={accessForm.portal_role} onChange={e => setAccessForm(f => ({ ...f, portal_role: e.target.value }))}>
                  <option value="">— keep current role —</option>
                  {portalRoles.map(r => <option key={r.slug} value={r.slug}>{r.label}</option>)}
                </select>
                <button type="submit" className="btn btn-ghost btn-sm" disabled={grantingAccess}>{grantingAccess ? 'Saving…' : 'Update & resend invite'}</button>
              </form>
            </div>
          ) : (
            <div>
              <p style={{ fontSize:13, color:'var(--muted)', marginBottom:14 }}>
                This staff member has no portal account. Add an email and role to grant login access — an invite will be sent automatically.
              </p>
              <form onSubmit={handleGrantAccess} className="flex gap-2" style={{ flexWrap:'wrap' }}>
                <input className="form-control" style={{ maxWidth:260 }} type="email" required placeholder="Email address" value={accessForm.email} onChange={e => setAccessForm(f => ({ ...f, email: e.target.value }))} />
                <select className="form-control" style={{ maxWidth:200 }} value={accessForm.portal_role} onChange={e => setAccessForm(f => ({ ...f, portal_role: e.target.value }))}>
                  <option value="">— select role —</option>
                  {portalRoles.map(r => <option key={r.slug} value={r.slug}>{r.label}</option>)}
                </select>
                <button type="submit" className="btn btn-primary btn-sm" disabled={grantingAccess}>{grantingAccess ? 'Granting…' : 'Grant access'}</button>
              </form>
            </div>
          )}
        </div>
      </div>

      <div className="grid-2">
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Leave Balance</span></div>
          <div className="card-body">
            {leave.balance.length === 0 ? (
              <p className="text-muted text-sm">No leave types configured</p>
            ) : leave.balance.map(b => (
              <div key={b.id} className="flex justify-between items-center" style={{ padding: '6px 0' }}>
                <span style={{ fontSize: 13 }}>{b.name}</span>
                <span style={{ fontWeight: 700, color: b.days_remaining <= 0 ? 'var(--red)' : 'var(--green)' }}>{b.days_remaining} / {b.days_per_year} days</span>
              </div>
            ))}
            {leave.requests.length > 0 && (
              <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', marginBottom: 8 }}>Recent Requests</div>
                {leave.requests.slice(0, 5).map(r => (
                  <div key={r.id} className="flex justify-between items-center" style={{ padding: '4px 0', fontSize: 12 }}>
                    <span>{r.leave_type_name} · {new Date(r.start_date).toLocaleDateString()}–{new Date(r.end_date).toLocaleDateString()}</span>
                    <span className={`badge ${statusBadge[r.status]}`} style={{ textTransform: 'capitalize' }}>{r.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Documents</span></div>
          <div className="card-body" style={{ paddingBottom: 0 }}>
            <form onSubmit={handleDocUpload} style={{ marginBottom: 16 }}>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Title</label><input name="title" className="form-control" placeholder="e.g. Employment Contract 2026" /></div>
                <div className="form-group"><label className="form-label">Type</label>
                  <select name="doc_type" className="form-control">
                    <option value="contract">Contract</option><option value="certificate">Certificate</option><option value="id">ID Document</option><option value="other">Other</option>
                  </select>
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">File (PDF, Word or image, max 4MB)</label>
                <input name="file" className="form-control" type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" />
              </div>
              <button type="submit" className="btn btn-secondary btn-sm" disabled={uploading}>
                <Upload size={13} strokeWidth={2} /> {uploading ? 'Uploading…' : 'Upload document'}
              </button>
            </form>
          </div>
          {documents.length === 0 ? (
            <div className="card-body" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
              <p className="text-muted text-sm">No documents uploaded yet</p>
            </div>
          ) : documents.map(d => (
            <div key={d.id} className="flex items-center gap-2" style={{ padding: '10px 20px', borderTop: '1px solid var(--border)', fontSize: 13 }}>
              <FileText size={14} strokeWidth={2} style={{ flexShrink: 0, color: 'var(--muted)' }} />
              <a href={d.file_url} target="_blank" rel="noreferrer" style={{ flex: 1, color: 'var(--ink)', textDecoration: 'none', fontWeight: 500 }}>{d.title}</a>
              <span className="badge badge-gray" style={{ textTransform: 'capitalize' }}>{d.doc_type}</span>
              <button className="btn btn-ghost btn-sm btn-icon" style={{ color: 'var(--red)' }} onClick={() => handleDocDelete(d.id)} title="Remove"><Trash2 size={13} strokeWidth={2} /></button>
            </div>
          ))}
        </div>
      </div>

      <div className="card mb-4">
        <div className="card-header"><span className="card-title">Conduct & Performance</span></div>
        <div className="card-body">
          {records.length === 0 ? (
            <p className="text-muted text-sm">No records yet</p>
          ) : records.map(r => {
            const meta = TYPE_META[r.record_type]
            return (
              <div key={r.id} style={{ padding: '10px 0', borderBottom: '1px solid #F1F5F9' }}>
                <div className="flex items-center gap-2">
                  <meta.icon size={14} strokeWidth={2} />
                  <span style={{ fontWeight: 600, fontSize: 13 }}>{r.title}</span>
                  <span className={`badge ${meta.badge}`} style={{ textTransform: 'capitalize' }}>{r.record_type}</span>
                  <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--muted)' }}>{new Date(r.record_date).toLocaleDateString()}</span>
                </div>
                {r.description && <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>{r.description}</p>}
              </div>
            )
          })}
        </div>
      </div>

      <div className="grid-2">
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Check-in History</span></div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Date</th><th>Check-in</th><th>Check-out</th><th>Status</th></tr></thead>
              <tbody>
                {attendance_history.length === 0 ? (
                  <tr><td colSpan={4} style={{ textAlign: 'center', padding: 24, color: 'var(--muted)' }}>No check-ins yet</td></tr>
                ) : attendance_history.map(a => (
                  <tr key={a.id}>
                    <td style={{ fontSize: 12 }}>{new Date(a.date).toLocaleDateString()}</td>
                    <td style={{ fontSize: 12 }}>{a.check_in_at ? new Date(a.check_in_at).toLocaleTimeString() : '—'}</td>
                    <td style={{ fontSize: 12 }}>{a.check_out_at ? new Date(a.check_out_at).toLocaleTimeString() : '—'}</td>
                    <td><span className={`badge ${a.status === 'late' ? 'badge-amber' : 'badge-green'}`} style={{ textTransform: 'capitalize' }}>{a.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Payroll History</span></div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Period</th><th>Gross</th><th>Net</th></tr></thead>
              <tbody>
                {payroll_history.length === 0 ? (
                  <tr><td colSpan={3} style={{ textAlign: 'center', padding: 24, color: 'var(--muted)' }}>No payroll history yet</td></tr>
                ) : payroll_history.map(p => (
                  <tr key={p.id}>
                    <td style={{ fontSize: 12 }}>{monthName(p.month)} {p.year}</td>
                    <td>K {parseFloat(p.gross_salary).toLocaleString()}</td>
                    <td style={{ fontWeight: 700, color: 'var(--green)' }}>K {parseFloat(p.net_salary).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      {canViewPayroll && (
        <div className="card mb-4 statutory-deductions-card">
          <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="card-title">Statutory Deductions</span>
            <button
              className="btn btn-ghost btn-sm"
              style={{ fontSize: 11 }}
              onClick={() => setShowOverrideAudit(v => !v)}
            >
              {showOverrideAudit ? 'Hide' : 'Show'} change history
            </button>
          </div>
          <div className="card-body">
            {overridesLoading ? (
              <p style={{ fontSize: 13, color: 'var(--muted)' }}>Loading…</p>
            ) : (
              <>
                <p style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 8 }}>
                  Employee contribution settings. PAYE remains compulsory and is never configurable here.
                </p>
                {overrides?.overrides?.napsa_exemption_locked && (
                  <p style={{ fontSize: 12, color: 'var(--amber, #9A6700)', marginBottom: 12 }}>
                    NAPSA remains ON until HR/Finance verifies and documents that this employee is not legally liable to contribute. Do not switch it off for an eligible employee.
                  </p>
                )}
                {[
                  { key: 'napsa_enabled', label: 'NAPSA', desc: 'National Pension Scheme Authority contribution' },
                  { key: 'nhima_enabled', label: 'NHIMA', desc: 'National Health Insurance Management Authority contribution' },
                ].map(({ key, label, desc }) => {
                  const enabled = overrides?.overrides?.[key] ?? true
                  const isSaving = savingOverride === key
                  const isLocked = key === 'napsa_enabled' && overrides?.overrides?.napsa_exemption_locked
                  return (
                    <div key={key} className="flex items-center justify-between statutory-control-row" style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{label}</div>
                        <div style={{ fontSize: 11, color: 'var(--muted)' }}>{desc}</div>
                      </div>
                      {canManagePayroll ? (
                        <button
                          className="btn btn-ghost btn-sm btn-icon statutory-control-button"
                          style={{ color: enabled ? 'var(--green)' : 'var(--muted)', padding: 0 }}
                          onClick={() => handleToggleOverride(key, enabled)}
                          disabled={!!savingOverride || !!isLocked || !overrideReason.trim()}
                          title={isLocked ? 'Locked pending documented NAPSA compliance approval' : enabled ? `Disable ${label}` : `Enable ${label}`}
                        >
                          {isSaving ? (
                            <span style={{ fontSize: 11, color: 'var(--muted)' }}>Saving…</span>
                          ) : enabled ? (
                            <ToggleRight size={28} strokeWidth={1.5} />
                          ) : (
                            <ToggleLeft size={28} strokeWidth={1.5} />
                          )}
                        </button>
                      ) : (
                        <span className={`badge ${enabled ? 'badge-green' : 'badge-gray'}`}>
                          {isLocked ? 'Locked ON' : enabled ? 'Enabled' : 'Disabled'}
                        </span>
                      )}
                    </div>
                  )
                })}
                <div className="flex items-center justify-between statutory-control-row" style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>
                      PAYE <Lock size={11} strokeWidth={2} style={{ color: 'var(--muted)' }} />
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--muted)' }}>Pay As You Earn — always applies</div>
                  </div>
                  <span className="badge badge-green">Always on</span>
                </div>
                {canManagePayroll && (
                  <div style={{ marginTop: 14 }}>
                    <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', display: 'block', marginBottom: 4 }}>
                      Reason for change (required and recorded in audit history)
                    </label>
                    <input
                      className="form-control"
                      style={{ maxWidth: 400 }}
                      placeholder="Enter the NAPSA non-liability evidence/reference or reason for this change"
                      value={overrideReason}
                      onChange={e => setOverrideReason(e.target.value)}
                    />
                  </div>
                )}
                {showOverrideAudit && (
                  <div style={{ marginTop: 16 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', marginBottom: 8 }}>Change History</div>
                    {(overrides?.audit || []).length === 0 ? (
                      <p style={{ fontSize: 12, color: 'var(--muted)' }}>No changes recorded yet</p>
                    ) : (
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr><th>Deduction</th><th>Change</th><th>Reason</th><th>Changed by</th><th>Date</th></tr>
                          </thead>
                          <tbody>
                            {(overrides?.audit || []).map((entry) => (
                              <tr key={`${entry.deduction_type}-${entry.changed_at}`}>
                                <td style={{ fontWeight: 600, textTransform: 'uppercase', fontSize: 12 }}>{entry.deduction_type}</td>
                                <td style={{ fontSize: 12 }}>
                                  <span className={`badge ${entry.previous_value ? 'badge-green' : 'badge-gray'}`}>{entry.previous_value ? 'On' : 'Off'}</span>
                                  {' → '}
                                  <span className={`badge ${entry.new_value ? 'badge-green' : 'badge-gray'}`}>{entry.new_value ? 'On' : 'Off'}</span>
                                </td>
                                <td style={{ fontSize: 12, color: 'var(--muted)' }}>{entry.reason || '—'}</td>
                                <td style={{ fontSize: 12 }}>{entry.changed_by_name || '—'}</td>
                                <td style={{ fontSize: 11, color: 'var(--muted)' }}>{new Date(entry.changed_at).toLocaleString()}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
