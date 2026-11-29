import { useState, useEffect, useCallback } from 'react'
import { Plus, Pencil, X, Check, ChevronDown, AlertTriangle, Package, Wrench, ShoppingCart, Trash2, ArrowDownToLine, ArrowUpFromLine } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

// ── Helpers ──────────────────────────────────────────────────────────────────
const fmt = (n) => `K ${parseFloat(n || 0).toLocaleString()}`
const fmtDate = (d) => d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'

const PRIORITY_COLORS = { urgent: 'badge-red', high: 'badge-amber', normal: 'badge-blue', low: 'badge-gray' }
const STATUS_COLORS = { open: 'badge-red', in_progress: 'badge-amber', on_hold: 'badge-gray', resolved: 'badge-green', closed: 'badge-gray' }
const CONDITION_COLORS = { excellent: 'badge-green', good: 'badge-blue', fair: 'badge-amber', poor: 'badge-red', condemned: 'badge-gray' }
const MAINT_CATEGORIES = ['general','electrical','plumbing','it','grounds','furniture','hvac','other']
const ASSET_CATEGORIES = ['furniture','it','vehicle','equipment','appliance','grounds','other']
const STORE_CATEGORIES = ['stationery','cleaning','it','medical','kitchen','maintenance','other']
const UNITS = ['piece','box','ream','litre','kg','gram','metre','pair','set','roll','bottle','bag','carton']

const StatCard = ({ label, value, color }) => (
  <div className="stat-card">
    <div className="stat-label">{label}</div>
    <div className="stat-value" style={{ color: color || 'var(--ink)' }}>{value}</div>
  </div>
)

const Modal = ({ title, subtitle, onClose, children, wide }) => (
  <div style={{ position:'fixed', inset:0, zIndex:1000, display:'flex', alignItems:'center', justifyContent:'center', background:'rgba(0,0,0,.4)' }}
    onClick={e => e.target === e.currentTarget && onClose()}>
    <div style={{ background:'var(--card)', borderRadius:12, padding:28, width:'100%', maxWidth: wide ? 640 : 520, boxShadow:'0 20px 60px rgba(0,0,0,.25)', maxHeight:'90vh', overflowY:'auto' }}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:20 }}>
        <div>
          <div style={{ fontWeight:700, fontSize:15, color:'var(--ink)' }}>{title}</div>
          {subtitle && <div style={{ fontSize:12, color:'var(--muted)', marginTop:2 }}>{subtitle}</div>}
        </div>
        <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={16} strokeWidth={2} /></button>
      </div>
      {children}
    </div>
  </div>
)

// ── Main component ────────────────────────────────────────────────────────────
export default function Maintenance() {
  const [tab, setTab] = useState('maintenance')

  // ── Shared data ──
  const [staffList, setStaffList] = useState([])
  useEffect(() => {
    api.get('/staff').catch(() => null).then(r => r?.data?.staff && setStaffList(r.data.staff))
  }, [])

  const tabs = [
    { key: 'maintenance', label: 'Maintenance', icon: Wrench },
    { key: 'assets',      label: 'Assets',      icon: Package },
    { key: 'stores',      label: 'Stores',       icon: ShoppingCart },
  ]

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Maintenance & Logistics</h1>
        <p className="page-subtitle">Work orders, asset register and stores inventory</p>
      </div>

      <div className="flex gap-2 mb-4">
        {tabs.map(({ key, label, icon: Icon }) => (
          <button key={key} className={`btn btn-sm ${tab === key ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab(key)}>
            <Icon size={13} strokeWidth={2} /> {label}
          </button>
        ))}
      </div>

      {tab === 'maintenance' && <MaintenanceTab staffList={staffList} />}
      {tab === 'assets'      && <AssetsTab staffList={staffList} />}
      {tab === 'stores'      && <StoresTab />}
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════════════════
// TAB 1 — MAINTENANCE REQUESTS
// ══════════════════════════════════════════════════════════════════════════════
function MaintenanceTab({ staffList }) {
  const [requests, setRequests] = useState([])
  const [filter, setFilter] = useState('open,in_progress')
  const [showForm, setShowForm] = useState(false)
  const [editReq, setEditReq] = useState(null)
  const [saving, setSaving] = useState(false)

  const EMPTY = { title:'', description:'', location:'', category:'general', priority:'normal', assigned_to:'', contractor_name:'', contractor_phone:'', estimated_cost:'', notes:'' }
  const [form, setForm] = useState(EMPTY)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const load = useCallback(() => {
    const statuses = filter === 'all' ? '' : `?status=${filter.split(',')[0]}`
    api.get('/maintenance/requests').catch(() => null).then(r => r?.data && setRequests(r.data))
  }, [filter])

  useEffect(() => { load() }, [load])

  const filtered = filter === 'all' ? requests : requests.filter(r => filter.split(',').includes(r.status))

  const stats = {
    open: requests.filter(r => r.status === 'open').length,
    in_progress: requests.filter(r => r.status === 'in_progress').length,
    resolved: requests.filter(r => r.status === 'resolved').length,
    urgent: requests.filter(r => r.priority === 'urgent' && r.status !== 'resolved').length,
  }

  const openEdit = (req) => {
    setEditReq(req)
    setForm({
      title: req.title, description: req.description||'', location: req.location||'',
      category: req.category, priority: req.priority, status: req.status,
      assigned_to: req.assigned_to||'', contractor_name: req.contractor_name||'',
      contractor_phone: req.contractor_phone||'', estimated_cost: req.estimated_cost||'',
      actual_cost: req.actual_cost||'', notes: req.notes||'',
    })
  }

  const handleSubmit = async (e) => {
    e.preventDefault(); setSaving(true)
    try {
      if (editReq) {
        await api.put(`/maintenance/requests/${editReq.id}`, form)
        toast.success('Request updated'); setEditReq(null)
      } else {
        await api.post('/maintenance/requests', form)
        toast.success('Request logged'); setShowForm(false)
      }
      setForm(EMPTY); load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to save') }
    finally { setSaving(false) }
  }

  const quickStatus = async (req, status) => {
    try {
      await api.put(`/maintenance/requests/${req.id}`, { ...req, status })
      toast.success(`Marked ${status.replace('_',' ')}`)
      load()
    } catch { toast.error('Failed') }
  }

  const FormFields = () => (
    <>
      <div className="form-group">
        <label className="form-label">Title *</label>
        <input className="form-control" required value={form.title} onChange={e => set('title', e.target.value)} placeholder="e.g. Leaking roof in Block A" />
      </div>
      <div className="form-row">
        <div className="form-group">
          <label className="form-label">Location</label>
          <input className="form-control" value={form.location} onChange={e => set('location', e.target.value)} placeholder="e.g. Room 4B, Kitchen" />
        </div>
        <div className="form-group">
          <label className="form-label">Category</label>
          <select className="form-control" value={form.category} onChange={e => set('category', e.target.value)}>
            {MAINT_CATEGORIES.map(c => <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>)}
          </select>
        </div>
      </div>
      <div className="form-row">
        <div className="form-group">
          <label className="form-label">Priority</label>
          <select className="form-control" value={form.priority} onChange={e => set('priority', e.target.value)}>
            <option value="low">Low</option><option value="normal">Normal</option>
            <option value="high">High</option><option value="urgent">Urgent</option>
          </select>
        </div>
        {editReq && (
          <div className="form-group">
            <label className="form-label">Status</label>
            <select className="form-control" value={form.status} onChange={e => set('status', e.target.value)}>
              <option value="open">Open</option><option value="in_progress">In Progress</option>
              <option value="on_hold">On Hold</option><option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
          </div>
        )}
      </div>
      <div className="form-group">
        <label className="form-label">Description</label>
        <textarea className="form-control" rows={3} value={form.description} onChange={e => set('description', e.target.value)} placeholder="Describe the issue…" style={{ resize:'vertical' }} />
      </div>
      <div className="form-row">
        <div className="form-group">
          <label className="form-label">Assign To (Staff)</label>
          <select className="form-control" value={form.assigned_to} onChange={e => set('assigned_to', e.target.value)}>
            <option value="">— Unassigned —</option>
            {staffList.map(s => <option key={s.id} value={s.user_id}>{s.first_name} {s.last_name}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">Estimated Cost (ZMW)</label>
          <input className="form-control" type="number" min="0" step="0.01" value={form.estimated_cost} onChange={e => set('estimated_cost', e.target.value)} placeholder="0.00" />
        </div>
      </div>
      {editReq && (
        <div className="form-row">
          <div className="form-group">
            <label className="form-label">Contractor Name</label>
            <input className="form-control" value={form.contractor_name} onChange={e => set('contractor_name', e.target.value)} placeholder="External contractor" />
          </div>
          <div className="form-group">
            <label className="form-label">Actual Cost (ZMW)</label>
            <input className="form-control" type="number" min="0" step="0.01" value={form.actual_cost||''} onChange={e => set('actual_cost', e.target.value)} placeholder="0.00" />
          </div>
        </div>
      )}
      <div className="form-group">
        <label className="form-label">Notes</label>
        <textarea className="form-control" rows={2} value={form.notes} onChange={e => set('notes', e.target.value)} style={{ resize:'vertical' }} />
      </div>
      <div className="flex gap-2 mt-2">
        <button type="submit" className="btn btn-primary" disabled={saving}><Check size={14} strokeWidth={2.5} /> {saving ? 'Saving…' : editReq ? 'Save changes' : 'Log request'}</button>
        <button type="button" className="btn btn-ghost" onClick={() => { setShowForm(false); setEditReq(null); setForm(EMPTY) }}>Cancel</button>
      </div>
    </>
  )

  return (
    <>
      <div className="stat-grid mb-4">
        <StatCard label="Open" value={stats.open} color="var(--red)" />
        <StatCard label="In Progress" value={stats.in_progress} color="var(--amber)" />
        <StatCard label="Resolved" value={stats.resolved} color="var(--green)" />
        <StatCard label="Urgent" value={stats.urgent} color={stats.urgent > 0 ? 'var(--red)' : undefined} />
      </div>

      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Maintenance Requests</span>
          <div className="flex gap-2" style={{ marginLeft:'auto', flexWrap:'wrap' }}>
            {[['open,in_progress','Active'],['resolved,closed','Resolved'],['all','All']].map(([v,l]) => (
              <button key={v} className={`btn btn-sm ${filter === v ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setFilter(v)}>{l}</button>
            ))}
            <button className="btn btn-primary btn-sm" onClick={() => { setShowForm(!showForm); setEditReq(null); setForm(EMPTY) }}>
              <Plus size={13} strokeWidth={2.5} /> New Request
            </button>
          </div>
        </div>

        {showForm && !editReq && (
          <div className="card-body" style={{ borderBottom:'1px solid var(--border)' }}>
            <form onSubmit={handleSubmit}><FormFields /></form>
          </div>
        )}

        <div className="table-wrap">
          <table style={{ minWidth: 760 }}>
            <thead>
              <tr><th>Title</th><th>Location</th><th>Category</th><th>Priority</th><th>Status</th><th>Assigned To</th><th>Date</th><th></th></tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={8} style={{ textAlign:'center', padding:24, color:'var(--muted)' }}>No requests</td></tr>
              ) : filtered.map(r => (
                <tr key={r.id}>
                  <td style={{ fontWeight:600, color:'var(--ink)', maxWidth:200 }}>{r.title}</td>
                  <td style={{ fontSize:12, color:'var(--muted)' }}>{r.location || '—'}</td>
                  <td style={{ fontSize:12 }}>{r.category}</td>
                  <td><span className={`badge ${PRIORITY_COLORS[r.priority] || 'badge-gray'}`}>{r.priority}</span></td>
                  <td><span className={`badge ${STATUS_COLORS[r.status] || 'badge-gray'}`}>{r.status.replace('_',' ')}</span></td>
                  <td style={{ fontSize:12 }}>{r.assigned_to_name || '—'}</td>
                  <td style={{ fontSize:12, color:'var(--muted)' }}>{fmtDate(r.created_at)}</td>
                  <td>
                    <div className="flex gap-1">
                      <button className="btn btn-ghost btn-sm" onClick={() => openEdit(r)}><Pencil size={12} strokeWidth={2} /></button>
                      {r.status === 'open' && <button className="btn btn-ghost btn-sm" style={{ fontSize:11 }} onClick={() => quickStatus(r,'in_progress')}>Start</button>}
                      {r.status === 'in_progress' && <button className="btn btn-ghost btn-sm" style={{ fontSize:11, color:'var(--green)' }} onClick={() => quickStatus(r,'resolved')}>Resolve</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {editReq && (
        <Modal title="Edit Request" subtitle={editReq.title} onClose={() => { setEditReq(null); setForm(EMPTY) }}>
          <form onSubmit={handleSubmit}><FormFields /></form>
        </Modal>
      )}
    </>
  )
}

// ══════════════════════════════════════════════════════════════════════════════
// TAB 2 — ASSETS
// ══════════════════════════════════════════════════════════════════════════════
function AssetsTab({ staffList }) {
  const [assets, setAssets] = useState([])
  const [showForm, setShowForm] = useState(false)
  const [editAsset, setEditAsset] = useState(null)
  const [catFilter, setCatFilter] = useState('all')
  const [saving, setSaving] = useState(false)

  const EMPTY = { name:'', category:'furniture', description:'', serial_number:'', brand:'', model:'', location:'', assigned_to:'', condition:'good', purchase_date:'', purchase_price:'', supplier:'', warranty_expiry:'', notes:'' }
  const [form, setForm] = useState(EMPTY)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const load = () => api.get('/maintenance/assets').catch(() => null).then(r => r?.data && setAssets(r.data))
  useEffect(() => { load() }, [])

  const filtered = catFilter === 'all' ? assets : assets.filter(a => a.category === catFilter)

  const stats = {
    total: assets.length,
    active: assets.filter(a => a.is_active).length,
    condemned: assets.filter(a => a.condition === 'condemned').length,
    value: assets.reduce((s, a) => s + parseFloat(a.purchase_price || 0), 0),
  }

  const openEdit = (asset) => {
    setEditAsset(asset)
    setForm({
      name: asset.name, category: asset.category, description: asset.description||'',
      serial_number: asset.serial_number||'', brand: asset.brand||'', model: asset.model||'',
      location: asset.location||'', assigned_to: asset.assigned_to||'',
      condition: asset.condition, purchase_date: asset.purchase_date ? asset.purchase_date.slice(0,10) : '',
      purchase_price: asset.purchase_price||'', supplier: asset.supplier||'',
      warranty_expiry: asset.warranty_expiry ? asset.warranty_expiry.slice(0,10) : '',
      is_active: asset.is_active, notes: asset.notes||'',
    })
  }

  const handleSubmit = async (e) => {
    e.preventDefault(); setSaving(true)
    try {
      if (editAsset) { await api.put(`/maintenance/assets/${editAsset.id}`, form); toast.success('Asset updated'); setEditAsset(null) }
      else { await api.post('/maintenance/assets', form); toast.success('Asset added'); setShowForm(false) }
      setForm(EMPTY); load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const FormFields = () => (
    <>
      <div className="form-row">
        <div className="form-group">
          <label className="form-label">Name *</label>
          <input className="form-control" required value={form.name} onChange={e => set('name', e.target.value)} placeholder="e.g. HP EliteBook Laptop" />
        </div>
        <div className="form-group">
          <label className="form-label">Category</label>
          <select className="form-control" value={form.category} onChange={e => set('category', e.target.value)}>
            {ASSET_CATEGORIES.map(c => <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>)}
          </select>
        </div>
      </div>
      <div className="form-row">
        <div className="form-group"><label className="form-label">Brand</label><input className="form-control" value={form.brand} onChange={e => set('brand', e.target.value)} placeholder="e.g. HP, Dell, Samsung" /></div>
        <div className="form-group"><label className="form-label">Model</label><input className="form-control" value={form.model} onChange={e => set('model', e.target.value)} /></div>
      </div>
      <div className="form-row">
        <div className="form-group"><label className="form-label">Serial Number</label><input className="form-control" value={form.serial_number} onChange={e => set('serial_number', e.target.value)} /></div>
        <div className="form-group"><label className="form-label">Location</label><input className="form-control" value={form.location} onChange={e => set('location', e.target.value)} placeholder="e.g. Room 4B, Admin Block" /></div>
      </div>
      <div className="form-row">
        <div className="form-group">
          <label className="form-label">Condition</label>
          <select className="form-control" value={form.condition} onChange={e => set('condition', e.target.value)}>
            {['excellent','good','fair','poor','condemned'].map(c => <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">Assigned To</label>
          <select className="form-control" value={form.assigned_to} onChange={e => set('assigned_to', e.target.value)}>
            <option value="">— Unassigned —</option>
            {staffList.map(s => <option key={s.id} value={s.id}>{s.first_name} {s.last_name}</option>)}
          </select>
        </div>
      </div>
      <div className="form-row">
        <div className="form-group"><label className="form-label">Purchase Date</label><input className="form-control" type="date" value={form.purchase_date} onChange={e => set('purchase_date', e.target.value)} /></div>
        <div className="form-group"><label className="form-label">Purchase Price (ZMW)</label><input className="form-control" type="number" min="0" step="0.01" value={form.purchase_price} onChange={e => set('purchase_price', e.target.value)} placeholder="0.00" /></div>
      </div>
      <div className="form-row">
        <div className="form-group"><label className="form-label">Supplier</label><input className="form-control" value={form.supplier} onChange={e => set('supplier', e.target.value)} /></div>
        <div className="form-group"><label className="form-label">Warranty Expiry</label><input className="form-control" type="date" value={form.warranty_expiry} onChange={e => set('warranty_expiry', e.target.value)} /></div>
      </div>
      <div className="form-group"><label className="form-label">Notes</label><textarea className="form-control" rows={2} value={form.notes} onChange={e => set('notes', e.target.value)} style={{ resize:'vertical' }} /></div>
      {editAsset && (
        <div className="form-group">
          <label style={{ display:'flex', alignItems:'center', gap:8, cursor:'pointer', fontSize:13 }}>
            <input type="checkbox" checked={form.is_active !== false} onChange={e => set('is_active', e.target.checked)} />
            Asset is active
          </label>
        </div>
      )}
      <div className="flex gap-2 mt-2">
        <button type="submit" className="btn btn-primary" disabled={saving}><Check size={14} strokeWidth={2.5} /> {saving ? 'Saving…' : editAsset ? 'Save changes' : 'Add asset'}</button>
        <button type="button" className="btn btn-ghost" onClick={() => { setShowForm(false); setEditAsset(null); setForm(EMPTY) }}>Cancel</button>
      </div>
    </>
  )

  return (
    <>
      <div className="stat-grid mb-4">
        <StatCard label="Total Assets" value={stats.total} />
        <StatCard label="Active" value={stats.active} color="var(--green)" />
        <StatCard label="Condemned" value={stats.condemned} color={stats.condemned > 0 ? 'var(--red)' : undefined} />
        <StatCard label="Book Value" value={fmt(stats.value)} />
      </div>

      <div className="card mb-4">
        <div className="card-header" style={{ flexWrap:'wrap', gap:8 }}>
          <span className="card-title">Asset Register</span>
          <div className="flex gap-2" style={{ marginLeft:'auto', flexWrap:'wrap' }}>
            {['all', ...ASSET_CATEGORIES].map(c => (
              <button key={c} className={`btn btn-sm ${catFilter === c ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setCatFilter(c)} style={{ textTransform:'capitalize' }}>{c}</button>
            ))}
            <button className="btn btn-primary btn-sm" onClick={() => { setShowForm(!showForm); setEditAsset(null); setForm(EMPTY) }}>
              <Plus size={13} strokeWidth={2.5} /> Add Asset
            </button>
          </div>
        </div>

        {showForm && !editAsset && (
          <div className="card-body" style={{ borderBottom:'1px solid var(--border)' }}>
            <form onSubmit={handleSubmit}><FormFields /></form>
          </div>
        )}

        <div className="table-wrap">
          <table style={{ minWidth: 800 }}>
            <thead>
              <tr><th>Asset #</th><th>Name</th><th>Category</th><th>Location</th><th>Condition</th><th>Assigned To</th><th>Purchase Price</th><th>Warranty</th><th></th></tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={9} style={{ textAlign:'center', padding:24, color:'var(--muted)' }}>No assets</td></tr>
              ) : filtered.map(a => (
                <tr key={a.id} style={{ opacity: a.is_active ? 1 : 0.5 }}>
                  <td style={{ fontFamily:'monospace', fontSize:11, color:'var(--blue)' }}>{a.asset_number}</td>
                  <td style={{ fontWeight:600, color:'var(--ink)' }}>
                    {a.name}
                    {(a.brand || a.model) && <div style={{ fontSize:11, color:'var(--muted)', fontWeight:400 }}>{[a.brand, a.model].filter(Boolean).join(' · ')}</div>}
                  </td>
                  <td style={{ fontSize:12, textTransform:'capitalize' }}>{a.category}</td>
                  <td style={{ fontSize:12, color:'var(--muted)' }}>{a.location || '—'}</td>
                  <td><span className={`badge ${CONDITION_COLORS[a.condition] || 'badge-gray'}`}>{a.condition}</span></td>
                  <td style={{ fontSize:12 }}>{a.assigned_to_name || '—'}</td>
                  <td style={{ fontWeight:600 }}>{a.purchase_price ? fmt(a.purchase_price) : '—'}</td>
                  <td style={{ fontSize:12, color: a.warranty_expiry && new Date(a.warranty_expiry) < new Date() ? 'var(--red)' : 'var(--muted)' }}>
                    {fmtDate(a.warranty_expiry)}
                  </td>
                  <td><button className="btn btn-ghost btn-sm" onClick={() => openEdit(a)}><Pencil size={12} strokeWidth={2} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {editAsset && (
        <Modal title="Edit Asset" subtitle={`${editAsset.asset_number} · ${editAsset.name}`} onClose={() => { setEditAsset(null); setForm(EMPTY) }} wide>
          <form onSubmit={handleSubmit}><FormFields /></form>
        </Modal>
      )}
    </>
  )
}

// ══════════════════════════════════════════════════════════════════════════════
// TAB 3 — STORES
// ══════════════════════════════════════════════════════════════════════════════
function StoresTab() {
  const [sub, setSub] = useState('inventory')
  return (
    <>
      <div className="flex gap-2 mb-4">
        {[['inventory','Inventory'],['purchases','Purchase Requests']].map(([k,l]) => (
          <button key={k} className={`btn btn-sm ${sub === k ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setSub(k)}>{l}</button>
        ))}
      </div>
      {sub === 'inventory' && <InventorySection />}
      {sub === 'purchases' && <PurchaseRequestsSection />}
    </>
  )
}

function InventorySection() {
  const [items, setItems] = useState([])
  const [txns, setTxns] = useState([])
  const [showAddItem, setShowAddItem] = useState(false)
  const [editItem, setEditItem] = useState(null)
  const [txModal, setTxModal] = useState(null) // { item, type: 'in'|'out' }
  const [saving, setSaving] = useState(false)
  const [catFilter, setCatFilter] = useState('all')

  const EMPTY_ITEM = { name:'', category:'stationery', unit:'piece', quantity_in_stock:'0', reorder_level:'0', unit_cost:'0', location:'', notes:'' }
  const [itemForm, setItemForm] = useState(EMPTY_ITEM)
  const setI = (k, v) => setItemForm(f => ({ ...f, [k]: v }))

  const EMPTY_TX = { item_id:'', type:'in', quantity:'', reference:'', notes:'', issued_to:'' }
  const [txForm, setTxForm] = useState(EMPTY_TX)
  const setT = (k, v) => setTxForm(f => ({ ...f, [k]: v }))

  const load = () => {
    api.get('/maintenance/store/items').catch(() => null).then(r => r?.data && setItems(r.data))
    api.get('/maintenance/store/transactions').catch(() => null).then(r => r?.data && setTxns(r.data))
  }
  useEffect(() => { load() }, [])

  const filtered = catFilter === 'all' ? items : items.filter(i => i.category === catFilter)
  const lowStock = items.filter(i => parseFloat(i.quantity_in_stock) <= parseFloat(i.reorder_level) && parseFloat(i.reorder_level) > 0)
  const totalValue = items.reduce((s, i) => s + parseFloat(i.quantity_in_stock) * parseFloat(i.unit_cost), 0)

  const handleSaveItem = async (e) => {
    e.preventDefault(); setSaving(true)
    try {
      if (editItem) { await api.put(`/maintenance/store/items/${editItem.id}`, itemForm); toast.success('Item updated'); setEditItem(null) }
      else { await api.post('/maintenance/store/items', itemForm); toast.success('Item added'); setShowAddItem(false) }
      setItemForm(EMPTY_ITEM); load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const openTx = (item, type) => {
    setTxModal({ item, type })
    setTxForm({ ...EMPTY_TX, item_id: item.id, type })
  }

  const handleTx = async (e) => {
    e.preventDefault(); setSaving(true)
    try {
      await api.post('/maintenance/store/transactions', txForm)
      toast.success(txModal.type === 'in' ? 'Stock added' : 'Stock issued')
      setTxModal(null); setTxForm(EMPTY_TX); load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const ItemFormFields = ({ item }) => (
    <>
      <div className="form-row">
        <div className="form-group">
          <label className="form-label">Item Name *</label>
          <input className="form-control" required value={itemForm.name} onChange={e => setI('name', e.target.value)} placeholder="e.g. A4 Printing Paper" />
        </div>
        <div className="form-group">
          <label className="form-label">Category</label>
          <select className="form-control" value={itemForm.category} onChange={e => setI('category', e.target.value)}>
            {STORE_CATEGORIES.map(c => <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>)}
          </select>
        </div>
      </div>
      <div className="form-row">
        <div className="form-group">
          <label className="form-label">Unit</label>
          <input className="form-control" list="unit-list" value={itemForm.unit} onChange={e => setI('unit', e.target.value)} />
          <datalist id="unit-list">{UNITS.map(u => <option key={u} value={u} />)}</datalist>
        </div>
        <div className="form-group">
          <label className="form-label">Unit Cost (ZMW)</label>
          <input className="form-control" type="number" min="0" step="0.01" value={itemForm.unit_cost} onChange={e => setI('unit_cost', e.target.value)} />
        </div>
      </div>
      <div className="form-row">
        {!item && (
          <div className="form-group">
            <label className="form-label">Opening Stock</label>
            <input className="form-control" type="number" min="0" step="0.01" value={itemForm.quantity_in_stock} onChange={e => setI('quantity_in_stock', e.target.value)} />
          </div>
        )}
        <div className="form-group">
          <label className="form-label">Reorder Level <span style={{ color:'var(--muted)', fontWeight:400 }}>(alert below this)</span></label>
          <input className="form-control" type="number" min="0" step="0.01" value={itemForm.reorder_level} onChange={e => setI('reorder_level', e.target.value)} />
        </div>
        <div className="form-group">
          <label className="form-label">Store Location</label>
          <input className="form-control" value={itemForm.location} onChange={e => setI('location', e.target.value)} placeholder="e.g. Store Room A" />
        </div>
      </div>
      <div className="form-group"><label className="form-label">Notes</label><textarea className="form-control" rows={2} value={itemForm.notes} onChange={e => setI('notes', e.target.value)} style={{ resize:'vertical' }} /></div>
      <div className="flex gap-2 mt-2">
        <button type="submit" className="btn btn-primary" disabled={saving}><Check size={14} strokeWidth={2.5} /> {saving ? 'Saving…' : item ? 'Save changes' : 'Add item'}</button>
        <button type="button" className="btn btn-ghost" onClick={() => { setShowAddItem(false); setEditItem(null); setItemForm(EMPTY_ITEM) }}>Cancel</button>
      </div>
    </>
  )

  return (
    <>
      {lowStock.length > 0 && (
        <div style={{ display:'flex', alignItems:'center', gap:10, padding:'10px 16px', background:'var(--amber-l, #FFFBEB)', border:'1px solid var(--amber, #F59E0B)', borderRadius:8, marginBottom:16, fontSize:13, color:'var(--amber, #92400E)' }}>
          <AlertTriangle size={16} strokeWidth={2} />
          <strong>{lowStock.length} item{lowStock.length !== 1 ? 's' : ''} below reorder level:</strong>
          {lowStock.map(i => i.name).join(', ')}
        </div>
      )}

      <div className="stat-grid mb-4">
        <StatCard label="Total Items" value={items.length} />
        <StatCard label="Low Stock" value={lowStock.length} color={lowStock.length > 0 ? 'var(--red)' : undefined} />
        <StatCard label="Inventory Value" value={fmt(totalValue)} />
      </div>

      <div className="card mb-4">
        <div className="card-header" style={{ flexWrap:'wrap', gap:8 }}>
          <span className="card-title">Stock Inventory</span>
          <div className="flex gap-2" style={{ marginLeft:'auto', flexWrap:'wrap' }}>
            {['all', ...STORE_CATEGORIES].map(c => (
              <button key={c} className={`btn btn-sm ${catFilter === c ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setCatFilter(c)} style={{ textTransform:'capitalize' }}>{c}</button>
            ))}
            <button className="btn btn-primary btn-sm" onClick={() => { setShowAddItem(!showAddItem); setEditItem(null); setItemForm(EMPTY_ITEM) }}>
              <Plus size={13} strokeWidth={2.5} /> Add Item
            </button>
          </div>
        </div>

        {showAddItem && !editItem && (
          <div className="card-body" style={{ borderBottom:'1px solid var(--border)' }}>
            <form onSubmit={handleSaveItem}><ItemFormFields item={null} /></form>
          </div>
        )}

        <div className="table-wrap">
          <table style={{ minWidth: 720 }}>
            <thead>
              <tr><th>Code</th><th>Item</th><th>Category</th><th>In Stock</th><th>Reorder At</th><th>Unit Cost</th><th>Value</th><th></th></tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={8} style={{ textAlign:'center', padding:24, color:'var(--muted)' }}>No items</td></tr>
              ) : filtered.map(i => {
                const isLow = parseFloat(i.reorder_level) > 0 && parseFloat(i.quantity_in_stock) <= parseFloat(i.reorder_level)
                const val = parseFloat(i.quantity_in_stock) * parseFloat(i.unit_cost)
                return (
                  <tr key={i.id}>
                    <td style={{ fontFamily:'monospace', fontSize:11, color:'var(--blue)' }}>{i.item_code}</td>
                    <td style={{ fontWeight:600, color:'var(--ink)' }}>
                      {i.name}
                      {i.location && <div style={{ fontSize:11, color:'var(--muted)', fontWeight:400 }}>{i.location}</div>}
                    </td>
                    <td style={{ fontSize:12, textTransform:'capitalize' }}>{i.category}</td>
                    <td>
                      <span style={{ fontWeight:700, color: isLow ? 'var(--red)' : 'var(--ink)' }}>
                        {parseFloat(i.quantity_in_stock).toLocaleString()} {i.unit}
                      </span>
                      {isLow && <span className="badge badge-red" style={{ marginLeft:6, fontSize:10 }}>Low</span>}
                    </td>
                    <td style={{ fontSize:12, color:'var(--muted)' }}>{parseFloat(i.reorder_level).toLocaleString()} {i.unit}</td>
                    <td style={{ fontSize:12 }}>K {parseFloat(i.unit_cost).toLocaleString()}</td>
                    <td style={{ fontWeight:600 }}>K {val.toLocaleString()}</td>
                    <td>
                      <div className="flex gap-1">
                        <button className="btn btn-ghost btn-sm" title="Stock In" onClick={() => openTx(i,'in')}><ArrowDownToLine size={12} strokeWidth={2} /></button>
                        <button className="btn btn-ghost btn-sm" title="Stock Out / Issue" onClick={() => openTx(i,'out')}><ArrowUpFromLine size={12} strokeWidth={2} /></button>
                        <button className="btn btn-ghost btn-sm" onClick={() => { setEditItem(i); setItemForm({ name:i.name, category:i.category, unit:i.unit, reorder_level:i.reorder_level, unit_cost:i.unit_cost, location:i.location||'', notes:i.notes||'' }) }}><Pencil size={12} strokeWidth={2} /></button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recent transactions */}
      <div className="card mb-4">
        <div className="card-header"><span className="card-title">Recent Transactions</span></div>
        <div className="table-wrap">
          <table style={{ minWidth: 600 }}>
            <thead><tr><th>Date</th><th>Item</th><th>Type</th><th>Qty</th><th>Issued To / Ref</th><th>By</th></tr></thead>
            <tbody>
              {txns.slice(0,30).length === 0 ? (
                <tr><td colSpan={6} style={{ textAlign:'center', padding:24, color:'var(--muted)' }}>No transactions</td></tr>
              ) : txns.slice(0,30).map(t => (
                <tr key={t.id}>
                  <td style={{ fontSize:12, color:'var(--muted)' }}>{fmtDate(t.created_at)}</td>
                  <td style={{ fontWeight:600, color:'var(--ink)' }}>{t.item_name}</td>
                  <td>
                    <span className={`badge ${t.type === 'in' ? 'badge-green' : 'badge-amber'}`}>
                      {t.type === 'in' ? '▼ Stock In' : '▲ Issued'}
                    </span>
                  </td>
                  <td style={{ fontWeight:700 }}>{parseFloat(t.quantity).toLocaleString()} {t.unit}</td>
                  <td style={{ fontSize:12, color:'var(--muted)' }}>{t.issued_to || t.reference || '—'}</td>
                  <td style={{ fontSize:12, color:'var(--muted)' }}>{t.recorded_by_name || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit item modal */}
      {editItem && (
        <Modal title="Edit Item" subtitle={editItem.name} onClose={() => { setEditItem(null); setItemForm(EMPTY_ITEM) }}>
          <form onSubmit={handleSaveItem}><ItemFormFields item={editItem} /></form>
        </Modal>
      )}

      {/* Stock in/out modal */}
      {txModal && (
        <Modal
          title={txModal.type === 'in' ? 'Stock In' : 'Issue / Stock Out'}
          subtitle={txModal.item.name + ` · Current stock: ${parseFloat(txModal.item.quantity_in_stock).toLocaleString()} ${txModal.item.unit}`}
          onClose={() => { setTxModal(null); setTxForm(EMPTY_TX) }}>
          <form onSubmit={handleTx}>
            <div className="form-group">
              <label className="form-label">Quantity ({txModal.item.unit}) *</label>
              <input className="form-control" type="number" required min="0.01" step="0.01" value={txForm.quantity} onChange={e => setT('quantity', e.target.value)} autoFocus />
            </div>
            {txModal.type === 'out' && (
              <div className="form-group">
                <label className="form-label">Issued To</label>
                <input className="form-control" value={txForm.issued_to} onChange={e => setT('issued_to', e.target.value)} placeholder="Staff name or department" />
              </div>
            )}
            <div className="form-group">
              <label className="form-label">Reference</label>
              <input className="form-control" value={txForm.reference} onChange={e => setT('reference', e.target.value)} placeholder="PO number, delivery note, etc." />
            </div>
            <div className="form-group">
              <label className="form-label">Notes</label>
              <textarea className="form-control" rows={2} value={txForm.notes} onChange={e => setT('notes', e.target.value)} style={{ resize:'vertical' }} />
            </div>
            <div className="flex gap-2 mt-2">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {txModal.type === 'in' ? <ArrowDownToLine size={14} strokeWidth={2} /> : <ArrowUpFromLine size={14} strokeWidth={2} />}
                {saving ? 'Saving…' : txModal.type === 'in' ? 'Add Stock' : 'Issue Stock'}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => { setTxModal(null); setTxForm(EMPTY_TX) }}>Cancel</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}

function PurchaseRequestsSection() {
  const [requests, setRequests] = useState([])
  const [showForm, setShowForm] = useState(false)
  const [saving, setSaving] = useState(false)
  const [expandedId, setExpandedId] = useState(null)

  const EMPTY_PR = { title:'', department:'', notes:'', items:[{ description:'', quantity:'1', unit:'piece', estimated_unit_cost:'' }] }
  const [form, setForm] = useState(EMPTY_PR)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const setItem = (idx, k, v) => setForm(f => ({ ...f, items: f.items.map((it,i) => i===idx ? {...it,[k]:v} : it) }))
  const addItem = () => setForm(f => ({ ...f, items: [...f.items, { description:'', quantity:'1', unit:'piece', estimated_unit_cost:'' }] }))
  const removeItem = (idx) => setForm(f => ({ ...f, items: f.items.filter((_,i) => i!==idx) }))
  const prTotal = form.items.reduce((s,i) => s + (parseFloat(i.estimated_unit_cost)||0)*(parseFloat(i.quantity)||1), 0)

  const load = () => api.get('/maintenance/purchase-requests').catch(() => null).then(r => r?.data && setRequests(r.data))
  useEffect(() => { load() }, [])

  const handleSubmit = async (e) => {
    e.preventDefault(); setSaving(true)
    try {
      await api.post('/maintenance/purchase-requests', form)
      toast.success('Purchase request submitted')
      setShowForm(false); setForm(EMPTY_PR); load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed') }
    finally { setSaving(false) }
  }

  const handleStatus = async (id, status) => {
    try {
      await api.patch(`/maintenance/purchase-requests/${id}/status`, { status })
      toast.success(`Request ${status}`)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed') }
  }

  const PR_STATUS_COLORS = { pending:'badge-amber', approved:'badge-green', rejected:'badge-red', ordered:'badge-blue', received:'badge-green' }

  return (
    <>
      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Purchase Requests</span>
          <button className="btn btn-primary btn-sm" onClick={() => setShowForm(!showForm)}>
            <Plus size={13} strokeWidth={2.5} /> New Request
          </button>
        </div>

        {showForm && (
          <div className="card-body" style={{ borderBottom:'1px solid var(--border)' }}>
            <form onSubmit={handleSubmit}>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Request Title *</label>
                  <input className="form-control" required value={form.title} onChange={e => set('title', e.target.value)} placeholder="e.g. Term 2 Stationery" />
                </div>
                <div className="form-group">
                  <label className="form-label">Department</label>
                  <input className="form-control" value={form.department} onChange={e => set('department', e.target.value)} placeholder="e.g. Administration" />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">Items *</label>
                {form.items.map((item, idx) => (
                  <div key={idx} style={{ display:'flex', gap:6, alignItems:'center', marginBottom:6, flexWrap:'wrap' }}>
                    <input className="form-control" required placeholder="Description" value={item.description} onChange={e => setItem(idx,'description',e.target.value)} style={{ flex:3, minWidth:120 }} />
                    <input className="form-control" type="number" min="0.01" step="0.01" placeholder="Qty" value={item.quantity} onChange={e => setItem(idx,'quantity',e.target.value)} style={{ width:70 }} />
                    <input className="form-control" list="unit-list2" placeholder="Unit" value={item.unit} onChange={e => setItem(idx,'unit',e.target.value)} style={{ width:80 }} />
                    <datalist id="unit-list2">{UNITS.map(u => <option key={u} value={u} />)}</datalist>
                    <input className="form-control" type="number" min="0" step="0.01" placeholder="Unit cost" value={item.estimated_unit_cost} onChange={e => setItem(idx,'estimated_unit_cost',e.target.value)} style={{ width:100 }} />
                    {form.items.length > 1 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeItem(idx)}><Trash2 size={13} strokeWidth={2} /></button>}
                  </div>
                ))}
                <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginTop:4 }}>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={addItem}><Plus size={13} strokeWidth={2.5} /> Add item</button>
                  {prTotal > 0 && <span style={{ fontSize:13, fontWeight:700, color:'var(--ink)' }}>Est. Total: K {prTotal.toLocaleString()}</span>}
                </div>
              </div>

              <div className="form-group"><label className="form-label">Notes</label><textarea className="form-control" rows={2} value={form.notes} onChange={e => set('notes', e.target.value)} style={{ resize:'vertical' }} /></div>

              <div className="flex gap-2 mt-2">
                <button type="submit" className="btn btn-primary" disabled={saving}><Check size={14} strokeWidth={2.5} /> {saving ? 'Submitting…' : 'Submit request'}</button>
                <button type="button" className="btn btn-ghost" onClick={() => { setShowForm(false); setForm(EMPTY_PR) }}>Cancel</button>
              </div>
            </form>
          </div>
        )}

        <div className="table-wrap">
          <table style={{ minWidth: 640 }}>
            <thead><tr><th>Title</th><th>Department</th><th>Items</th><th>Est. Total</th><th>Requested By</th><th>Date</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {requests.length === 0 ? (
                <tr><td colSpan={8} style={{ textAlign:'center', padding:24, color:'var(--muted)' }}>No purchase requests</td></tr>
              ) : requests.map(pr => (
                <>
                  <tr key={pr.id} style={{ cursor:'pointer' }} onClick={() => setExpandedId(expandedId === pr.id ? null : pr.id)}>
                    <td style={{ fontWeight:600, color:'var(--ink)' }}>{pr.title}</td>
                    <td style={{ fontSize:12, color:'var(--muted)' }}>{pr.department || '—'}</td>
                    <td style={{ fontSize:12 }}>{(pr.items||[]).length} item{(pr.items||[]).length !== 1 ? 's' : ''}</td>
                    <td style={{ fontWeight:700 }}>{pr.total_estimated ? fmt(pr.total_estimated) : '—'}</td>
                    <td style={{ fontSize:12 }}>{pr.requested_by_name || '—'}</td>
                    <td style={{ fontSize:12, color:'var(--muted)' }}>{fmtDate(pr.created_at)}</td>
                    <td><span className={`badge ${PR_STATUS_COLORS[pr.status] || 'badge-gray'}`}>{pr.status}</span></td>
                    <td>
                      <div className="flex gap-1">
                        {pr.status === 'pending' && <>
                          <button className="btn btn-ghost btn-sm" style={{ color:'var(--green)', fontSize:11 }} onClick={e => { e.stopPropagation(); handleStatus(pr.id,'approved') }}>Approve</button>
                          <button className="btn btn-ghost btn-sm" style={{ color:'var(--red)', fontSize:11 }} onClick={e => { e.stopPropagation(); handleStatus(pr.id,'rejected') }}>Reject</button>
                        </>}
                        {pr.status === 'approved' && <button className="btn btn-ghost btn-sm" style={{ fontSize:11 }} onClick={e => { e.stopPropagation(); handleStatus(pr.id,'ordered') }}>Mark Ordered</button>}
                        {pr.status === 'ordered' && <button className="btn btn-ghost btn-sm" style={{ fontSize:11 }} onClick={e => { e.stopPropagation(); handleStatus(pr.id,'received') }}>Mark Received</button>}
                      </div>
                    </td>
                  </tr>
                  {expandedId === pr.id && (pr.items||[]).length > 0 && (
                    <tr key={`${pr.id}-items`}>
                      <td colSpan={8} style={{ padding:0 }}>
                        <div style={{ background:'var(--bg)', padding:'12px 20px', borderBottom:'1px solid var(--border)' }}>
                          <div className="table-wrap maintenance-expanded-table"><table style={{ width:'100%', fontSize:13 }}>
                            <thead><tr style={{ color:'var(--muted)' }}><th style={{ textAlign:'left', padding:'4px 8px' }}>Description</th><th style={{ textAlign:'right', padding:'4px 8px' }}>Qty</th><th style={{ textAlign:'left', padding:'4px 8px' }}>Unit</th><th style={{ textAlign:'right', padding:'4px 8px' }}>Unit Cost</th><th style={{ textAlign:'right', padding:'4px 8px' }}>Subtotal</th></tr></thead>
                            <tbody>
                              {(pr.items||[]).map(it => (
                                <tr key={it.id}>
                                  <td style={{ padding:'4px 8px' }}>{it.description}</td>
                                  <td style={{ padding:'4px 8px', textAlign:'right' }}>{it.quantity}</td>
                                  <td style={{ padding:'4px 8px', color:'var(--muted)' }}>{it.unit}</td>
                                  <td style={{ padding:'4px 8px', textAlign:'right' }}>{it.estimated_unit_cost ? fmt(it.estimated_unit_cost) : '—'}</td>
                                  <td style={{ padding:'4px 8px', textAlign:'right', fontWeight:600 }}>{it.estimated_unit_cost ? fmt(parseFloat(it.estimated_unit_cost)*parseFloat(it.quantity)) : '—'}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table></div>
                          {pr.notes && <div style={{ marginTop:8, fontSize:12, color:'var(--muted)' }}>Notes: {pr.notes}</div>}
                        </div>
                      </td>
                    </tr>
                  )}
                </>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  )
}
