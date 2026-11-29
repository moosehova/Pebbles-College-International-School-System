import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, User, Mail } from 'lucide-react'
import api, { resolveMediaUrl } from '../../utils/api'
import toast from 'react-hot-toast'
import PhotoUpload from '../../components/Shared/PhotoUpload'

export default function Staff() {
  const navigate = useNavigate()
  const [staff, setStaff] = useState([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [inviting, setInviting] = useState(null)
  const [portalRoles, setPortalRoles] = useState([])
  const [form, setForm] = useState({ first_name:'', last_name:'', gender:'', position:'', department:'', phone:'', date_of_birth:'', address:'', employment_date:'', employment_type:'permanent', contract_end_date:'', basic_salary:'', housing_allowance:'', transport_allowance:'', responsibility_allowance:'', lunch_allowance:'', children_bus_care_allowance:'', gratuity_opening_balance:'', nrc_number:'', ssn_number:'', nhima_number:'', tpin:'', payment_method:'BANK', bank_name:'', bank_account:'', bank_branch:'', bank_branch_code:'', bank_sort_code:'', mobile_money_provider:'AIRTEL_MONEY', mobile_money_provider_other:'', mobile_money_number:'', email:'', photo_url:'', portal_role:'' })

  useEffect(() => {
    api.get('/staff').then(r => setStaff(r.data)).catch(() => setStaff([])).finally(() => setLoading(false))
    api.get('/roles').then(r => {
      setPortalRoles(r.data.filter(role => !['parent', 'student'].includes(role.base_portal)))
    }).catch(() => {})
    // Note: admin/super_admin roles are included — linking works for any role now
  }, [])

  const handleCreate = async (e) => {
    e.preventDefault()
    try {
      const res = await api.post('/staff', form)
      setStaff(prev => [res.data, ...prev])
      const msg = res.data.invite_sent
        ? 'Staff member added — invite email sent'
        : res.data.linked_existing
          ? 'Staff member added — linked to existing account'
          : 'Staff member added'
      toast.success(msg)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to add staff member')
      return
    }
    setShowForm(false)
    setForm({ first_name:'', last_name:'', gender:'', position:'', department:'', phone:'', date_of_birth:'', address:'', employment_date:'', employment_type:'permanent', contract_end_date:'', basic_salary:'', housing_allowance:'', transport_allowance:'', responsibility_allowance:'', lunch_allowance:'', children_bus_care_allowance:'', gratuity_opening_balance:'', nrc_number:'', ssn_number:'', nhima_number:'', tpin:'', payment_method:'BANK', bank_name:'', bank_account:'', bank_branch:'', bank_branch_code:'', bank_sort_code:'', mobile_money_provider:'AIRTEL_MONEY', mobile_money_provider_other:'', mobile_money_number:'', email:'', photo_url:'', portal_role:'' })
  }

  const handleResendInvite = async (s, e) => {
    e.stopPropagation()
    setInviting(s.id)
    try {
      await api.post(`/staff/${s.id}/invite`)
      toast.success(`Invite sent to ${s.first_name}`)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to send invite')
    } finally {
      setInviting(null)
    }
  }

  return (
    <div>
      <div className="page-header flex justify-between items-center" style={{ flexWrap: 'wrap', gap: 8 }}>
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
                <div className="form-group">
                  <label className="form-label">Position *</label>
                  <input className="form-control" required list="position-list" value={form.position} onChange={e=>setForm({...form,position:e.target.value})} />
                  <datalist id="position-list">
                    {/* Group Leadership */}
                    <option value="Head of Teaching & Learning" />
                    {/* Campus Leadership */}
                    <option value="Campus Leader" />
                    {/* Academic & Program Leadership */}
                    <option value="Lead Teacher – Primary" />
                    <option value="Lead Teacher – Middle & Senior School" />
                    <option value="Lead Teacher – Child Care" />
                    {/* Specialist Leads */}
                    <option value="Creative Arts & Digital Learning Lead" />
                    <option value="OSHC, Health & Safety Lead" />
                    <option value="Finance & Administration Lead" />
                    {/* Teaching */}
                    <option value="Teacher" />
                    <option value="Early Childhood Educator" />
                    {/* Administration & Support */}
                    <option value="Registrar" />
                    <option value="Accounts Clerk" />
                    <option value="Stores Officer" />
                    <option value="Librarian" />
                    {/* Other */}
                    <option value="Chef" />
                    <option value="Driver" />
                    <option value="Ground Keeper" />
                    <option value="Maintenance Officer" />
                  </datalist>
                </div>
                <div className="form-group"><label className="form-label">Department</label><input className="form-control" value={form.department} onChange={e=>setForm({...form,department:e.target.value})} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Date of Birth</label><input className="form-control" type="date" value={form.date_of_birth} onChange={e=>setForm({...form,date_of_birth:e.target.value})} /></div>
                <div className="form-group"><label className="form-label">NRC Number</label><input className="form-control" value={form.nrc_number} onChange={e=>setForm({...form,nrc_number:e.target.value})} placeholder="e.g. 123456/78/1" /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">NAPSA / SSN Number</label><input className="form-control" value={form.ssn_number} onChange={e=>setForm({...form,ssn_number:e.target.value})} /></div>
                <div className="form-group"><label className="form-label">NHIMA Number</label><input className="form-control" value={form.nhima_number} onChange={e=>setForm({...form,nhima_number:e.target.value})} /></div>
                <div className="form-group"><label className="form-label">ZRA TPIN</label><input className="form-control" value={form.tpin} onChange={e=>setForm({...form,tpin:e.target.value})} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Employment Date *</label><input className="form-control" type="date" required value={form.employment_date} onChange={e=>setForm({...form,employment_date:e.target.value})} /></div>
                <div className="form-group"><label className="form-label">Employment Type</label>
                  <select className="form-control" value={form.employment_type} onChange={e=>setForm({...form,employment_type:e.target.value})}>
                    <option value="permanent">Permanent</option><option value="contract">Contract</option><option value="part_time">Part-time</option>
                  </select>
                </div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Contract End Date</label><input className="form-control" type="date" value={form.contract_end_date} onChange={e=>setForm({...form,contract_end_date:e.target.value})} /><small className="form-hint">Optional for fixed-term employment.</small></div>
              </div>
              <div className="form-row">
                <div className="form-group" style={{ gridColumn:'1/-1' }}><label className="form-label">Home Address</label><input className="form-control" value={form.address} onChange={e=>setForm({...form,address:e.target.value})} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Basic Salary (ZMW)</label><input className="form-control" type="number" min="0" step="0.01" inputMode="decimal" value={form.basic_salary} onChange={e=>setForm({...form,basic_salary:e.target.value})} /></div>
                <div />
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Housing Allowance (ZMW)</label><input className="form-control" type="number" min="0" step="0.01" inputMode="decimal" value={form.housing_allowance} onChange={e=>setForm({...form,housing_allowance:e.target.value})} /></div>
                <div className="form-group"><label className="form-label">Transport Allowance (ZMW)</label><input className="form-control" type="number" min="0" step="0.01" inputMode="decimal" value={form.transport_allowance} onChange={e=>setForm({...form,transport_allowance:e.target.value})} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Responsibility Allowance (ZMW)</label><input className="form-control" type="number" min="0" step="0.01" value={form.responsibility_allowance} onChange={e=>setForm({...form,responsibility_allowance:e.target.value})} /></div>
                <div className="form-group"><label className="form-label">Lunch Allowance (ZMW)</label><input className="form-control" type="number" min="0" step="0.01" value={form.lunch_allowance} onChange={e=>setForm({...form,lunch_allowance:e.target.value})} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Children on Bus Care (ZMW)</label><input className="form-control" type="number" min="0" step="0.01" value={form.children_bus_care_allowance} onChange={e=>setForm({...form,children_bus_care_allowance:e.target.value})} /></div>
                <div className="form-group"><label className="form-label">Gratuity opening balance (ZMW)</label><input className="form-control" type="number" min="0" step="0.01" value={form.gratuity_opening_balance} onChange={e=>setForm({...form,gratuity_opening_balance:e.target.value})} /></div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Payment Method *</label>
                  <select className="form-control" required value={form.payment_method} onChange={e=>setForm({...form,payment_method:e.target.value})}>
                    <option value="BANK">Bank</option>
                    <option value="MOBILE_MONEY">Mobile Money</option>
                  </select>
                </div>
              </div>
              {form.payment_method === 'BANK' ? (
                <>
                  <div className="form-row">
                    <div className="form-group"><label className="form-label">Bank Name</label><input className="form-control" value={form.bank_name} onChange={e=>setForm({...form,bank_name:e.target.value})} placeholder="e.g. Zanaco, Stanbic" /></div>
                    <div className="form-group"><label className="form-label">Bank Account Number</label><input className="form-control" value={form.bank_account} onChange={e=>setForm({...form,bank_account:e.target.value})} /></div>
                  </div>
                  <div className="form-row">
                    <div className="form-group"><label className="form-label">Bank Branch</label><input className="form-control" value={form.bank_branch} onChange={e=>setForm({...form,bank_branch:e.target.value})} /></div>
                    <div className="form-group"><label className="form-label">Branch Code</label><input className="form-control" value={form.bank_branch_code} onChange={e=>setForm({...form,bank_branch_code:e.target.value})} /></div>
                    <div className="form-group"><label className="form-label">Sort Code</label><input className="form-control" value={form.bank_sort_code} onChange={e=>setForm({...form,bank_sort_code:e.target.value})} /></div>
                  </div>
                </>
              ) : (
                <>
                  <div className="form-row">
                    <div className="form-group">
                      <label className="form-label">Mobile Money Provider *</label>
                      <select className="form-control" required value={form.mobile_money_provider} onChange={e=>setForm({...form,mobile_money_provider:e.target.value})}>
                        <option value="AIRTEL_MONEY">Airtel Money</option>
                        <option value="MTN_MOBILE_MONEY">MTN Mobile Money</option>
                        <option value="ZAMTEL_KWACHA">Zamtel Kwacha</option>
                        <option value="OTHER">Other</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label className="form-label">Mobile Money Wallet Number *</label>
                      <input className="form-control" type="tel" inputMode="tel" autoComplete="tel" required value={form.mobile_money_number} onChange={e=>setForm({...form,mobile_money_number:e.target.value})} placeholder="e.g. 0977123456 or +260977123456" />
                      <p style={{ fontSize:11, color:'var(--muted)', marginTop:4 }}>This is the wallet number used for payouts, not the employee contact number.</p>
                    </div>
                  </div>
                  {form.mobile_money_provider === 'OTHER' && (
                    <div className="form-row">
                      <div className="form-group"><label className="form-label">Provider Name *</label><input className="form-control" required value={form.mobile_money_provider_other} onChange={e=>setForm({...form,mobile_money_provider_other:e.target.value})} placeholder="Enter provider name" /></div>
                    </div>
                  )}
                </>
              )}
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Portal Email</label>
                  <input className="form-control" type="email" value={form.email} onChange={e=>setForm({...form,email:e.target.value})} placeholder="staff@example.com" />
                  <p style={{ fontSize:11, color:'var(--muted)', marginTop:4 }}>An invite email will be sent so they can set their own password.</p>
                </div>
                <div />
              </div>
              <div className="form-group" style={{ maxWidth: 220 }}>
                <label className="form-label">Portal Role</label>
                <select className="form-control" value={form.portal_role} onChange={e=>setForm({...form,portal_role:e.target.value})}>
                  <option value="">-- No portal access --</option>
                  {portalRoles.map(r => (
                    <option key={r.slug} value={r.slug}>{r.label}</option>
                  ))}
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
          <table style={{ minWidth: 640 }}>
            <thead><tr><th>Staff ID</th><th>Name</th><th>Position</th><th>Department</th><th>Phone</th><th>Salary</th><th>Type</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={9} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</td></tr>
              ) : staff.length === 0 ? (
                <tr><td colSpan={9} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No staff registered</td></tr>
              ) : staff.map(s => (
                <tr key={s.id} onClick={() => navigate(`/admin/staff/${s.id}`)} style={{ cursor: 'pointer' }}>
                  <td style={{ fontFamily:'monospace', fontSize:11, color:'#1C4ED8' }}>{s.staff_number}</td>
                  <td>
                    <div className="flex items-center gap-2">
                      <div style={{ width: 26, height: 26, borderRadius: '50%', overflow: 'hidden', background: '#F1F5F9', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)' }}>
                        {s.photo_url ? <img src={resolveMediaUrl(s.photo_url)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <User size={13} strokeWidth={1.75} />}
                      </div>
                      <span style={{ fontWeight:600, color:'var(--ink)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{s.first_name} {s.last_name}</span>
                    </div>
                  </td>
                  <td>{s.position}</td>
                  <td style={{ fontSize:12, color:'var(--muted)' }}>{s.department}</td>
                  <td style={{ fontSize:12 }}>{s.phone}</td>
                  <td style={{ fontWeight:600 }}>K {parseFloat(s.basic_salary||0).toLocaleString()}</td>
                  <td><span className="badge badge-gray" style={{ textTransform:'capitalize' }}>{s.employment_type}</span></td>
                  <td><span className={`badge ${({ PENDING:'badge-amber', ACTIVE:'badge-green', NOTICE:'badge-blue', SEPARATED:'badge-gray' })[s.employment_status] || (s.is_active?'badge-green':'badge-gray')}`}>{s.employment_status || (s.is_active?'ACTIVE':'SEPARATED')}</span></td>
                  <td onClick={e => e.stopPropagation()}>
                    {s.user_id && (
                      <button className="btn btn-ghost btn-sm" disabled={inviting === s.id} onClick={e => handleResendInvite(s, e)} title="Resend invite email" style={{ gap:4, whiteSpace:'nowrap' }}>
                        <Mail size={12} strokeWidth={2} />
                        {inviting === s.id ? 'Sending...' : 'Invite'}
                      </button>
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
