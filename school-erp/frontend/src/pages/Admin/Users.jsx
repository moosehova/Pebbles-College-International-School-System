import { useState, useEffect, useCallback } from 'react'
import { Plus, Search, Edit2, Key, PowerOff, Trash2, UserCheck, X, Eye, EyeOff } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { useAuth } from '../../context/AuthContext'

const ROLE_BADGE = { super_admin: 'badge-red', admin: 'badge-purple', teacher: 'badge-blue', finance: 'badge-green', parent: 'badge-amber', student: 'badge-info', driver: 'badge-warning', librarian: 'badge-success', admin_officer: 'badge-blue' }

function initials(u) {
  return `${u.first_name?.[0] || ''}${u.last_name?.[0] || ''}`.toUpperCase() || u.email[0].toUpperCase()
}

function Avatar({ user, size = 36 }) {
  const colors = ['#1C4ED8', '#059669', '#D97706', '#DC2626', '#7C3AED', '#0891B2']
  const color = colors[user.email.charCodeAt(0) % colors.length]
  return (
    <div style={{ width: size, height: size, borderRadius: '50%', background: color, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 600, fontSize: size * 0.36, flexShrink: 0 }}>
      {initials(user)}
    </div>
  )
}

const emptyForm = { first_name: '', last_name: '', email: '', phone: '', role: 'teacher', password: '' }

export default function Users() {
  const { user: me } = useAuth()
  const [roles, setRoles] = useState([])
  const [users, setUsers] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [editTarget, setEditTarget] = useState(null)
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  const [showPw, setShowPw] = useState(false)

  // Reset password modal
  const [resetTarget, setResetTarget] = useState(null)
  const [newPw, setNewPw] = useState('')
  const [showNewPw, setShowNewPw] = useState(false)
  const [resetting, setResetting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = {}
      if (search) params.search = search
      if (roleFilter) params.role = roleFilter
      const r = await api.get('/users', { params })
      setUsers(r.data.users)
      setTotal(r.data.total)
    } catch { setUsers([]) }
    finally { setLoading(false) }
  }, [search, roleFilter])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    api.get('/roles').then(r => setRoles(r.data)).catch(() => {})
  }, [])

  const openCreate = () => {
    const isSuperAdmin = me?.role === 'super_admin'
    const available = roles.filter(r => isSuperAdmin || !['super_admin', 'admin'].includes(r.slug))
    const defaultRole = available[0]?.slug || 'teacher'
    setEditTarget(null)
    setForm({ ...emptyForm, role: defaultRole })
    setShowPw(false)
    setShowForm(true)
  }
  const openEdit = (u) => { setEditTarget(u); setForm({ first_name: u.first_name || '', last_name: u.last_name || '', email: u.email, phone: u.phone || '', role: u.role, password: '' }); setShowPw(false); setShowForm(true) }

  const handleSave = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      if (editTarget) {
        const payload = { first_name: form.first_name, last_name: form.last_name, phone: form.phone, role: form.role, email: form.email }
        await api.put(`/users/${editTarget.id}`, payload)
        toast.success('User updated')
      } else {
        await api.post('/users', form)
        toast.success('User created')
      }
      setShowForm(false)
      load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to save')
    } finally { setSaving(false) }
  }

  const handleToggleActive = async (u) => {
    try {
      await api.patch(`/users/${u.id}/status`, { is_active: !u.is_active })
      toast.success(u.is_active ? 'Account deactivated' : 'Account activated')
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed') }
  }

  const handleDelete = async (u) => {
    if (!window.confirm(`Permanently delete ${u.email}? This cannot be undone.`)) return
    try {
      await api.delete(`/users/${u.id}`)
      toast.success('User deleted')
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to delete') }
  }

  const handleResetPw = async (e) => {
    e.preventDefault()
    if (newPw.length < 8) return toast.error('Password must be at least 8 characters')
    setResetting(true)
    try {
      await api.post(`/users/${resetTarget.id}/reset-password`, { password: newPw })
      toast.success(`Password reset for ${resetTarget.email}`)
      setResetTarget(null)
      setNewPw('')
    } catch (err) { toast.error(err.response?.data?.error || 'Failed') }
    finally { setResetting(false) }
  }

  const byRole = roles.reduce((acc, r) => { acc[r.slug] = users.filter(u => u.role === r.slug).length; return acc }, {})
  const isSuperAdmin = me?.role === 'super_admin'

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div>
          <h1 className="page-title">User Management</h1>
          <p className="page-subtitle">{total} account{total !== 1 ? 's' : ''} · {users.filter(u => u.is_active).length} active</p>
        </div>
        <button className="btn btn-primary" onClick={openCreate}><Plus size={15} strokeWidth={2} /> New user</button>
      </div>

      {/* Role stats */}
      <div className="stat-grid" style={{ marginBottom: 20 }}>
        {roles.map(r => (
          <div key={r.slug} className="stat-card" style={{ cursor: 'pointer', outline: roleFilter === r.slug ? '2px solid var(--blue)' : 'none' }} onClick={() => setRoleFilter(roleFilter === r.slug ? '' : r.slug)}>
            <div className="stat-label">{r.label}s</div>
            <div className="stat-value">{byRole[r.slug] || 0}</div>
          </div>
        ))}
      </div>

      {/* Search & filter bar */}
      <div className="card mb-4">
        <div className="card-body" style={{ paddingTop: 12, paddingBottom: 12 }}>
          <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
            <div style={{ position: 'relative', flex: 1, minWidth: 200 }}>
              <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--muted)' }} />
              <input className="form-control" style={{ paddingLeft: 32 }} placeholder="Search by name or email…" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
            <select className="form-control" style={{ width: 160 }} value={roleFilter} onChange={e => setRoleFilter(e.target.value)}>
              <option value="">All roles</option>
              {roles.map(r => <option key={r.slug} value={r.slug}>{r.label}</option>)}
            </select>
            {(search || roleFilter) && <button className="btn btn-ghost btn-sm" onClick={() => { setSearch(''); setRoleFilter('') }}><X size={13} strokeWidth={2} /> Clear</button>}
          </div>
        </div>
      </div>

      {/* User table */}
      <div className="card">
        <div className="table-wrap">
          <table style={{ minWidth: 640 }}>
            <thead>
              <tr><th>User</th><th>Email</th><th>Role</th><th>Phone</th><th>Status</th><th>Last login</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: 40, color: 'var(--muted)' }}>Loading…</td></tr>
              ) : users.length === 0 ? (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: 40, color: 'var(--muted)' }}>No users found</td></tr>
              ) : users.map(u => (
                <tr key={u.id} style={{ opacity: u.is_active ? 1 : 0.5 }}>
                  <td>
                    <div className="flex items-center gap-2">
                      <Avatar user={u} />
                      <span style={{ fontWeight: 600, color: 'var(--ink)', fontSize: 13 }}>
                        {u.first_name || u.last_name ? `${u.first_name || ''} ${u.last_name || ''}`.trim() : '—'}
                      </span>
                    </div>
                  </td>
                  <td style={{ fontSize: 12, color: 'var(--muted)', fontFamily: 'monospace' }}>{u.email}</td>
                  <td><span className={`badge ${ROLE_BADGE[u.role] || 'badge-info'}`}>{roles.find(r => r.slug === u.role)?.label || u.role}</span></td>
                  <td style={{ fontSize: 12 }}>{u.phone || '—'}</td>
                  <td>
                    {u.is_active
                      ? <span className="badge badge-success">Active</span>
                      : <span className="badge badge-danger">Inactive</span>}
                  </td>
                  <td style={{ fontSize: 11, color: 'var(--muted)' }}>
                    {u.last_login ? new Date(u.last_login).toLocaleDateString() : 'Never'}
                  </td>
                  <td>
                    <div className="flex gap-1">
                      <button className="btn btn-ghost btn-sm" title="Edit" onClick={() => openEdit(u)}><Edit2 size={13} strokeWidth={2} /></button>
                      <button className="btn btn-ghost btn-sm" title="Reset password" onClick={() => { setResetTarget(u); setNewPw(''); setShowNewPw(false) }}><Key size={13} strokeWidth={2} /></button>
                      {u.id !== me?.id && (
                        <button className="btn btn-ghost btn-sm" title={u.is_active ? 'Deactivate' : 'Activate'} onClick={() => handleToggleActive(u)}>
                          {u.is_active ? <PowerOff size={13} strokeWidth={2} style={{ color: 'var(--red)' }} /> : <UserCheck size={13} strokeWidth={2} style={{ color: 'var(--green)' }} />}
                        </button>
                      )}
                      {isSuperAdmin && u.id !== me?.id && (
                        <button className="btn btn-ghost btn-sm" title="Delete permanently" onClick={() => handleDelete(u)}><Trash2 size={13} strokeWidth={2} style={{ color: 'var(--red)' }} /></button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit modal */}
      {showForm && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 100, background: 'rgba(15,23,42,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={e => e.target === e.currentTarget && setShowForm(false)}>
          <div className="card" style={{ width: '100%', maxWidth: 480, maxHeight: '90vh', overflowY: 'auto', animation: 'popIn .2s ease both' }}>
            <div className="card-header flex justify-between items-center">
              <span className="card-title">{editTarget ? 'Edit user' : 'New user'}</span>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowForm(false)}><X size={15} strokeWidth={2} /></button>
            </div>
            <div className="card-body">
              <form onSubmit={handleSave}>
                <div className="form-row">
                  <div className="form-group"><label className="form-label">First name</label><input className="form-control" value={form.first_name} onChange={e => setForm({ ...form, first_name: e.target.value })} /></div>
                  <div className="form-group"><label className="form-label">Last name</label><input className="form-control" value={form.last_name} onChange={e => setForm({ ...form, last_name: e.target.value })} /></div>
                </div>
                <div className="form-group"><label className="form-label">Email *</label><input className="form-control" type="email" required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} /></div>
                <div className="form-row">
                  <div className="form-group"><label className="form-label">Phone</label><input className="form-control" placeholder="+260…" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></div>
                  <div className="form-group">
                    <label className="form-label">Role *</label>
                    <select className="form-control" required value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}>
                      {roles.filter(r => isSuperAdmin || !['super_admin', 'admin'].includes(r.slug)).map(r => (
                        <option key={r.slug} value={r.slug}>{r.label}</option>
                      ))}
                    </select>
                  </div>
                </div>
                {!editTarget && (
                  <div className="form-group">
                    <label className="form-label">Password *</label>
                    <div style={{ position: 'relative' }}>
                      <input className="form-control" type={showPw ? 'text' : 'password'} required minLength={8} placeholder="Min 8 characters" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} style={{ paddingRight: 40 }} />
                      <button type="button" style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)' }} onClick={() => setShowPw(!showPw)}>
                        {showPw ? <EyeOff size={15} strokeWidth={2} /> : <Eye size={15} strokeWidth={2} />}
                      </button>
                    </div>
                  </div>
                )}
                <div className="flex gap-2" style={{ marginTop: 8 }}>
                  <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : editTarget ? 'Save changes' : 'Create user'}</button>
                  <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancel</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Reset password modal */}
      {resetTarget && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 100, background: 'rgba(15,23,42,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={e => e.target === e.currentTarget && setResetTarget(null)}>
          <div className="card" style={{ width: '100%', maxWidth: 380, animation: 'popIn .2s ease both' }}>
            <div className="card-header flex justify-between items-center">
              <span className="card-title">Reset password</span>
              <button className="btn btn-ghost btn-sm" onClick={() => setResetTarget(null)}><X size={15} strokeWidth={2} /></button>
            </div>
            <div className="card-body">
              <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 16 }}>Setting a new password for <strong style={{ color: 'var(--ink)' }}>{resetTarget.email}</strong></p>
              <form onSubmit={handleResetPw}>
                <div className="form-group">
                  <label className="form-label">New password *</label>
                  <div style={{ position: 'relative' }}>
                    <input className="form-control" type={showNewPw ? 'text' : 'password'} required minLength={8} placeholder="Min 8 characters" value={newPw} onChange={e => setNewPw(e.target.value)} style={{ paddingRight: 40 }} />
                    <button type="button" style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)' }} onClick={() => setShowNewPw(!showNewPw)}>
                      {showNewPw ? <EyeOff size={15} strokeWidth={2} /> : <Eye size={15} strokeWidth={2} />}
                    </button>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button type="submit" className="btn btn-primary" disabled={resetting}>{resetting ? 'Resetting…' : 'Set new password'}</button>
                  <button type="button" className="btn btn-ghost" onClick={() => setResetTarget(null)}>Cancel</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
