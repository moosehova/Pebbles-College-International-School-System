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

  const active = people.filter(p => p.card_status === 'active').length

  const statusColor = s => s === 'active' ? '#16a34a' : s === 'revoked' ? '#dc2626' : '#64748b'
  const statusLabel = s => s === 'active' ? 'Active' : s === 'revoked' ? 'Revoked' : 'Not issued'
  const statusBg    = s => s === 'active' ? '#dcfce7' : s === 'revoked' ? '#fee2e2' : '#f1f5f9'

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
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 16 }}>
        <div className="card" style={{ padding: 16 }}>
          <div style={{ fontSize: 12, color: '#64748b' }}>Records</div>
          <strong style={{ fontSize: 22 }}>{people.length}</strong>
        </div>
        <div className="card" style={{ padding: 16 }}>
          <div style={{ fontSize: 12, color: '#64748b' }}>Active</div>
          <strong style={{ fontSize: 22 }}>{active}</strong>
        </div>
        <div className="card" style={{ padding: 16 }}>
          <div style={{ fontSize: 12, color: '#64748b' }}>Not issued</div>
          <strong style={{ fontSize: 22 }}>{people.length - active}</strong>
        </div>
      </div>

      {/* Filters */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-body" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className={type === 'student' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setType('student')}><Users size={15} /> Students</button>
            <button className={type === 'staff'   ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setType('staff')}><UserRound size={15} /> Staff</button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 160 }}>
            <Search size={16} style={{ flexShrink: 0 }} />
            <input className="form-control" placeholder="Search name or ID" value={search} onChange={e => setSearch(e.target.value)} style={{ flex: 1 }} />
          </div>
        </div>
      </div>

      {/* List */}
      <div className="card">
        {/* Toolbar */}
        <div className="card-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              type="checkbox"
              checked={people.length > 0 && selected.length === people.length}
              onChange={e => setSelected(e.target.checked ? people.map(key) : [])}
            />
            <span className="card-title" style={{ margin: 0 }}>{type === 'student' ? 'Student' : 'Staff'} cards</span>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-secondary btn-sm" disabled={!selected.length || busy} onClick={issueSelected} style={{ whiteSpace: 'nowrap' }}>
              <CreditCard size={14} /> Issue selected
            </button>
            <button className="btn btn-primary btn-sm" disabled={!selected.length || busy} onClick={downloadPdf} style={{ whiteSpace: 'nowrap' }}>
              <Printer size={14} /> Download PDF ({selected.length})
            </button>
          </div>
        </div>

        {/* Records */}
        {loading ? (
          <div style={{ padding: 24, textAlign: 'center', color: '#64748b' }}>Loading…</div>
        ) : people.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center', color: '#64748b' }}>No records found.</div>
        ) : people.map(p => (
          <div key={key(p)} style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '10px 16px',
            borderTop: '1px solid #f1f5f9',
          }}>
            {/* Checkbox */}
            <input type="checkbox" checked={selected.includes(key(p))} onChange={() => toggle(key(p))} style={{ flexShrink: 0 }} />

            {/* Photo */}
            <div style={{ flexShrink: 0 }}>
              {p.photo_url
                ? <img src={resolveMediaUrl(p.photo_url)} alt="" style={{ width: 38, height: 46, objectFit: 'cover', borderRadius: 6 }} />
                : <div style={{ width: 38, height: 46, borderRadius: 6, background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <UserRound size={20} color="#94a3b8" />
                  </div>}
            </div>

            {/* Name + detail */}
            <div style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
              <div style={{ fontWeight: 600, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {p.first_name} {p.last_name}
              </div>
              <div style={{ fontSize: 12, color: '#64748b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {p.card_number || '—'}{p.detail ? ' · ' + p.detail : ''}
              </div>
            </div>

            {/* Status pill */}
            <div style={{
              flexShrink: 0,
              fontSize: 11,
              fontWeight: 600,
              padding: '3px 8px',
              borderRadius: 20,
              background: statusBg(p.card_status),
              color: statusColor(p.card_status),
              whiteSpace: 'nowrap',
            }}>
              {statusLabel(p.card_status)}
            </div>

            {/* Action */}
            <div style={{ flexShrink: 0 }}>
              {p.card_status === 'active'
                ? <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => revoke(p)} style={{ whiteSpace: 'nowrap' }}>
                    <ShieldOff size={14} /> Revoke
                  </button>
                : <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => issueOne(p)} style={{ whiteSpace: 'nowrap' }}>
                    <CreditCard size={14} /> Issue
                  </button>}
            </div>
          </div>
        ))}

        <div style={{ padding: '10px 16px', fontSize: 12, color: '#94a3b8', borderTop: '1px solid #f1f5f9' }}>
          Bulk PDF creates one portrait card per page. QR codes verify card status.
        </div>
      </div>
    </div>
  )
}
