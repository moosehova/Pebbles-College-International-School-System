import { useEffect, useState } from 'react'
import {
  CreditCard, Users, UserRound, Search, RefreshCw,
  Printer, ShieldOff, CheckSquare, BadgeCheck, X, Eye,
} from 'lucide-react'
import toast from 'react-hot-toast'
import api, { resolveMediaUrl } from '../../utils/api'

/* ─── Inline card design (matches PDF layout) ─────────────────────────────── */
function IdCardFace({ person }) {
  const isActive = person.card_status === 'active'
  const badgeLabel = person.entity_type === 'student' ? 'STUDENT IDENTITY CARD' : 'STAFF IDENTITY CARD'
  const numLabel = person.entity_type === 'student' ? 'Student Number' : 'Staff Number'
  const detLabel = person.entity_type === 'student' ? 'Class' : 'Position'
  const academicYr = `${new Date().getFullYear()}/${new Date().getFullYear() + 1}`
  const validUntil = (() => {
    const d = person.issued_at ? new Date(person.issued_at) : new Date()
    d.setFullYear(d.getFullYear() + 3)
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  })()
  const details = [
    { label: numLabel, value: person.card_number || '—' },
    { label: detLabel, value: person.detail || '—' },
    { label: person.entity_type === 'student' ? 'Academic Year' : 'Department',
      value: person.entity_type === 'student' ? academicYr : (person.department || '—') },
  ]

  return (
    <div style={{
      width: 230, height: 365, position: 'relative', overflow: 'hidden',
      flexShrink: 0, background: '#fff', border: '1px solid #E2E8F0',
      borderRadius: 12, boxShadow: '0 8px 32px rgba(0,0,0,0.18)',
      fontFamily: 'Arial, Helvetica, sans-serif',
    }}>
      {/* Complete school logo, alone on a white header. */}
      <div style={{
        position: 'absolute', top: 0, left: 0, right: 0, height: 96,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: '#fff', padding: '6px 8px',
      }}>
        <img src="/logo.png" alt="Pebbles College International School" style={{
          width: '100%', height: '100%', objectFit: 'contain',
        }} />
      </div>

      {/* Gold separator and centred navy field. */}
      <div style={{ position: 'absolute', top: 96, left: 0, right: 0, height: 4, background: '#D9B86C' }} />
      <div style={{ position: 'absolute', top: 100, left: 0, right: 0, height: 157, background: '#192C46' }} />

      {/* Portrait overlaps the navy section only. */}
      <div style={{
        position: 'absolute', top: 100, left: '50%', transform: 'translateX(-50%)',
        width: 92, height: 98, padding: 3, borderRadius: 14, background: '#F4CE58',
      }}>
        {person.photo_url
          ? <img src={resolveMediaUrl(person.photo_url)} alt={`${person.first_name || ''} ${person.last_name || ''}`.trim()}
              style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 11, display: 'block' }} />
          : <div style={{
              width: '100%', height: '100%', borderRadius: 11, background: '#E8EDF3',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <UserRound size={38} color="#96A2B2" />
            </div>
        }
      </div>

      {/* Name and identity badge remain fully inside the navy section. */}
      <div style={{
        position: 'absolute', top: 211, left: 5, right: 5, textAlign: 'center',
        color: '#fff', fontSize: 14, lineHeight: '17px', fontWeight: 800,
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      }}>{person.first_name} {person.last_name}</div>
      <div style={{
        position: 'absolute', top: 238, left: '50%', transform: 'translateX(-50%)',
        whiteSpace: 'nowrap', padding: '5px 18px', borderRadius: 20,
        background: 'linear-gradient(90deg,#F5D66F,#E7B62E)', color: '#192C46',
        fontSize: 8, lineHeight: '11px', fontWeight: 900, letterSpacing: '0.7px',
      }}>{badgeLabel}</div>

      {/* White information panel, with no decorative wave crossing its content. */}
      <div style={{
        position: 'absolute', top: 257, left: 0, right: 0, bottom: 4,
        background: '#fff', padding: '12px 14px 0',
      }}>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 0, borderTop: '1px solid #E5EAF0' }} />
        <div style={{ position: 'absolute', left: 14, top: 13, bottom: 10, width: 1, background: '#D9B86C' }} />
        <div style={{ position: 'absolute', left: 14, top: 13, right: 76, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {details.map((item, index) => (
            <div key={item.label} style={{ minWidth: 0, height: 23, overflow: 'hidden' }}>
              <div style={{ fontSize: 7, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.65px', marginBottom: 2 }}>
                {item.label}
              </div>
              <div style={{
                fontSize: index === 1 ? 9.2 : 10, lineHeight: '12px', fontWeight: 800,
                color: '#172033', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
              }}>{item.value}</div>
            </div>
          ))}
        </div>

        <div style={{
          position: 'absolute', right: 10, top: 14, width: 60,
          display: 'flex', flexDirection: 'column', alignItems: 'center',
        }}>
          {isActive && person.qr_data_url
            ? <img src={person.qr_data_url} alt="ID card verification QR code" style={{ width: 54, height: 54, imageRendering: 'pixelated' }} />
            : <div style={{
                width: 54, height: 54, border: '1px solid #E2E8F0', borderRadius: 5,
                background: '#F1F5F9', display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: '#64748B', fontSize: 8, textAlign: 'center',
              }}>{isActive ? 'QR UNAVAILABLE' : 'NOT ISSUED'}</div>
          }
          <div style={{ fontSize: 6.5, fontWeight: 700, color: '#192C46', marginTop: 4, whiteSpace: 'nowrap' }}>SCAN TO VERIFY</div>
        </div>
        <div style={{
          position: 'absolute', left: 10, right: 10, bottom: 4, textAlign: 'center',
          color: '#192C46', fontSize: 7, fontWeight: 700, letterSpacing: '0.15px',
        }}>VALID UNTIL: {validUntil.toUpperCase()}</div>
      </div>
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, background: '#D9B86C' }} />
    </div>
  )
}
/* ─── Card preview modal ──────────────────────────────────────────────────── */
function CardPreview({ person, onClose, onIssue, onPrint, busy }) {
  const isActive = person.card_status === 'active'
  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 9999,
        background: 'rgba(0,0,0,0.65)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
      onClick={onClose}
    >
      <div
        style={{ background: '#fff', borderRadius: 16, padding: 'clamp(14px, 4vw, 28px)', maxWidth: 540, width: 'calc(100% - 24px)', maxHeight: 'calc(100dvh - 24px)', overflowY: 'auto', margin: 12, boxSizing: 'border-box' }}
        onClick={e => e.stopPropagation()}
      >
        {/* Modal header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>ID Card Preview</h2>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={16} /></button>
        </div>

        {/* Card */}
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 24 }}>
          <IdCardFace person={person} />
        </div>

        {/* Status note */}
        {!isActive && (
          <div style={{
            background: '#FFF7ED', border: '1px solid #FED7AA', borderRadius: 8,
            padding: '10px 14px', marginBottom: 16, fontSize: 13, color: '#92400E',
          }}>
            This card hasn't been issued yet. Issue it to generate the QR code, then download the PDF.
          </div>
        )}

        {/* Actions */}
        <div style={{ display: 'flex', gap: 8 }}>
          {!isActive && (
            <button className="btn btn-secondary" style={{ flex: 1 }} disabled={busy} onClick={() => onIssue(person)}>
              <CreditCard size={14} /> Issue card
            </button>
          )}
          <button
            className="btn btn-primary"
            style={{ flex: 1 }}
            disabled={busy || !isActive}
            onClick={() => onPrint([`${person.entity_type}:${person.id}`])}
            title={!isActive ? 'Issue the card first' : 'Download PDF'}
          >
            <Printer size={14} /> Download PDF
          </button>
        </div>
      </div>
    </div>
  )
}

/* ─── Main page ───────────────────────────────────────────────────────────── */
export default function IdCards() {
  const [type, setType]           = useState('student')
  const [search, setSearch]       = useState('')
  const [people, setPeople]       = useState([])
  const [selected, setSelected]   = useState([])
  const [loading, setLoading]     = useState(true)
  const [busy, setBusy]           = useState(false)
  const [preview, setPreview]     = useState(null)   // person being previewed

  const key = p => `${p.entity_type}:${p.id}`

  const load = async () => {
    setLoading(true)
    try {
      const r = await api.get('/id-cards', { params: { type, search } })
      const loadedPeople = r.data.people || []
      setPeople(loadedPeople)
      setSelected([])
      return loadedPeople
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load records.')
      return []
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [type, search])

  const issueOne = async (p) => {
    setBusy(true)
    try {
      await api.post('/id-cards/issue', { entity_type: p.entity_type, entity_id: p.id })
      toast.success('Card issued.')
      const refreshed = await load()
      const updated = refreshed.find(item => item.entity_type === p.entity_type && String(item.id) === String(p.id))
      if (updated) setPreview(updated)
    } catch (e) {
      toast.error(e.response?.data?.error || 'Issue failed.')
    } finally {
      setBusy(false)
    }
  }

  const issueBulk = async () => {
    setBusy(true)
    try {
      const items = selected.map(v => {
        const [entity_type, entity_id] = v.split(':')
        return { entity_type, entity_id }
      })
      const r = await api.post('/id-cards/bulk-issue', { items })
      toast.success(`${r.data.issued} ID card(s) issued.`)
      await load()
    } catch (e) {
      toast.error(e.response?.data?.error || 'Issue failed.')
    } finally {
      setBusy(false)
    }
  }

  const downloadPdf = async (ids) => {
    setBusy(true)
    try {
      const r = await api.get('/id-cards/print.pdf', {
        params: { ids: ids.join(',') },
        responseType: 'blob',
      })
      const url = URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' }))
      const a = document.createElement('a')
      a.href = url
      a.download = 'pebbles-id-cards.pdf'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1500)
    } catch (e) {
      // Parse the error JSON from the blob
      try {
        const text = await e.response?.data?.text?.()
        const msg = JSON.parse(text || '{}')
        toast.error(msg.error || 'Could not download PDF.')
      } catch {
        toast.error('Could not download PDF. Make sure all selected cards are issued first.')
      }
    } finally {
      setBusy(false)
    }
  }

  const revoke = async (p) => {
    if (!window.confirm(`Revoke ID card for ${p.first_name} ${p.last_name}?`)) return
    setBusy(true)
    try {
      await api.post('/id-cards/revoke', { entity_type: p.entity_type, entity_id: p.id })
      toast.success('Card revoked.')
      await load()
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not revoke card.')
    } finally {
      setBusy(false)
    }
  }

  const activeCount    = people.filter(p => p.card_status === 'active').length
  const notIssuedCount = people.filter(p => p.card_status !== 'active').length
  const allChecked     = people.length > 0 && selected.length === people.length
  const toggleAll      = e => setSelected(e.target.checked ? people.map(key) : [])
  const toggleOne      = p => setSelected(v =>
    v.includes(key(p)) ? v.filter(x => x !== key(p)) : [...v, key(p)]
  )

  const selectedActiveKeys = selected.filter(k => {
    const p = people.find(x => key(x) === k)
    return p && p.card_status === 'active'
  })

  return (
    <div className="idcards-page">
      {preview && (
        <CardPreview
          person={preview}
          busy={busy}
          onClose={() => setPreview(null)}
          onIssue={issueOne}
          onPrint={downloadPdf}
        />
      )}

      <style>{`
        .idcards-table-responsive { width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; }
        .idcards-table { width: 100%; min-width: 760px; }
        .idcards-filter-controls { display: flex; gap: 8px; flex-wrap: wrap; }
        .idcards-search { display: flex; align-items: center; gap: 8px; min-width: 220px; }
        .idcards-action-buttons { display: flex; gap: 6px; justify-content: flex-end; flex-wrap: wrap; }
        @media (max-width: 820px) {
          .idcards-page { width: 100%; min-width: 0; }
          .idcards-page .page-header { align-items: flex-start !important; }
          .idcards-page .page-title { font-size: 21px; line-height: 1.2; }
          .idcards-page .page-subtitle { font-size: 12px; line-height: 1.45; max-width: 260px; }
          .idcards-filter-body { display: flex !important; flex-direction: column; align-items: stretch !important; gap: 12px !important; }
          .idcards-filter-controls { display: grid; grid-template-columns: 1fr 1fr; }
          .idcards-filter-controls button { justify-content: center; min-height: 42px; }
          .idcards-search { min-width: 0; width: 100%; }
          .idcards-search input { min-width: 0; width: 100%; }
          .idcards-table-responsive { overflow: visible !important; width: 100% !important; min-width: 0 !important; }
          .idcards-table { display: block !important; min-width: 0 !important; width: 100% !important; table-layout: auto !important; }
          .idcards-table thead { display: none !important; }
          .idcards-table tbody { display: grid !important; grid-template-columns: minmax(0,1fr); gap: 10px; padding: 10px; width: 100%; box-sizing: border-box; }
          .idcards-table tbody tr {
            display: grid !important;
            grid-template-columns: minmax(0,1fr) minmax(0,1fr);
            grid-template-areas:
              "person select"
              "detail number"
              "status status"
              "actions actions";
            gap: 12px 10px;
            padding: 13px;
            border: 1px solid #E5EAF0;
            border-radius: 12px;
            background: #fff;
            box-shadow: 0 2px 8px rgba(15,23,42,.04);
          }
          .idcards-table tbody td { display: block !important; min-width: 0 !important; width: auto !important; max-width: 100%; padding: 0 !important; border: 0 !important; white-space: normal !important; text-align: left !important; overflow-wrap: anywhere; }
          .idcards-table tbody td:nth-child(1) { grid-area: select; justify-self: end; }
          .idcards-table tbody td:nth-child(2) { grid-area: person; }
          .idcards-table tbody td:nth-child(3) { grid-area: detail; }
          .idcards-table tbody td:nth-child(4) { grid-area: number; }
          .idcards-table tbody td:nth-child(5) { grid-area: status; }
          .idcards-table tbody td:nth-child(6) { grid-area: actions; }
          .idcards-table tbody td:nth-child(2) > div { align-items: center; gap: 9px; }
          .idcards-table tbody td:nth-child(2) img,
          .idcards-table tbody td:nth-child(2) > div > div:first-child { width: 42px !important; height: 48px !important; border-radius: 7px !important; }
          .idcards-table tbody td:nth-child(2) > div > div:last-child { min-width: 0; }
          .idcards-table tbody td:nth-child(2) > div > div:last-child > div:first-child { font-size: 13px !important; line-height: 1.3; overflow-wrap: anywhere; }
          .idcards-table tbody td:nth-child(2) > div > div:last-child > div:last-child { font-size: 11px !important; }
          .idcards-table tbody td:nth-child(3)::before,
          .idcards-table tbody td:nth-child(4)::before,
          .idcards-table tbody td:nth-child(5)::before {
            display: block; margin-bottom: 4px; color: #64748B; font-size: 10px;
            line-height: 1.2; font-weight: 700; letter-spacing: .45px; text-transform: uppercase;
          }
          .idcards-table tbody td:nth-child(3)::before { content: attr(data-label); }
          .idcards-table tbody td:nth-child(4)::before { content: attr(data-label); }
          .idcards-table tbody td:nth-child(5)::before { content: attr(data-label); }
          .idcards-action-buttons { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
          .idcards-action-buttons .btn { justify-content: center; min-height: 40px; padding: 8px 7px; white-space: normal; font-size: 12px; }
          .idcards-page .card-header { padding: 13px 14px; }
          .idcards-page .card-body { padding: 13px 14px; }
          .idcards-bulk-actions .card-body { align-items: flex-start !important; }
          .idcards-bulk-actions .card-body > div:last-child { width: 100%; }
          .idcards-bulk-actions .card-body > div:last-child button { flex: 1 1 125px; justify-content: center; }
        }
      `}</style>
      {/* ── Header ── */}
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h1 className="page-title">ID Card Management</h1>
          <p className="page-subtitle">Issue and print portrait ID cards for students and staff.</p>
        </div>
        <button className="btn btn-secondary" onClick={load} disabled={loading}>
          <RefreshCw size={15} /> Refresh
        </button>
      </div>

      {/* ── Stats ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 16 }}>
        <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 16 }}>
          <div style={{ background: '#EFF6FF', borderRadius: 10, padding: 10, flexShrink: 0 }}>
            <Users size={20} color="#3B82F6" />
          </div>
          <div>
            <div style={{ fontSize: 12, color: '#6B7280' }}>Total records</div>
            <strong style={{ fontSize: 22, lineHeight: 1.2 }}>{people.length}</strong>
          </div>
        </div>
        <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 16 }}>
          <div style={{ background: '#F0FDF4', borderRadius: 10, padding: 10, flexShrink: 0 }}>
            <BadgeCheck size={20} color="#16A34A" />
          </div>
          <div>
            <div style={{ fontSize: 12, color: '#6B7280' }}>Active cards</div>
            <strong style={{ fontSize: 22, lineHeight: 1.2, color: activeCount > 0 ? '#16A34A' : undefined }}>{activeCount}</strong>
          </div>
        </div>
        <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 16 }}>
          <div style={{ background: '#FFF7ED', borderRadius: 10, padding: 10, flexShrink: 0 }}>
            <CreditCard size={20} color="#EA580C" />
          </div>
          <div>
            <div style={{ fontSize: 12, color: '#6B7280' }}>Not issued</div>
            <strong style={{ fontSize: 22, lineHeight: 1.2, color: notIssuedCount > 0 ? '#EA580C' : undefined }}>{notIssuedCount}</strong>
          </div>
        </div>
      </div>

      {/* ── Filter bar ── */}
      <div className="card" style={{ marginBottom: 12 }}>
        <div className="card-body idcards-filter-body" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div className="idcards-filter-controls">
            <button
              className={type === 'student' ? 'btn btn-primary' : 'btn btn-secondary'}
              onClick={() => setType('student')}
            >
              <Users size={15} /> Students
            </button>
            <button
              className={type === 'staff' ? 'btn btn-primary' : 'btn btn-secondary'}
              onClick={() => setType('staff')}
            >
              <UserRound size={15} /> Staff
            </button>
          </div>
          <div className="idcards-search">
            <Search size={15} style={{ color: '#9CA3AF', flexShrink: 0 }} />
            <input
              className="form-control"
              placeholder="Search name or ID number"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* ── Bulk action bar ── */}
      {selected.length > 0 && (
        <div
          className="card idcards-bulk-actions"
          style={{ marginBottom: 10, background: '#1E3A5F', border: 'none', borderRadius: 10 }}
        >
          <div className="card-body" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#fff' }}>
              <CheckSquare size={16} />
              <span style={{ fontWeight: 600 }}>{selected.length} selected</span>
              {selectedActiveKeys.length < selected.length && (
                <span style={{ fontSize: 12, opacity: 0.75 }}>
                  ({selected.length - selectedActiveKeys.length} need issuing first)
                </span>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                className="btn btn-sm"
                disabled={busy}
                onClick={issueBulk}
                style={{ background: 'rgba(255,255,255,0.15)', color: '#fff', border: '1px solid rgba(255,255,255,0.2)' }}
              >
                <CreditCard size={14} /> Issue selected
              </button>
              <button
                className="btn btn-primary btn-sm"
                disabled={busy || selectedActiveKeys.length === 0}
                onClick={() => downloadPdf(selectedActiveKeys)}
                title={selectedActiveKeys.length === 0 ? 'Issue the selected cards first' : `Download ${selectedActiveKeys.length} active card(s)`}
                style={{ background: '#3B82F6', border: 'none' }}
              >
                <Printer size={14} /> Download PDF ({selectedActiveKeys.length})
              </button>
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => setSelected([])}
                style={{ color: 'rgba(255,255,255,0.7)' }}
              >
                Clear
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Table ── */}
      <div className="card">
        <div className="card-header">
          <span className="card-title">{type === 'student' ? 'Student' : 'Staff'} cards</span>
        </div>
        <div className="table-responsive idcards-table-responsive">
          <table className="table idcards-table">
            <thead>
              <tr>
                <th style={{ width: 40 }}>
                  <input type="checkbox" checked={allChecked} onChange={toggleAll} />
                </th>
                <th>Person</th>
                <th>{type === 'student' ? 'Class' : 'Position'}</th>
                <th>ID number</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 32, color: '#9CA3AF' }}>Loading…</td></tr>
              ) : people.length === 0 ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 32, color: '#9CA3AF' }}>No records found.</td></tr>
              ) : people.map(p => (
                <tr key={key(p)} style={{ opacity: busy ? 0.6 : 1 }}>
                  <td data-label="Select">
                    <input
                      type="checkbox"
                      checked={selected.includes(key(p))}
                      onChange={() => toggleOne(p)}
                    />
                  </td>
                  <td data-label="Person">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      {p.photo_url
                        ? <img
                            src={resolveMediaUrl(p.photo_url)}
                            alt=""
                            style={{ width: 32, height: 40, objectFit: 'cover', borderRadius: 4, flexShrink: 0 }}
                          />
                        : <div style={{
                            width: 32, height: 40, borderRadius: 4, background: '#F1F5F9',
                            display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                          }}>
                            <UserRound size={16} color="#94A3B8" />
                          </div>
                      }
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 14 }}>{p.first_name} {p.last_name}</div>
                        <div style={{ fontSize: 12, color: '#6B7280' }}>{p.student_number || p.staff_number || p.card_number || '—'}</div>
                      </div>
                    </div>
                  </td>
                  <td data-label={type === 'student' ? 'Class' : 'Position'} style={{ color: '#374151', fontSize: 14 }}>{p.detail || '—'}</td>
                  <td data-label="ID number" style={{ fontFamily: 'monospace', fontSize: 13 }}>{p.card_number || '—'}</td>
                  <td data-label="Card status">
                    {p.card_status === 'active'
                      ? <span className="badge badge-green">Active</span>
                      : p.card_status === 'revoked'
                        ? <span className="badge badge-red">Revoked</span>
                        : <span className="badge badge-gray">Not issued</span>
                    }
                  </td>
                  <td data-label="Actions" style={{ textAlign: 'right' }}>
                    <div className="idcards-action-buttons">
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={() => setPreview(p)}
                        title="View card"
                      >
                        <Eye size={14} /> View
                      </button>
                      {p.card_status === 'active'
                        ? <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => revoke(p)}>
                            <ShieldOff size={14} /> Revoke
                          </button>
                        : <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => issueOne(p)}>
                            <CreditCard size={14} /> Issue
                          </button>
                      }
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card-body" style={{ borderTop: '1px solid #F1F5F9' }}>
          <p style={{ fontSize: 13, color: '#6B7280', margin: 0 }}>
            Click <strong>View</strong> to preview a card. Issue it first, then download as PDF.
            QR codes on each card verify status without exposing personal records.
          </p>
        </div>
      </div>
    </div>
  )
}
