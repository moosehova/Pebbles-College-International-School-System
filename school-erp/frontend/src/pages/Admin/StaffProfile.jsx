import { useState, useEffect, useRef } from 'react'
import { useParams, Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, User, FileText, AlertTriangle, Star, ClipboardList, UserX, UserCheck, Trash2, Pencil, Upload, X, ShieldCheck, Link as LinkIcon, ToggleLeft, ToggleRight, Lock } from 'lucide-react'
import api, { resolveMediaUrl } from '../../utils/api'
import toast from 'react-hot-toast'
import { useAuth } from '../../context/AuthContext'
import { usePermissions } from '../../context/PermissionsContext'
import PhotoUpload from '../../components/Shared/PhotoUpload'
import LivePayPreviewCard from '../../components/payroll/LivePayPreviewCard'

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
  const [showEmploymentForm, setShowEmploymentForm] = useState(false)
  const [savingEmployment, setSavingEmployment] = useState(false)
  const [employmentForm, setEmploymentForm] = useState({ employment_status: 'ACTIVE', notice_date: '', last_working_date: '', separation_date: '', separation_reason: 'RESIGNATION', rehire_eligible: true, contract_end_date: '' })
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
  const [contractData, setContractData] = useState(null)
  const [contractForm, setContractForm] = useState(null)
  const [contractLoading, setContractLoading] = useState(false)
  const [savingContract, setSavingContract] = useState(false)
  const [contractReason, setContractReason] = useState('')
  const [statutoryConfig, setStatutoryConfig] = useState(null)
  const [statutoryConfigLoading, setStatutoryConfigLoading] = useState(false)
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
          napsa_exemption_locked: false,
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

  useEffect(() => {
    if (!id || !['admin', 'super_admin'].includes(currentUser?.role)) return
    setContractLoading(true)
    api.get(`/staff/${id}/contract`)
      .then(res => {
        setContractData(res.data)
        const current = res.data.contract || {}
        setContractForm({
          contract_type: current.contract_type || 'PERMANENT',
          salary_structure_code: current.salary_structure_code || 'STANDARD_EMPLOYEE',
          contract_reference: current.contract_reference || '',
          effective_from: current.effective_from
            ? String(current.effective_from).slice(0, 10)
            : res.data.employment_date
              ? String(res.data.employment_date).slice(0, 10)
              : '',
          effective_to: current.effective_to ? String(current.effective_to).slice(0, 10) : '',
          fee_basis: current.fee_basis || 'FLAT',
          contract_fee_amount: String(current.contract_fee_amount || 0),
          hourly_rate: String(current.hourly_rate || 0),
          unit_label: current.unit_label || 'session',
          unit_rate: String(current.unit_rate || 0),
          paye_enabled: current.paye_enabled !== false,
          napsa_enabled: current.napsa_enabled !== false,
          nhima_enabled: current.nhima_enabled !== false,
          wht_rate: String(current.wht_rate || 0),
          wht_category: current.wht_category || 'NONE',
          tax_residency: current.tax_residency || 'RESIDENT',
          wht_scope_confirmed: current.wht_scope_confirmed === true,
          wht_exemption_reference: current.wht_exemption_reference || '',
          wht_exemption_valid_until: current.wht_exemption_valid_until ? String(current.wht_exemption_valid_until).slice(0, 10) : '',
          independent_contractor_verified: current.independent_contractor_verified === true,
          classification_reason: current.classification_reason || '',
        })
      })
      .catch(err => toast.error(err.response?.data?.error || 'Unable to load contract classification.'))
      .finally(() => setContractLoading(false))
  }, [id, currentUser?.role])

  const statutoryTaxYear = new Date().getFullYear()
  useEffect(() => {
    if (!canViewPayroll || !['admin', 'super_admin'].includes(currentUser?.role)) {
      setStatutoryConfig(null)
      setStatutoryConfigLoading(false)
      return
    }
    let active = true
    setStatutoryConfigLoading(true)
    api.get('/payroll/statutory-config', { params: { year: statutoryTaxYear } })
      .then(res => { if (active) setStatutoryConfig(res.data) })
      .catch(() => { if (active) setStatutoryConfig(null) })
      .finally(() => { if (active) setStatutoryConfigLoading(false) })
    return () => { active = false }
  }, [canViewPayroll, currentUser?.role, statutoryTaxYear])

  const updateContractField = (field, value) => {
    setContractForm(current => {
      const next = { ...current, [field]: value }
      if (field === 'contract_type') {
        next.salary_structure_code = value === 'CONTRACTOR'
          ? 'CONTRACTOR_FLAT_FEE'
          : value === 'STIPEND'
            ? 'STIPEND'
            : 'STANDARD_EMPLOYEE'
        if (value === 'CONTRACTOR' || value === 'STIPEND') {
          next.paye_enabled = false
          next.napsa_enabled = false
          next.nhima_enabled = false
        } else {
          next.paye_enabled = true
        }
        if (value === 'CONTRACTOR') {
          next.wht_category = 'NONE'
          next.wht_rate = '0'
          next.wht_scope_confirmed = false
          next.independent_contractor_verified = false
        } else if (value === 'STIPEND') {
          next.wht_category = 'NONE'
          next.wht_rate = '0'
          next.wht_scope_confirmed = false
        }
      }
      return next
    })
  }

  const handleSaveContract = async event => {
    event.preventDefault()
    if (!contractForm || savingContract) return
    if (contractReason.trim().length < 10) {
      toast.error('Enter a reason for the contract classification change (at least 10 characters).')
      return
    }
    setSavingContract(true)
    try {
      const payload = {
        ...contractForm,
        fee_basis: contractForm.fee_basis,
        contract_fee_amount: Number(contractForm.contract_fee_amount || 0),
        hourly_rate: Number(contractForm.hourly_rate || 0),
        unit_label: contractForm.unit_label || 'session',
        unit_rate: Number(contractForm.unit_rate || 0),
        wht_rate: Number(contractForm.wht_rate || 0),
        classification_reason: contractReason.trim(),
      }
      const res = await api.put(`/staff/${id}/contract`, payload)
      setContractData(current => ({ ...current, contract: res.data.contract }))
      setContractReason('')
      toast.success('Staff contract and salary structure saved.')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Unable to save staff contract.')
    } finally {
      setSavingContract(false)
    }
  }

  const openEmploymentManager = () => {
    const s = profile.staff
    setEmploymentForm({
      employment_status: s.employment_status || (s.is_active ? 'ACTIVE' : 'SEPARATED'),
      notice_date: s.notice_date ? String(s.notice_date).slice(0, 10) : new Date().toISOString().slice(0, 10),
      last_working_date: s.last_working_date ? String(s.last_working_date).slice(0, 10) : (s.employment_status === 'SEPARATED' && s.contract_end_date ? String(s.contract_end_date).slice(0,10) : ''),
      separation_date: s.separation_date ? String(s.separation_date).slice(0, 10) : (s.contract_end_date ? String(s.contract_end_date).slice(0,10) : new Date().toISOString().slice(0, 10)),
      separation_reason: s.separation_reason || 'RESIGNATION',
      rehire_eligible: s.rehire_eligible !== false,
      contract_end_date: s.contract_end_date ? String(s.contract_end_date).slice(0, 10) : '',
    })
    setShowEmploymentForm(true)
  }

  const handleSaveEmployment = async event => {
    event.preventDefault()
    if (savingEmployment) return
    if (['NOTICE','SEPARATED'].includes(employmentForm.employment_status) && !employmentForm.last_working_date) {
      toast.error('Enter the last working date.')
      return
    }
    if (employmentForm.employment_status === 'SEPARATED' && !employmentForm.separation_reason) {
      toast.error('Choose a separation reason.')
      return
    }
    setSavingEmployment(true)
    try {
      const payload = {
        ...employmentForm,
        separation_date: employmentForm.employment_status === 'SEPARATED'
          ? (employmentForm.separation_date || new Date().toISOString().slice(0, 10))
          : '',
      }
      const res = await api.patch(`/staff/${id}/employment`, payload)
      setProfile(current => ({ ...current, staff: { ...current.staff, ...res.data } }))
      setShowEmploymentForm(false)
      toast.success(employmentForm.employment_status === 'NOTICE'
        ? 'Notice period recorded. Payroll will include the employee through the last working date.'
        : employmentForm.employment_status === 'SEPARATED'
          ? 'Employment ended. The final payroll period remains eligible and the staff login has been disabled.'
          : 'Employment status updated.')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Unable to update employment status.')
    } finally {
      setSavingEmployment(false)
    }
  }

  const handleReactivate = async () => {
    setActioning(true)
    try {
      await api.patch(`/staff/${id}/reactivate`)
      const res = await api.get(`/staff/${id}/profile`)
      setProfile(res.data)
      toast.success('Staff member reactivated')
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
      employment_type: s.employment_type || 'permanent', contract_end_date: s.contract_end_date ? String(s.contract_end_date).slice(0,10) : '',
      basic_salary: s.basic_salary || '', housing_allowance: s.housing_allowance || '',
      transport_allowance: s.transport_allowance || '', responsibility_allowance: s.responsibility_allowance || '',
      lunch_allowance: s.lunch_allowance || '', children_bus_care_allowance: s.children_bus_care_allowance || '',
      gratuity_opening_balance: s.gratuity_opening_balance || '',
      nrc_number: s.nrc_number || '', ssn_number: s.ssn_number || '', nhima_number: s.nhima_number || '', tpin: s.tpin || '',
      payment_method: s.payment_method || 'BANK',
      bank_name: s.bank_name || '', bank_account: s.bank_account || '', bank_branch: s.bank_branch || '',
      bank_branch_code: s.bank_branch_code || '', bank_sort_code: s.bank_sort_code || '',
      mobile_money_provider: s.mobile_money_provider || 'AIRTEL_MONEY',
      mobile_money_provider_other: s.mobile_money_provider_other || '',
      mobile_money_number: s.mobile_money_number || '',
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
  const livePayProfile = showEdit ? editForm : staff
  const liveContractType = contractForm?.contract_type || 'PERMANENT'
  const liveFeeBasis = contractForm?.fee_basis || 'FLAT'
  const liveContractFee = ['CONTRACTOR', 'STIPEND'].includes(liveContractType)
    ? Number(contractForm?.contract_fee_amount || 0)
    : 0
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
              {' · '}<span className={`badge ${({ PENDING: 'badge-amber', ACTIVE: 'badge-green', NOTICE: 'badge-blue', SEPARATED: 'badge-gray' })[staff.employment_status] || (staff.is_active ? 'badge-green' : 'badge-gray')}`}>{staff.employment_status || (staff.is_active ? 'ACTIVE' : 'SEPARATED')}</span>
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <button className="btn btn-secondary btn-sm" onClick={openEdit}>
            <Pencil size={13} strokeWidth={2} /> Edit
          </button>
          <button className="btn btn-secondary btn-sm" onClick={openEmploymentManager} disabled={actioning}>
            <UserX size={14} strokeWidth={2} /> Manage Employment
          </button>
          {!staff.is_active && !staff.last_working_date && (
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

      <section className="card mb-4 employment-lifecycle-card">
        <div className="card-header">
          <div>
            <div className="card-title">Employment lifecycle</div>
            <p className="page-subtitle">Start date, contract dates and separation details used by payroll eligibility.</p>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={openEmploymentManager}>Manage status</button>
        </div>
        <div className="card-body">
          <div className="grid-3">
            <div><div className="form-label">Employment start</div><strong>{staff.employment_date ? String(staff.employment_date).slice(0,10) : 'Not recorded'}</strong></div>
            <div><div className="form-label">Contract end</div><strong>{staff.contract_end_date ? String(staff.contract_end_date).slice(0,10) : 'No end date'}</strong></div>
            <div><div className="form-label">Last working day</div><strong>{staff.last_working_date ? String(staff.last_working_date).slice(0,10) : 'Not recorded'}</strong></div>
            <div><div className="form-label">Notice date</div><strong>{staff.notice_date ? String(staff.notice_date).slice(0,10) : 'Not recorded'}</strong></div>
            <div><div className="form-label">Separation date</div><strong>{staff.separation_date ? String(staff.separation_date).slice(0,10) : 'Not recorded'}</strong></div>
            <div><div className="form-label">Rehire eligibility</div><strong>{staff.rehire_eligible === false ? 'Not eligible' : 'Eligible'}</strong></div>
          </div>
          {staff.separation_reason && <p className="mt-3"><span className="form-label">Separation reason: </span>{String(staff.separation_reason).replaceAll('_',' ').toLowerCase()}</p>}
          {staff.employment_status === 'NOTICE' && <div className="alert alert-info mt-3">Employee remains active through the recorded last working date. Payroll stops after that date.</div>}
          {staff.employment_status === 'PENDING' && <div className="alert alert-warn mt-3">Future starter. Payroll and portal access begin on the employment start date.</div>}
          {staff.employment_status === 'SEPARATED' && <div className="alert alert-warn mt-3">Separated employee. Historical payroll is retained. Create a new staff record if this person is rehired.</div>}
        </div>
      </section>

      {showEmploymentForm && (
        <div className="card mb-4 employment-lifecycle-form">
          <div className="card-header"><strong>Update employment status</strong><button className="btn btn-ghost btn-sm btn-icon" type="button" onClick={() => setShowEmploymentForm(false)}><X size={16}/></button></div>
          <div className="card-body">
            <form onSubmit={handleSaveEmployment}>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Employment status</label>
                  <select className="form-control" value={employmentForm.employment_status} onChange={e => setEmploymentForm(v => ({ ...v, employment_status: e.target.value }))}>
                    <option value="PENDING" disabled={Boolean(staff.last_working_date && staff.employment_status !== 'NOTICE')}>Pending commencement</option>
                    <option value="ACTIVE" disabled={Boolean(staff.last_working_date && staff.employment_status !== 'NOTICE')}>Active</option>
                    <option value="NOTICE" disabled={staff.employment_status === 'SEPARATED'}>Notice period</option>
                    <option value="SEPARATED">Separated</option>
                  </select>
                </div>
                <div className="form-group"><label className="form-label">Contract end date</label><input className="form-control" type="date" value={employmentForm.contract_end_date} onChange={e => setEmploymentForm(v => ({ ...v, contract_end_date: e.target.value }))}/></div>
              </div>
              {employmentForm.employment_status === 'NOTICE' && (
                <div className="form-row">
                  <div className="form-group"><label className="form-label">Notice date</label><input className="form-control" type="date" value={employmentForm.notice_date} onChange={e => setEmploymentForm(v => ({ ...v, notice_date: e.target.value }))}/></div>
                  <div className="form-group"><label className="form-label">Last working date</label><input className="form-control" type="date" required value={employmentForm.last_working_date} onChange={e => setEmploymentForm(v => ({ ...v, last_working_date: e.target.value }))}/></div>
                </div>
              )}
              {employmentForm.employment_status === 'SEPARATED' && (
                <>
                  <div className="form-row">
                    <div className="form-group"><label className="form-label">Last working date</label><input className="form-control" type="date" required value={employmentForm.last_working_date} onChange={e => setEmploymentForm(v => ({ ...v, last_working_date: e.target.value, separation_date: e.target.value }))}/></div>
                    <div className="form-group"><label className="form-label">Separation recorded date</label><input className="form-control" type="date" value={employmentForm.separation_date} onChange={e => setEmploymentForm(v => ({ ...v, separation_date: e.target.value }))}/></div>
                  </div>
                  <div className="form-row">
                    <div className="form-group"><label className="form-label">Separation reason</label>
                      <select className="form-control" required value={employmentForm.separation_reason} onChange={e => setEmploymentForm(v => ({ ...v, separation_reason: e.target.value }))}>
                        <option value="RESIGNATION">Resignation</option><option value="TERMINATION">Termination</option><option value="CONTRACT_EXPIRY">Contract expiry</option><option value="RETIREMENT">Retirement</option><option value="REDUNDANCY">Redundancy</option><option value="OTHER">Other</option>
                      </select>
                    </div>
                    <div className="form-group"><label className="form-label">Rehire eligibility</label><select className="form-control" value={employmentForm.rehire_eligible ? 'true' : 'false'} onChange={e => setEmploymentForm(v => ({ ...v, rehire_eligible: e.target.value === 'true' }))}><option value="true">Eligible for rehire</option><option value="false">Not eligible</option></select></div>
                  </div>
                </>
              )}
              <div className="flex gap-2" style={{ justifyContent:'flex-end', marginTop:14 }}>
                <button type="button" className="btn btn-ghost" onClick={() => setShowEmploymentForm(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={savingEmployment}>{savingEmployment ? 'Saving…' : 'Save employment status'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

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
                <div className="form-group"><label className="form-label">NAPSA / SSN Number</label><input className="form-control" value={editForm.ssn_number} onChange={e => setEditForm(f => ({ ...f, ssn_number: e.target.value }))} /></div>
                <div className="form-group"><label className="form-label">NHIMA Number</label><input className="form-control" value={editForm.nhima_number} onChange={e => setEditForm(f => ({ ...f, nhima_number: e.target.value }))} /></div>
                <div className="form-group"><label className="form-label">ZRA TPIN</label><input className="form-control" value={editForm.tpin} onChange={e => setEditForm(f => ({ ...f, tpin: e.target.value }))} /></div>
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
                <div className="form-group"><label className="form-label">Contract End Date</label><input className="form-control" type="date" value={editForm.contract_end_date || ''} onChange={e => setEditForm(f => ({ ...f, contract_end_date: e.target.value }))} /><small className="form-hint">Optional. Use for a fixed-term contract or agreed end date.</small></div>
              </div>
              <div className="form-row">
                <div className="form-group" style={{ gridColumn:'1/-1' }}><label className="form-label">Home Address</label><input className="form-control" value={editForm.address} onChange={e => setEditForm(f => ({ ...f, address: e.target.value }))} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Basic Salary (ZMW)</label><input className="form-control" type="number" min="0" step="0.01" value={editForm.basic_salary} onChange={e => setEditForm(f => ({ ...f, basic_salary: e.target.value }))} /></div>
                <div className="form-group"><label className="form-label">Housing Allowance</label><input className="form-control" type="number" min="0" step="0.01" value={editForm.housing_allowance} onChange={e => setEditForm(f => ({ ...f, housing_allowance: e.target.value }))} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Transport Allowance</label><input className="form-control" type="number" min="0" step="0.01" value={editForm.transport_allowance} onChange={e => setEditForm(f => ({ ...f, transport_allowance: e.target.value }))} /></div>
                <div className="form-group"><label className="form-label">Responsibility Allowance</label><input className="form-control" type="number" min="0" step="0.01" value={editForm.responsibility_allowance} onChange={e => setEditForm(f => ({ ...f, responsibility_allowance: e.target.value }))} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Lunch Allowance</label><input className="form-control" type="number" min="0" step="0.01" value={editForm.lunch_allowance} onChange={e => setEditForm(f => ({ ...f, lunch_allowance: e.target.value }))} /></div>
                <div className="form-group"><label className="form-label">Children on Bus Care</label><input className="form-control" type="number" min="0" step="0.01" value={editForm.children_bus_care_allowance} onChange={e => setEditForm(f => ({ ...f, children_bus_care_allowance: e.target.value }))} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Gratuity opening balance (ZMW)</label><input className="form-control" type="number" min="0" step="0.01" value={editForm.gratuity_opening_balance} onChange={e => setEditForm(f => ({ ...f, gratuity_opening_balance: e.target.value }))} /></div>
                <div />
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Payment Method *</label>
                  <select className="form-control" required value={editForm.payment_method} onChange={e => setEditForm(f => ({ ...f, payment_method: e.target.value }))}>
                    <option value="BANK">Bank</option>
                    <option value="MOBILE_MONEY">Mobile Money</option>
                  </select>
                </div>
              </div>
              {editForm.payment_method === 'BANK' ? (
                <>
                  <div className="form-row">
                    <div className="form-group"><label className="form-label">Bank Name</label><input className="form-control" value={editForm.bank_name} onChange={e => setEditForm(f => ({ ...f, bank_name: e.target.value }))} placeholder="Zanaco, Stanbic…" /></div>
                    <div className="form-group"><label className="form-label">Bank Account Number</label><input className="form-control" value={editForm.bank_account} onChange={e => setEditForm(f => ({ ...f, bank_account: e.target.value }))} /></div>
                  </div>
                  <div className="form-row">
                    <div className="form-group"><label className="form-label">Bank Branch</label><input className="form-control" value={editForm.bank_branch} onChange={e => setEditForm(f => ({ ...f, bank_branch: e.target.value }))} /></div>
                    <div className="form-group"><label className="form-label">Branch Code</label><input className="form-control" value={editForm.bank_branch_code} onChange={e => setEditForm(f => ({ ...f, bank_branch_code: e.target.value }))} /></div>
                    <div className="form-group"><label className="form-label">Sort Code</label><input className="form-control" value={editForm.bank_sort_code} onChange={e => setEditForm(f => ({ ...f, bank_sort_code: e.target.value }))} /></div>
                  </div>
                </>
              ) : (
                <>
                  <div className="form-row">
                    <div className="form-group">
                      <label className="form-label">Mobile Money Provider *</label>
                      <select className="form-control" required value={editForm.mobile_money_provider} onChange={e => setEditForm(f => ({ ...f, mobile_money_provider: e.target.value }))}>
                        <option value="AIRTEL_MONEY">Airtel Money</option>
                        <option value="MTN_MOBILE_MONEY">MTN Mobile Money</option>
                        <option value="ZAMTEL_KWACHA">Zamtel Kwacha</option>
                        <option value="OTHER">Other</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label className="form-label">Mobile Money Wallet Number *</label>
                      <input className="form-control" type="tel" inputMode="tel" autoComplete="tel" required value={editForm.mobile_money_number} onChange={e => setEditForm(f => ({ ...f, mobile_money_number: e.target.value }))} placeholder="0977123456 or +260977123456" />
                      <p style={{ fontSize:11, color:'var(--muted)', marginTop:4 }}>This is the payout wallet number, not the employee contact number.</p>
                    </div>
                  </div>
                  {editForm.mobile_money_provider === 'OTHER' && (
                    <div className="form-row">
                      <div className="form-group"><label className="form-label">Provider Name *</label><input className="form-control" required value={editForm.mobile_money_provider_other} onChange={e => setEditForm(f => ({ ...f, mobile_money_provider_other: e.target.value }))} placeholder="Enter provider name" /></div>
                    </div>
                  )}
                </>
              )}
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowEdit(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {['admin', 'super_admin'].includes(currentUser?.role) && (
        <section className="card mb-4">
          <div className="card-header">
            <span className="card-title">Contract classification & salary structure</span>
            {contractData?.contract && <span className="badge badge-blue">Current contract</span>}
          </div>
          <div className="card-body">
            {contractLoading || !contractForm ? (
              <p style={{ color: 'var(--muted)', fontSize: 13 }}>Loading contract settings…</p>
            ) : (
              <form onSubmit={handleSaveContract}>
                <div className="alert alert-info mb-3">
                  Permanent and fixed-term employees remain on statutory payroll. A short-term or part-time employee contract is not an independent-contractor exemption.
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label className="form-label">Contract classification</label>
                    <select className="form-control" value={contractForm.contract_type} onChange={e => updateContractField('contract_type', e.target.value)}>
                      <option value="PERMANENT">Permanent employee</option>
                      <option value="FIXED_TERM">Fixed-term employee</option>
                      <option value="CONTRACTOR">Genuine independent contractor</option>
                      <option value="STIPEND">Stipend arrangement</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Salary structure</label>
                    <input className="form-control" readOnly value={contractData?.salary_structures?.find(x => x.code === contractForm.salary_structure_code)?.name || contractForm.salary_structure_code} />
                  </div>
                </div>
                {!contractData?.employment_date && (
                  <div className="alert alert-warn mb-3">
                    The original employment date is missing from this staff profile. Update the employment date in HR details before saving this contract, so payroll does not use the classification date as the employee’s start date.
                  </div>
                )}
                <div className="form-row">
                  <div className="form-group">
                    <label className="form-label">Contract reference</label>
                    <input className="form-control" value={contractForm.contract_reference} onChange={e => updateContractField('contract_reference', e.target.value)} placeholder="Agreement / service order reference" />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Effective from</label>
                    <input className="form-control" type="date" required value={contractForm.effective_from} onChange={e => updateContractField('effective_from', e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Effective to</label>
                    <input className="form-control" type="date" value={contractForm.effective_to} onChange={e => updateContractField('effective_to', e.target.value)} />
                  </div>
                </div>
                {contractForm.contract_type === 'CONTRACTOR' && (
                  <>
                    <div className="alert alert-warn mb-3">
                      Confirm the actual working relationship, not the job title. A contractor should operate independently rather than under the school's employment control. Consultancy/technical services and non-resident construction/haulage have separate WHT categories.
                    </div>
                    <label className="flex items-center gap-2 mb-3" style={{ fontSize: 13 }}>
                      <input type="checkbox" checked={contractForm.independent_contractor_verified} onChange={e => updateContractField('independent_contractor_verified', e.target.checked)} />
                      Genuine independent-contractor relationship reviewed and verified
                    </label>
                    <div className="form-row">
                      <div className="form-group">
                        <label className="form-label">Contract fee basis</label>
                        <select className="form-control" value={contractForm.fee_basis} onChange={e => updateContractField('fee_basis', e.target.value)}>
                          <option value="FLAT">Flat fee</option><option value="HOURLY">Hours × agreed rate</option><option value="UNIT">Sessions / units × agreed rate</option>
                        </select>
                      </div>
                      {contractForm.fee_basis === 'FLAT' ? (
                        <div className="form-group">
                          <label className="form-label">Agreed default fee (K)</label>
                          <input className="form-control" type="number" min="0" step="0.01" value={contractForm.contract_fee_amount} onChange={e => updateContractField('contract_fee_amount', e.target.value)} />
                        </div>
                      ) : contractForm.fee_basis === 'HOURLY' ? (
                        <div className="form-group">
                          <label className="form-label">Agreed hourly rate (K)</label>
                          <input className="form-control" type="number" min="0" step="0.01" value={contractForm.hourly_rate} onChange={e => updateContractField('hourly_rate', e.target.value)} />
                        </div>
                      ) : (
                        <>
                          <div className="form-group">
                            <label className="form-label">Unit label</label>
                            <input className="form-control" maxLength={32} value={contractForm.unit_label} onChange={e => updateContractField('unit_label', e.target.value)} placeholder="e.g. session" />
                          </div>
                          <div className="form-group">
                            <label className="form-label">Agreed rate per unit (K)</label>
                            <input className="form-control" type="number" min="0" step="0.01" value={contractForm.unit_rate} onChange={e => updateContractField('unit_rate', e.target.value)} />
                          </div>
                        </>
                      )}
                    </div>
                  </>
                )}
                {contractForm.contract_type === 'STIPEND' && (
                  <>
                    <div className="alert alert-warn mb-3">
                      Use this structure only for a reviewed non-employment stipend. A person working under the school's direction as an employee must remain PERMANENT or FIXED_TERM and on employee statutory payroll.
                    </div>
                    <div className="form-group">
                      <label className="form-label">Default stipend amount (K)</label>
                      <input className="form-control" type="number" min="0" step="0.01" value={contractForm.contract_fee_amount} onChange={e => updateContractField('contract_fee_amount', e.target.value)} />
                    </div>
                  </>
                )}
                <h4 className="form-section-title">Statutory eligibility flags</h4>
                <div className="form-row">
                  {[
                    ['paye_enabled', 'PAYE enabled'],
                    ['napsa_enabled', 'NAPSA enabled'],
                    ['nhima_enabled', 'NHIMA enabled'],
                  ].map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2" style={{ fontSize: 13, padding: '8px 0' }}>
                      <input type="checkbox" checked={contractForm[key]} disabled={['CONTRACTOR', 'STIPEND'].includes(contractForm.contract_type)} onChange={e => updateContractField(key, e.target.checked)} />
                      {label}
                    </label>
                  ))}
                </div>
                {contractForm.contract_type === 'CONTRACTOR' ? (
                  <>
                    <h4 className="form-section-title">Withholding tax review</h4>
                    <div className="form-row">
                      <div className="form-group">
                        <label className="form-label">Payee tax residency</label>
                        <select className="form-control" value={contractForm.tax_residency} onChange={e => updateContractField('tax_residency', e.target.value)}>
                          <option value="RESIDENT">Zambian resident</option><option value="NON_RESIDENT">Non-resident</option>
                        </select>
                      </div>
                      <div className="form-group">
                        <label className="form-label">Payment category</label>
                        <select className="form-control" value={contractForm.wht_category} onChange={e => updateContractField('wht_category', e.target.value)}>
                          <option value="NONE">No WHT category</option>
                          <option value="MANAGEMENT_CONSULTANCY">Management / consultancy / technical service</option>
                          <option value="COMMISSION">Commission</option>
                          <option value="NON_RESIDENT_CONTRACTOR">Non-resident construction / haulage contractor</option>
                        </select>
                      </div>
                      <div className="form-group">
                        <label className="form-label">WHT rate</label>
                        <select className="form-control" value={contractForm.wht_rate} onChange={e => updateContractField('wht_rate', e.target.value)}>
                          <option value="0">0%</option><option value="0.15">15%</option><option value="0.20">20%</option>
                        </select>
                      </div>
                    </div>
                    <label className="flex items-center gap-2 mb-3" style={{ fontSize: 13 }}>
                      <input type="checkbox" checked={contractForm.wht_scope_confirmed} onChange={e => updateContractField('wht_scope_confirmed', e.target.checked)} />
                      I have reviewed that this payment falls within the selected ZRA WHT category
                    </label>
                    <div className="form-row">
                      <div className="form-group">
                        <label className="form-label">WHT exemption certificate/reference</label>
                        <input className="form-control" value={contractForm.wht_exemption_reference} onChange={e => updateContractField('wht_exemption_reference', e.target.value)} placeholder="Required when category is subject but rate is 0%" />
                      </div>
                      <div className="form-group">
                        <label className="form-label">Exemption valid until</label>
                        <input className="form-control" type="date" value={contractForm.wht_exemption_valid_until} onChange={e => updateContractField('wht_exemption_valid_until', e.target.value)} />
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="alert alert-info mb-3">WHT is configured separately for reviewed contractor service categories. No contractor WHT is applied to this contract type.</div>
                )}
                <div className="form-group">
                  <label className="form-label">Reason for classification / statutory review</label>
                  <textarea className="form-control" rows={2} minLength={10} value={contractReason} onChange={e => setContractReason(e.target.value)} placeholder="Explain why this contract classification and tax treatment are appropriate." required />
                </div>
                <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
                  <button className="btn btn-primary" type="submit" disabled={savingContract || contractReason.trim().length < 10}>
                    {savingContract ? 'Saving contract…' : 'Save new contract version'}
                  </button>
                  {contractData?.contract && <span className="badge badge-gray">Previous versions retained for payroll audit</span>}
                </div>
              </form>
            )}
          </div>
        </section>
      )}

      {['admin', 'super_admin'].includes(currentUser?.role) && (
        <LivePayPreviewCard
          basicSalary={Number(livePayProfile?.basic_salary) || 0}
          housingAllowance={Number(livePayProfile?.housing_allowance) || 0}
          transportAllowance={Number(livePayProfile?.transport_allowance) || 0}
          responsibilityAllowance={Number(livePayProfile?.responsibility_allowance) || 0}
          lunchAllowance={Number(livePayProfile?.lunch_allowance) || 0}
          childrenBusCareAllowance={Number(livePayProfile?.children_bus_care_allowance) || 0}
          contractType={liveContractType}
          feeBasis={liveFeeBasis}
          contractFeeAmount={liveContractFee}
          payeEnabled={contractForm?.paye_enabled !== false}
          napsaEnabled={contractForm?.napsa_enabled !== false}
          nhimaEnabled={contractForm?.nhima_enabled !== false}
          whtRate={Number(contractForm?.wht_rate || 0)}
          employerGratuityAccrual={0}
          config={statutoryConfig}
          loading={statutoryConfigLoading}
        />
      )}

      <div className="stat-grid">
        {!['admin', 'super_admin'].includes(currentUser?.role) && (
          <div className="stat-card"><div className="stat-label">Basic Salary</div><div className="stat-value">K {parseFloat(staff.basic_salary || 0).toLocaleString()}</div></div>
        )}
        <div className="stat-card">
          <div className="stat-label">Allowances</div>
          <div className="stat-value">K {(parseFloat(staff.housing_allowance||0)+parseFloat(staff.transport_allowance||0)+parseFloat(staff.responsibility_allowance||0)+parseFloat(staff.lunch_allowance||0)+parseFloat(staff.children_bus_care_allowance||0)).toLocaleString()}</div>
          <div className="stat-sub" style={{ lineHeight: 1.6 }}>
            {parseFloat(staff.housing_allowance||0) > 0 && <div>Housing: K {parseFloat(staff.housing_allowance).toLocaleString()}</div>}
            {parseFloat(staff.transport_allowance||0) > 0 && <div>Transport: K {parseFloat(staff.transport_allowance).toLocaleString()}</div>}
            {parseFloat(staff.responsibility_allowance||0) > 0 && <div>Responsibility: K {parseFloat(staff.responsibility_allowance).toLocaleString()}</div>}
            {parseFloat(staff.lunch_allowance||0) > 0 && <div>Lunch: K {parseFloat(staff.lunch_allowance).toLocaleString()}</div>}
            {parseFloat(staff.children_bus_care_allowance||0) > 0 && <div>Children on bus care: K {parseFloat(staff.children_bus_care_allowance).toLocaleString()}</div>}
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
                  Contract statutory settings. PAYE is always calculated on gross emoluments. NAPSA and NHIMA employee/employer lines follow the corresponding contract switches; SDL remains employer-only.
                </p>
                {[
                  { key: 'napsa_enabled', label: 'NAPSA', desc: 'National Pension Scheme Authority contribution' },
                  { key: 'nhima_enabled', label: 'NHIMA', desc: 'National Health Insurance Management Authority contribution' },
                ].map(({ key, label, desc }) => {
                  const enabled = overrides?.overrides?.[key] ?? true
                  const isSaving = savingOverride === key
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
                          disabled={!!savingOverride || !overrideReason.trim()}
                          title={enabled ? `Disable employee-side ${label}` : `Enable employee-side ${label}`}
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
                          {enabled ? 'Enabled' : 'Disabled'}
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
