import { useState, useEffect } from 'react'
import { UserCog, Plus, Pencil, Trash2, Check, X, Lock } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const PORTAL_OPTIONS = [
  { value: 'admin',     label: 'Admin portal (same access level as Principal)' },
  { value: 'teacher',  label: 'Teacher portal' },
  { value: 'librarian',label: 'Librarian portal' },
  { value: 'finance',  label: 'Finance portal' },
  { value: 'driver',   label: 'Driver portal' },
]

const PORTAL_LABELS = { admin: 'Admin', teacher: 'Teacher', librarian: 'Librarian', finance: 'Finance', driver: 'Driver', parent: 'Parent', student: 'Student' }

export default function Roles() {
  const [roles, setRoles] = useState([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ label: '', base_portal: 'admin' })
  const [submitting, setSubmitting] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [editLabel, setEditLabel] = useState('')
  const [deletingId, setDeletingId] = useState(null)

  useEffect(() => {
    api.get('/roles').then(r => setRoles(r.data)).catch(() => {}).finally(() => setLoading(false))
  }, [])

  const handleCreate = async (e) => {
    e.preventDefault()
    if (!form.label.trim()) return toast.error('Role name is required')
    setSubmitting(true)
    try {
      const res = await api.post('/roles', form)
      setRoles(prev => [...prev, res.data])
      setForm({ label: '', base_portal: 'admin' })
      setShowForm(false)
      toast.success(`Role "${res.data.label}" created`)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to create role')
    } finally {
      setSubmitting(false)
    }
  }

  const handleRename = async (id) => {
    if (!editLabel.trim()) return toast.error('Name cannot be empty')
    try {
      const res = await api.patch(`/roles/${id}`, { label: editLabel })
      setRoles(prev => prev.map(r => r.id === id ? res.data : r))
      setEditingId(null)
      toast.success('Role renamed')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to rename')
    }
  }

  const handleDelete = async (role) => {
    if (!window.confirm(`Delete "${role.label}"? Staff assigned to this role will lose portal access until reassigned.`)) return
    setDeletingId(role.id)
    try {
      await api.delete(`/roles/${role.id}`)
      setRoles(prev => prev.filter(r => r.id !== role.id))
      toast.success(`Role "${role.label}" deleted`)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to delete')
    } finally {
      setDeletingId(null)
    }
  }

  const systemRoles = roles.filter(r => r.is_system)
  const customRoles = roles.filter(r => !r.is_system)

  return (
    <div style={{ maxWidth: 700, margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
            <UserCog size={20} strokeWidth={2} style={{ color: 'var(--primary)' }} />
            <h1 style={{ fontSize: 20, fontWeight: 700, color: 'var(--ink)', margin: 0 }}>Manage Roles</h1>
          </div>
          <p style={{ color: 'var(--muted)', fontSize: 13, margin: 0 }}>
            Create custom roles and assign them to staff. Set module access on the Role Permissions page.
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowForm(true)} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Plus size={16} strokeWidth={2} />
          New Role
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleCreate} style={{ background: 'var(--surface-alt)', border: '1px solid var(--border)', borderRadius: 10, padding: '1.25rem', marginBottom: 24 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)', marginBottom: 14 }}>Create custom role</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
            <div>
              <label className="form-label">Role name *</label>
              <input
                className="form-control"
                placeholder="e.g. Bursar, Dean of Students"
                value={form.label}
                onChange={e => setForm({ ...form, label: e.target.value })}
                autoFocus
              />
            </div>
            <div>
              <label className="form-label">Base portal *</label>
              <select className="form-control" value={form.base_portal} onChange={e => setForm({ ...form, base_portal: e.target.value })}>
                {PORTAL_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
          </div>
          <p style={{ fontSize: 12, color: 'var(--muted)', margin: '0 0 14px' }}>
            The base portal determines which part of the app this role lands on. Then use Role Permissions to control exactly which modules they can see.
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Creating...' : 'Create role'}
            </button>
            <button type="button" className="btn btn-outline" onClick={() => setShowForm(false)}>Cancel</button>
          </div>
        </form>
      )}

      {loading ? (
        <div style={{ textAlign: 'center', padding: 60, color: 'var(--muted)' }}>Loading...</div>
      ) : (
        <>
          {customRoles.length > 0 && (
            <div style={{ marginBottom: 28 }}>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.08em', color: 'var(--muted)', marginBottom: 10 }}>Custom Roles</div>
              <div style={{ border: '1px solid var(--border)', borderRadius: 10, overflow: 'hidden' }}>
                {customRoles.map((role, i) => (
                  <div key={role.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', borderBottom: i < customRoles.length - 1 ? '1px solid var(--border)' : 'none', background: 'var(--surface)' }}>
                    {editingId === role.id ? (
                      <>
                        <input
                          className="form-control"
                          style={{ flex: 1, maxWidth: 260 }}
                          value={editLabel}
                          onChange={e => setEditLabel(e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter') handleRename(role.id); if (e.key === 'Escape') setEditingId(null) }}
                          autoFocus
                        />
                        <button onClick={() => handleRename(role.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--success)' }}><Check size={16} strokeWidth={2} /></button>
                        <button onClick={() => setEditingId(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)' }}><X size={16} strokeWidth={2} /></button>
                      </>
                    ) : (
                      <>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>{role.label}</div>
                          <div style={{ fontSize: 12, color: 'var(--muted)' }}>Base: {PORTAL_LABELS[role.base_portal] || role.base_portal} portal · slug: <code style={{ fontSize: 11 }}>{role.slug}</code></div>
                        </div>
                        <button onClick={() => { setEditingId(role.id); setEditLabel(role.label) }} title="Rename" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)', padding: '4px 6px' }}>
                          <Pencil size={15} strokeWidth={2} />
                        </button>
                        <button onClick={() => handleDelete(role)} disabled={deletingId === role.id} title="Delete" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--danger, #dc2626)', padding: '4px 6px' }}>
                          <Trash2 size={15} strokeWidth={2} />
                        </button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.08em', color: 'var(--muted)', marginBottom: 10 }}>System Roles</div>
            <div style={{ border: '1px solid var(--border)', borderRadius: 10, overflow: 'hidden' }}>
              {systemRoles.map((role, i) => (
                <div key={role.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', borderBottom: i < systemRoles.length - 1 ? '1px solid var(--border)' : 'none', background: 'var(--surface-alt)' }}>
                  <Lock size={14} strokeWidth={2} style={{ color: 'var(--muted)', flexShrink: 0 }} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--ink)' }}>{role.label}</div>
                    <div style={{ fontSize: 12, color: 'var(--muted)' }}>Base: {PORTAL_LABELS[role.base_portal] || role.base_portal} portal · slug: <code style={{ fontSize: 11 }}>{role.slug}</code></div>
                  </div>
                  <span style={{ fontSize: 11, color: 'var(--muted)', background: 'var(--border)', borderRadius: 4, padding: '2px 8px' }}>system</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
