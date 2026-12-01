import { useEffect, useState } from 'react'
import { CreditCard, Users, UserRound, Search, RefreshCw, Printer, ShieldOff } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { resolveMediaUrl } from '../../utils/api'

export default function IdCards() {
  const [type, setType]         = useState('student')
  const [search, setSearch]     = useState('')
  const [people, setPeople]     = useState([])
  const [selected, setSelected] = useState([])
  const [loading, setLoading]   = useState(true)
  const [busy, setBusy]         = useState(false)

  const key = p => p.entity_type + ':' + p.id

  const load = async () => {
    setLoading(true)
    try {
      const r = await api.get('/id-cards', { params: { type, search } })
      setPeople(r.data.people || [])
      setSelected([])
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load records.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [type, search])

  const toggle = k => setSelected(v => v.includes(k) ? v.filter(x => x !== k) : [...v, k])

  const issueSelected = async () => {
    setBusy(true)
    try {
      const items = selected.map(v => { const [entity_type, entity_id] = v.split(':'); return { entity_type, entity_id } })
      const r = await api.post('/id-cards/bulk-issue', { items })
      toast.success(r.data.issued + ' ID card(s) issued.')
      await load()
    } catch (e) {
      toast.error(e.response?.data?.error || 'Issue failed.')
    } finally { setBusy(false) }
  }

  const issueOne = async p => {
    setBusy(true)
    try {
      await api.post('/id-cards/issue', { entity_type: p.entity_type, entity_id: p.id })
      toast.success('Card issued.')
      await load()
    } catch (e) {
      toast.error(e.response?.data?.error || 'Issue failed.')
    } finally { setBusy(false) }
  }

  const downloadPdf = async () => {
    setBusy(true)
    try {
      const r = await api.get('/id-cards/print.pdf', { params: { ids: selected.join(',') }, responseType: 'blob' })
      const url = URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' }))
      const a = document.createElement('a'); a.href = url; a.download = 'pebbles-id-cards.pdf'; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1500)
    } catch (e) {
      toast.error('Could not download PDF.')
    } finally { setBusy(false) }
  }

  const revoke = async p => {
    if (!window.confirm('Revoke ' + p.first_name + ' ' + p.last_name + ' ID card?')) return
    setBusy(true)
    try {
      await api.post('/id-cards/revoke', { entity_type: p.entity_type, entity_id: p.id })
      toast.success('Card revoked.')
      await load()
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not revoke card.')
    } finally { setBusy(false) }
  }

  const statusBadge = p =>
    p.card_status === 'active'   ? <span className="badge badge-green">Active</span> :
    p.card_status === 'revoked'  ? <span className="badge badge-red">Revoked</span> :
                                   <span className="badge badge-gray">Not issued</span>

  const actionBtn = p =>
    p.card_status === 'active'
      ? <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => revoke(p)} style={{ whiteSpace: 'nowrap' }}>
          <ShieldOff size={14} /> Revoke
        </button>
      : <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => issueOne(p)} style={{ whiteSpace: 'nowrap' }}>
          <CreditCard size={14} /> Issue
        </button>

  const active = people.filter(p => p.card_status === 'active').length

  return (
    <div>
      {/* Header */}
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h1 className="page-title">ID Card Management</h1>
          <p className="page-subtitle">Issue and print portrait ID cards for Pebbles College students and staff.</p>
        </div>
        <button className="btn btn-secondary" onClick={load}><RefreshCw size={15} /> Refresh</button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
        <div className="card p-4"><div className="text-muted text-sm">Records</div><strong className="text-2xl">{people.length}</strong></div>
        <div className="card p-4"><div className="text-muted text-sm">Active cards</div><strong className="text-2xl">{active}</strong></div>
        <div className="card p-4"><div className="text-muted text-sm">Not issued</div><strong className="text-2xl">{people.length - active}</strong></div>
      </div>

      {/* Filters */}
      <div className="card mb-4">
        <div className="card-body" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className={type === 'student' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setType('student')}><Users size={15} /> Students</button>
            <button className={type === 'staff'   ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setType('staff')}><UserRound size={15} /> Staff</button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Search size={16} />
            <input className="form-control" placeholder="Search name or ID number" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
        </div>
      </div>

      {/* Bulk actions */}
      <div className="card">
        <div className="card-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <span className="card-title">{type === 'student' ? 'Student' : 'Staff'} cards</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-secondary btn-sm" disabled={!selected.length || busy} onClick={issueSelected} style={{ whiteSpace: 'nowrap' }}>
              <CreditCard size={14} /> Issue selected
            </button>
            <button className="btn btn-primary btn-sm" disabled={!selected.length || busy} onClick={downloadPdf} style={{ whiteSpace: 'nowrap' }}>
              <Printer size={14} /> Download PDF ({selected.length})
            </button>
          </div>
        </div>

        {/* ── Desktop table (hidden on small screens) ── */}
        <div className="hidden md:block">
          <div className="table-responsive">
            <table className="table">
              <thead>
                <tr>
                  <th><input type="checkbox" checked={people.length > 0 && selected.length === people.length} onChange={e => setSelected(e.target.checked ? people.map(key) : [])} /></th>
                  <th>Person</th>
                  <th style={{ whiteSpace: 'nowrap' }}>ID number</th>
                  <th style={{ whiteSpace: 'nowrap' }}>{type === 'student' ? 'Class' : 'Position'}</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {loading ? <tr><td colSpan="6">Loading…</td></tr>
                  : people.length === 0 ? <tr><td colSpan="6">No records found.</td></tr>
                  : people.map(p => (
                    <tr key={key(p)}>
                      <td><input type="checkbox" checked={selected.includes(key(p))} onChange={() => toggle(key(p))} /></td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          {p.photo_url
                            ? <img src={resolveMediaUrl(p.photo_url)} alt="" style={{ width: 34, height: 42, objectFit: 'cover', borderRadius: 5 }} />
                            : <UserRound size={20} />}
                          <strong style={{ whiteSpace: 'nowrap' }}>{p.first_name} {p.last_name}</strong>
                        </div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{p.card_number || '—'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{p.detail || '—'}</td>
                      <td>{statusBadge(p)}</td>
                      <td>{actionBtn(p)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* ── Mobile cards (shown only on small screens) ── */}
        <div className="md:hidden" style={{ padding: '8px 0' }}>
          {loading ? (
            <p style={{ padding: '16px', textAlign: 'center' }}>Loading…</p>
          ) : people.length === 0 ? (
            <p style={{ padding: '16px', textAlign: 'center' }}>No records found.</p>
          ) : people.map(p => (
            <div key={key(p)} style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '12px 16px', borderBottom: '1px solid var(--border-color, #e5e7eb)' }}>
              {/* Checkbox */}
              <input type="checkbox" checked={selected.includes(key(p))} onChange={() => toggle(key(p))} style={{ marginTop: 4, flexShrink: 0 }} />

              {/* Photo */}
              <div style={{ flexShrink: 0 }}>
                {p.photo_url
                  ? <img src={resolveMediaUrl(p.photo_url)} alt="" style={{ width: 42, height: 52, objectFit: 'cover', borderRadius: 6 }} />
                  : <div style={{ width: 42, height: 52, borderRadius: 6, background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><UserRound size={22} /></div>}
              </div>

              {/* Info */}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 2 }}>{p.first_name} {p.last_name}</div>
                <div style={{ fontSize: 13, color: '#64748b', marginBottom: 2 }}>{p.card_number || '—'}</div>
                <div style={{ fontSize: 13, color: '#64748b', marginBottom: 6 }}>{p.detail || '—'}</div>
                <div style={{ marginBottom: 8 }}>{statusBadge(p)}</div>
                {actionBtn(p)}
              </div>
            </div>
          ))}
        </div>

        <div className="card-body text-xs text-muted">
          Use existing student and staff numbers. Bulk PDF creates one portrait card per page. QR codes verify card status without exposing private records.
        </div>
      </div>
    </div>
  )
}
