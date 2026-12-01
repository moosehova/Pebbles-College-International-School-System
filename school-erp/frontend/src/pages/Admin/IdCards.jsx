import { useEffect, useState, useRef, useCallback } from 'react'
import {
  CreditCard, Users, UserRound, Search, RefreshCw, Printer,
  ShieldOff, Eye, Download, MoreVertical, SlidersHorizontal, X,
  CheckSquare, Square
} from 'lucide-react'
import toast from 'react-hot-toast'
import api, { resolveMediaUrl } from '../../utils/api'

// ── Helpers ───────────────────────────────────────────────────────────────────

function statusBadge(s) {
  if (s === 'active')  return { label: 'Active card',  bg: '#dcfce7', color: '#16a34a', border: '#86efac' }
  if (s === 'revoked') return { label: 'Revoked',      bg: '#fee2e2', color: '#dc2626', border: '#fca5a5' }
  return                      { label: 'Not issued',   bg: '#f1f5f9', color: '#64748b', border: '#cbd5e1' }
}

function statusText(s) {
  if (s === 'active')  return { label: 'Issued',     color: '#16a34a' }
  if (s === 'revoked') return { label: 'Revoked',    color: '#dc2626' }
  return                      { label: 'Not issued', color: '#94a3b8' }
}

function issuedYear(p) {
  return p.issued_at ? new Date(p.issued_at).getFullYear() : new Date().getFullYear()
}

// Mobile-only action button
function ActionBtn({ icon, label, onClick, disabled }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        display: 'flex', alignItems: 'center', gap: 5,
        fontSize: 12, fontWeight: 500, padding: '6px 12px',
        border: '1px solid #e2e8f0', borderRadius: 8,
        background: '#fff', color: '#374151',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.6 : 1, whiteSpace: 'nowrap',
      }}
    >
      {icon} {label}
    </button>
  )
}

// Desktop table icon-only action button
function TblBtn({ icon, title, onClick, disabled, danger }) {
  const [hov, setHov] = useState(false)
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        width: 30, height: 30, borderRadius: 7, border: 'none',
        background: hov ? (danger ? '#fee2e2' : '#f1f5f9') : 'transparent',
        color: danger ? '#dc2626' : '#475569',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        transition: 'background 0.12s',
      }}
    >
      {icon}
    </button>
  )
}

function DropItem({ icon, label, onClick, danger }) {
  const [hov, setHov] = useState(false)
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        width: '100%', display: 'flex', alignItems: 'center', gap: 8,
        fontSize: 13, padding: '8px 12px', border: 'none', borderRadius: 7,
        background: hov ? (danger ? '#fff5f5' : '#f8fafc') : 'none',
        cursor: 'pointer', color: danger ? '#dc2626' : '#1e293b', textAlign: 'left',
      }}
    >
      {icon} {label}
    </button>
  )
}

// ── Main component ────────────────────────────────────────────────────────────

export default function IdCards() {
  const [type, setType]             = useState('student')
  const [search, setSearch]         = useState('')
  const [people, setPeople]         = useState([])
  const [selected, setSelected]     = useState([])
  const [loading, setLoading]       = useState(true)
  const [busy, setBusy]             = useState(false)
  const [filterStatus, setFilter]   = useState('all')
  const [showFilter, setShowFilter] = useState(false)
  const [openMenu, setOpenMenu]     = useState(null)
  const [isMobile, setIsMobile]     = useState(() => window.innerWidth < 768)
  const menuRefs = useRef({})

  useEffect(() => {
    const h = () => setIsMobile(window.innerWidth < 768)
    window.addEventListener('resize', h)
    return () => window.removeEventListener('resize', h)
  }, [])

  const key = p => p.entity_type + ':' + p.id

  const load = useCallback(async () => {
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
  }, [type, search])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    const handler = e => {
      if (!openMenu) return
      const ref = menuRefs.current[openMenu]
      if (ref && !ref.contains(e.target)) setOpenMenu(null)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [openMenu])

  const toggle = k => setSelected(v => v.includes(k) ? v.filter(x => x !== k) : [...v, k])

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

  const revoke = async p => {
    if (!window.confirm('Revoke ' + p.first_name + ' ' + p.last_name + "'s ID card?")) return
    setBusy(true)
    try {
      await api.post('/id-cards/revoke', { entity_type: p.entity_type, entity_id: p.id })
      toast.success('Card revoked.')
      await load()
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not revoke card.')
    } finally { setBusy(false) }
  }

  const fetchPdf = async ids => {
    const r = await api.get('/id-cards/print.pdf', { params: { ids }, responseType: 'blob' })
    return URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' }))
  }

  const previewOne = async p => {
    setBusy(true)
    try {
      const url = await fetchPdf(key(p))
      window.open(url, '_blank')
      setTimeout(() => URL.revokeObjectURL(url), 8000)
    } catch (e) {
      toast.error('Could not preview card.')
    } finally { setBusy(false) }
  }

  const downloadOne = async p => {
    setBusy(true)
    try {
      const url = await fetchPdf(key(p))
      const a = document.createElement('a')
      a.href = url; a.download = `id-card-${p.card_number || p.id}.pdf`; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1500)
    } catch (e) {
      toast.error('Could not download card.')
    } finally { setBusy(false) }
  }

  const downloadSelected = async () => {
    setBusy(true)
    try {
      const url = await fetchPdf(selected.join(','))
      const a = document.createElement('a')
      a.href = url; a.download = 'pebbles-id-cards.pdf'; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1500)
    } catch (e) {
      toast.error('Could not download PDFs.')
    } finally { setBusy(false) }
  }

  const filtered = people.filter(p => {
    if (filterStatus === 'all')        return true
    if (filterStatus === 'active')     return p.card_status === 'active'
    if (filterStatus === 'revoked')    return p.card_status === 'revoked'
    if (filterStatus === 'not_issued') return p.card_status !== 'active' && p.card_status !== 'revoked'
    return true
  })

  const activeCount       = people.filter(p => p.card_status === 'active').length
  const allSelected       = filtered.length > 0 && selected.length === filtered.length
  const hasActiveSelected = selected.some(k => people.find(x => key(x) === k)?.card_status === 'active')

  // ── Shared top-of-page controls (stats, tabs, search, bulk bar) ──────────────
  const Controls = (
    <>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20, flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h1 className="page-title" style={{ margin: '0 0 4px' }}>
            {type === 'student' ? 'Student' : 'Staff'} ID Cards
          </h1>
          <p className="page-subtitle" style={{ margin: 0 }}>
            Manage, issue and revoke {type === 'student' ? 'student' : 'staff'} identification cards.
          </p>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {/* Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
        <div className="card" style={{ padding: '16px 20px' }}>
          <div style={{ fontSize: 30, fontWeight: 800, color: '#1e293b', lineHeight: 1.1 }}>{people.length}</div>
          <div style={{ fontSize: 13, color: '#64748b', marginTop: 4 }}>All {type === 'student' ? 'students' : 'staff'}</div>
        </div>
        <div className="card" style={{ padding: '16px 20px' }}>
          <div style={{ fontSize: 30, fontWeight: 800, color: '#16a34a', lineHeight: 1.1 }}>{activeCount}</div>
          <div style={{ fontSize: 13, color: '#64748b', marginTop: 4 }}>Cards issued</div>
        </div>
      </div>

      {/* Type tabs */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
        <button className={type === 'student' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'} onClick={() => setType('student')}>
          <Users size={14} /> Students
        </button>
        <button className={type === 'staff' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'} onClick={() => setType('staff')}>
          <UserRound size={14} /> Staff
        </button>
      </div>

      {/* Search + filter */}
      <div style={{ marginBottom: showFilter ? 0 : 14 }}>
        <div style={{
          display: 'flex', alignItems: 'center', gap: 10,
          border: '1px solid #e2e8f0', borderRadius: showFilter ? '10px 10px 0 0' : 10,
          padding: '10px 14px', background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
        }}>
          <Search size={16} style={{ color: '#94a3b8', flexShrink: 0 }} />
          <input
            style={{ flex: 1, border: 'none', outline: 'none', fontSize: 14, background: 'transparent', color: '#1e293b', minWidth: 0 }}
            placeholder={`Search ${type === 'student' ? 'student' : 'staff'} name or ID…`}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {search && (
            <button onClick={() => setSearch('')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: 0, display: 'flex' }}>
              <X size={15} />
            </button>
          )}
          <div style={{ width: 1, height: 20, background: '#e2e8f0', flexShrink: 0 }} />
          <button
            onClick={() => setShowFilter(v => !v)}
            style={{
              background: showFilter ? '#f1f5f9' : 'none', border: 'none', cursor: 'pointer',
              color: showFilter ? '#334155' : '#94a3b8', padding: '2px 4px', borderRadius: 6, display: 'flex', alignItems: 'center',
            }}
            title="Filter by status"
          >
            <SlidersHorizontal size={16} />
          </button>
        </div>
        {showFilter && (
          <div style={{ border: '1px solid #e2e8f0', borderTop: 'none', borderRadius: '0 0 10px 10px', background: '#fafafa', padding: '12px 14px', marginBottom: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8', letterSpacing: '0.6px', marginBottom: 8 }}>FILTER BY STATUS</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {[{ value: 'all', label: 'All' }, { value: 'active', label: 'Active' }, { value: 'not_issued', label: 'Not issued' }, { value: 'revoked', label: 'Revoked' }].map(opt => (
                <button
                  key={opt.value}
                  onClick={() => setFilter(opt.value)}
                  style={{
                    fontSize: 12, padding: '5px 14px', borderRadius: 20, cursor: 'pointer',
                    border: filterStatus === opt.value ? '1.5px solid #10294b' : '1px solid #e2e8f0',
                    background: filterStatus === opt.value ? '#10294b' : '#fff',
                    color: filterStatus === opt.value ? '#fff' : '#475569',
                    fontWeight: filterStatus === opt.value ? 600 : 400,
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Bulk action bar */}
      {selected.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: 10, marginBottom: 14, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: '#0369a1', flex: 1, minWidth: 80 }}>{selected.length} selected</span>
          <button className="btn btn-secondary btn-sm" disabled={busy} onClick={issueSelected}><CreditCard size={13} /> Issue selected</button>
          {hasActiveSelected && (
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={downloadSelected}><Download size={13} /> Download PDF ({selected.length})</button>
          )}
          <button onClick={() => setSelected([])} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', padding: 2, display: 'flex' }}>
            <X size={16} />
          </button>
        </div>
      )}
    </>
  )

  // ── Desktop table ─────────────────────────────────────────────────────────────
  const DesktopTable = (
    <div className="card">
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th style={{ width: 36 }}>
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={e => setSelected(e.target.checked ? filtered.map(key) : [])}
                />
              </th>
              <th style={{ width: 44 }}></th>
              <th>{type === 'student' ? 'Student' : 'Staff member'}</th>
              <th>{type === 'student' ? 'Admission no.' : 'Staff no.'}</th>
              <th>{type === 'student' ? 'Class' : 'Position'}</th>
              <th>Card status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={7} style={{ textAlign: 'center', padding: 32, color: '#94a3b8' }}>Loading…</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={7} style={{ textAlign: 'center', padding: 32, color: '#94a3b8' }}>
                No records found.
                {filterStatus !== 'all' && (
                  <button onClick={() => setFilter('all')} style={{ marginLeft: 8, background: 'none', border: 'none', cursor: 'pointer', fontSize: 13, color: '#10294b', textDecoration: 'underline' }}>
                    Clear filter
                  </button>
                )}
              </td></tr>
            ) : filtered.map(p => {
              const pKey    = key(p)
              const badge   = statusBadge(p.card_status)
              const isSel   = selected.includes(pKey)
              const isActive = p.card_status === 'active'

              return (
                <tr key={pKey} style={{ background: isSel ? '#f8faff' : undefined }}>
                  {/* Checkbox */}
                  <td>
                    <input type="checkbox" checked={isSel} onChange={() => toggle(pKey)} />
                  </td>
                  {/* Photo */}
                  <td>
                    {p.photo_url ? (
                      <img
                        src={resolveMediaUrl(p.photo_url)}
                        alt=""
                        style={{ width: 34, height: 34, borderRadius: '50%', objectFit: 'cover', display: 'block' }}
                      />
                    ) : (
                      <div style={{ width: 34, height: 34, borderRadius: '50%', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <UserRound size={16} color="#94a3b8" />
                      </div>
                    )}
                  </td>
                  {/* Name */}
                  <td>
                    <span style={{ fontWeight: 600, color: '#1e293b' }}>{p.first_name} {p.last_name}</span>
                  </td>
                  {/* Admission / Staff no. */}
                  <td>
                    <span style={{ fontFamily: 'monospace', fontSize: 12, color: '#1C4ED8' }}>{p.card_number || '—'}</span>
                  </td>
                  {/* Class / Position */}
                  <td style={{ color: '#475569', fontSize: 13 }}>{p.detail || '—'}</td>
                  {/* Status badge */}
                  <td>
                    <span style={{
                      display: 'inline-block', fontSize: 11, fontWeight: 600,
                      padding: '3px 10px', borderRadius: 20,
                      background: badge.bg, color: badge.color, border: `1px solid ${badge.border}`,
                      whiteSpace: 'nowrap',
                    }}>
                      {badge.label}
                    </span>
                  </td>
                  {/* Actions */}
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                      {isActive ? (
                        <>
                          <TblBtn icon={<Eye size={15} />}       title="Preview card"  onClick={() => previewOne(p)}  disabled={busy} />
                          <TblBtn icon={<Download size={15} />}  title="Download PDF"  onClick={() => downloadOne(p)} disabled={busy} />
                          <TblBtn icon={<Printer size={15} />}   title="Print card"    onClick={() => previewOne(p)}  disabled={busy} />
                          <TblBtn icon={<ShieldOff size={15} />} title="Revoke card"   onClick={() => revoke(p)}      disabled={busy} danger />
                        </>
                      ) : (
                        <button
                          className="btn btn-secondary btn-sm"
                          disabled={busy}
                          onClick={() => issueOne(p)}
                          style={{ whiteSpace: 'nowrap' }}
                        >
                          <CreditCard size={13} /> Issue
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {!loading && filtered.length > 0 && (
        <div style={{ padding: '10px 16px', fontSize: 12, color: '#94a3b8', borderTop: '1px solid #f1f5f9' }}>
          {filtered.length} record{filtered.length !== 1 ? 's' : ''}
          {filterStatus !== 'all' ? ` · filtered by ${filterStatus.replace('_', ' ')}` : ''}
          {' · '}QR codes verify card status at scan time.
        </div>
      )}
    </div>
  )

  // ── Mobile cards ──────────────────────────────────────────────────────────────
  const MobileCards = (
    <>
      {/* Records header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <span style={{ fontSize: 16, fontWeight: 700, color: '#1e293b' }}>
          {type === 'student' ? 'Student' : 'Staff'} records
          {filterStatus !== 'all' && <span style={{ fontSize: 13, fontWeight: 400, color: '#64748b', marginLeft: 6 }}>({filtered.length})</span>}
        </span>
        {filtered.length > 0 && (
          <button
            onClick={() => setSelected(allSelected ? [] : filtered.map(key))}
            style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 13, color: '#475569', fontWeight: 500 }}
          >
            {allSelected ? 'Deselect all' : 'Select all'}
          </button>
        )}
      </div>

      {loading ? (
        <div style={{ padding: 48, textAlign: 'center', color: '#94a3b8' }}>
          <div style={{ fontSize: 14 }}>Loading records…</div>
        </div>
      ) : filtered.length === 0 ? (
        <div style={{ padding: 48, textAlign: 'center', color: '#94a3b8' }}>
          <Users size={36} style={{ marginBottom: 10, opacity: 0.4 }} />
          <div style={{ fontSize: 14 }}>No records found.</div>
          {filterStatus !== 'all' && (
            <button onClick={() => setFilter('all')} style={{ marginTop: 8, background: 'none', border: 'none', cursor: 'pointer', fontSize: 13, color: '#10294b', textDecoration: 'underline' }}>
              Clear filter
            </button>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {filtered.map(p => {
            const pKey    = key(p)
            const badge   = statusBadge(p.card_status)
            const stText  = statusText(p.card_status)
            const isSel   = selected.includes(pKey)
            const isActive = p.card_status === 'active'

            return (
              <div
                key={pKey}
                style={{
                  background: '#fff',
                  border: isSel ? '1.5px solid #10294b' : '1px solid #e2e8f0',
                  borderRadius: 14, padding: '14px 14px 12px',
                  boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
                }}
              >
                {/* Row 1: checkbox | photo | name+id+badge | 3-dot menu */}
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 10 }}>
                  <div onClick={() => toggle(pKey)} style={{ flexShrink: 0, marginTop: 10, cursor: 'pointer' }}>
                    {isSel ? <CheckSquare size={18} color="#10294b" /> : <Square size={18} color="#cbd5e1" />}
                  </div>
                  <div style={{ flexShrink: 0 }}>
                    {p.photo_url ? (
                      <img src={resolveMediaUrl(p.photo_url)} alt="" style={{ width: 46, height: 46, borderRadius: '50%', objectFit: 'cover', border: '2px solid #f1f5f9' }} />
                    ) : (
                      <div style={{ width: 46, height: 46, borderRadius: '50%', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <UserRound size={22} color="#94a3b8" />
                      </div>
                    )}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 15, color: '#1e293b', marginBottom: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {p.first_name} {p.last_name}
                    </div>
                    <div style={{ fontSize: 13, color: '#64748b', marginBottom: 7, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {p.card_number || '—'}
                    </div>
                    <span style={{ display: 'inline-block', fontSize: 11, fontWeight: 600, padding: '2px 10px', borderRadius: 20, background: badge.bg, color: badge.color, border: `1px solid ${badge.border}` }}>
                      {badge.label}
                    </span>
                  </div>
                  {/* Three-dot menu */}
                  <div ref={el => { menuRefs.current[pKey] = el }} style={{ position: 'relative', flexShrink: 0 }}>
                    <button
                      onClick={() => setOpenMenu(openMenu === pKey ? null : pKey)}
                      style={{ background: openMenu === pKey ? '#f1f5f9' : 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: '4px 6px', borderRadius: 7, display: 'flex', alignItems: 'center' }}
                    >
                      <MoreVertical size={18} />
                    </button>
                    {openMenu === pKey && (
                      <div style={{ position: 'absolute', right: 0, top: '110%', zIndex: 200, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, boxShadow: '0 6px 20px rgba(0,0,0,0.12)', minWidth: 170, padding: 4 }}>
                        {isActive ? (
                          <>
                            <DropItem icon={<Eye size={14}/>}       label="Preview card"  onClick={() => { setOpenMenu(null); previewOne(p) }} />
                            <DropItem icon={<Download size={14}/>}  label="Download PDF"  onClick={() => { setOpenMenu(null); downloadOne(p) }} />
                            <DropItem icon={<Printer size={14}/>}   label="Print card"    onClick={() => { setOpenMenu(null); previewOne(p) }} />
                            <div style={{ height: 1, background: '#f1f5f9', margin: '4px 0' }} />
                            <DropItem icon={<ShieldOff size={14}/>} label="Revoke card"   onClick={() => { setOpenMenu(null); revoke(p) }} danger />
                          </>
                        ) : (
                          <DropItem icon={<CreditCard size={14}/>} label="Issue card" onClick={() => { setOpenMenu(null); issueOne(p) }} />
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Row 2: detail + status text */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingLeft: 74, marginBottom: isActive ? 10 : 4 }}>
                  <span style={{ fontSize: 13, color: '#64748b' }}>
                    {p.detail || '—'}{p.card_status === 'active' && p.issued_at ? ` · ${issuedYear(p)}` : ''}
                  </span>
                  <span style={{ fontSize: 13, fontWeight: 600, color: stText.color }}>{stText.label}</span>
                </div>

                {/* Row 3: quick actions */}
                <div style={{ paddingLeft: 74 }}>
                  {isActive ? (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <ActionBtn icon={<Eye size={14}/>}       label="Preview"  onClick={() => previewOne(p)}  disabled={busy} />
                      <ActionBtn icon={<Download size={14}/>}  label="Download" onClick={() => downloadOne(p)} disabled={busy} />
                      <ActionBtn icon={<ShieldOff size={14}/>} label="Revoke"   onClick={() => revoke(p)}      disabled={busy} />
                    </div>
                  ) : (
                    <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => issueOne(p)}>
                      <CreditCard size={13} /> Issue card
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {!loading && filtered.length > 0 && (
        <div style={{ padding: '12px 0 0', fontSize: 12, color: '#94a3b8', textAlign: 'center' }}>
          {filtered.length} record{filtered.length !== 1 ? 's' : ''}
          {filterStatus !== 'all' ? ` · filtered by ${filterStatus.replace('_', ' ')}` : ''}
          {' · '}QR codes verify card status at scan time.
        </div>
      )}
    </>
  )

  // ── Layout wrapper ────────────────────────────────────────────────────────────
  return isMobile ? (
    <div style={{ maxWidth: 680, margin: '0 auto', paddingBottom: 32 }}>
      {Controls}
      {MobileCards}
    </div>
  ) : (
    <div style={{ paddingBottom: 32 }}>
      {Controls}
      {DesktopTable}
    </div>
  )
}
