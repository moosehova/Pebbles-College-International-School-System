import { useEffect, useState } from 'react'
import {
  CreditCard, Users, UserRound, Search, RefreshCw,
  Printer, ShieldOff, CheckSquare, BadgeCheck, X, Eye,
} from 'lucide-react'
import toast from 'react-hot-toast'
import api, { resolveMediaUrl } from '../../utils/api'

/* ─── Inline card design (matches PDF layout) ─────────────────────────────── */
function IdCardFace({ person }) {
  const isActive   = person.card_status === 'active'
  const badgeLabel = person.entity_type === 'student' ? 'STUDENT IDENTITY CARD' : 'STAFF IDENTITY CARD'
  const numLabel   = person.entity_type === 'student' ? 'Student Number' : 'Staff Number'
  const detLabel   = person.entity_type === 'student' ? 'Class' : 'Position'
  const now        = new Date()
  const academicYr = `${now.getFullYear()}/${now.getFullYear() + 1}`

  const validUntil = (() => {
    const d = person.issued_at ? new Date(person.issued_at) : new Date()
    d.setFullYear(d.getFullYear() + 3)
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  })()

  return (
    <div style={{
      width: 230, height: 365,
      borderRadius: 12, background: '#fff',
      border: '1px solid #E2E8F0',
      boxShadow: '0 8px 32px rgba(0,0,0,0.18)',
      overflow: 'hidden', flexShrink: 0,
      display: 'flex', flexDirection: 'column',
      position: 'relative',
    }}>
      {/* Complete school logo stays alone at the top on a clean white field. */}
      <div style={{
        height: 54, background: '#FFFFFF', display: 'flex',
        alignItems: 'center', justifyContent: 'center',
        position: 'relative', zIndex: 1,
      }}>
        <img src="/logo.png" alt="Pebbles College International School" style={{
          width: 74, height: 46, objectFit: 'contain',
        }} />
      </div>

      {/* Gold divider, followed by the navy band in the middle of the card. */}
      <div style={{ height: 7, background: '#D9B86C', position: 'relative', zIndex: 1 }} />
      <div style={{
        height: 67, background: '#192C46', position: 'relative',
        marginTop: 0, zIndex: 1, overflow: 'hidden',
      }}>
        <svg viewBox="0 0 230 16" preserveAspectRatio="none" style={{
          position: 'absolute', bottom: 0, left: 0, width: '100%', height: 12,
        }}>
          <path d="M0,5 C57,14 173,0 230,7 L230,16 L0,16 Z" fill="#D9B86C" />
        </svg>
      </div>

      {/* Photo overlaps the middle navy band, not the logo area. */}
      <div style={{ display: 'flex', justifyContent: 'center', marginTop: -58, position: 'relative', zIndex: 2 }}>
        <div style={{ padding: 3, background: '#D9B86C', borderRadius: 10 }}>
          {person.photo_url
            ? <img src={resolveMediaUrl(person.photo_url)} alt=""
                style={{ width: 90, height: 100, objectFit: 'cover', borderRadius: 8, display: 'block' }} />
            : <div style={{
                width: 90, height: 100, borderRadius: 8, background: '#E8EEF4',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <UserRound size={36} color="#94A3B8" />
              </div>
          }
        </div>
      </div>

      {/* Name + badge */}
      <div style={{ textAlign: 'center', padding: '10px 10px 0' }}>
        <div style={{ fontWeight: 700, fontSize: 14, color: '#1E293B', lineHeight: 1.2 }}>
          {person.first_name} {person.last_name}
        </div>
        <div style={{
          display: 'inline-block', marginTop: 7,
          background: '#D9B86C', borderRadius: 20,
          padding: '3px 16px', fontSize: 8.5, fontWeight: 700,
          color: '#192C46', letterSpacing: '0.07em',
        }}>
          {badgeLabel}
        </div>
      </div>

      {/* Divider */}
      <div style={{ margin: '10px 14px 0', borderTop: '1px solid #E2E8F0' }} />

      {/* Info + QR */}
      <div style={{ display: 'flex', padding: '8px 14px', flex: 1, alignItems: 'flex-start', gap: 10 }}>
        {/* Left: info rows */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div>
            <div style={{ fontSize: 7.5, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.08em' }}>{numLabel}</div>
            <div style={{ fontSize: 10.5, fontWeight: 700, color: '#1E293B', marginTop: 1 }}>{person.card_number || '—'}</div>
          </div>
          <div>
            <div style={{ fontSize: 7.5, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.08em' }}>{detLabel}</div>
            <div style={{ fontSize: 10, fontWeight: 700, color: '#1E293B', marginTop: 1 }}>{person.detail || '—'}</div>
          </div>
          {person.entity_type === 'student' && (
            <div>
              <div style={{ fontSize: 7.5, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.08em' }}>Academic Year</div>
              <div style={{ fontSize: 10, fontWeight: 700, color: '#1E293B', marginTop: 1 }}>{academicYr}</div>
            </div>
          )}
          {person.entity_type === 'staff' && person.department && (
            <div>
              <div style={{ fontSize: 7.5, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.08em' }}>Department</div>
              <div style={{ fontSize: 10, fontWeight: 700, color: '#1E293B', marginTop: 1 }}>{person.department}</div>
            </div>
          )}
        </div>
        {/* Right: QR */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0 }}>
          <div style={{
            width: 56, height: 56, background: isActive ? '#F1F5F9' : '#FFF7ED',
            borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center',
            border: `1px solid ${isActive ? '#E2E8F0' : '#FED7AA'}`,
          }}>
            {isActive
              ? <svg viewBox="0 0 48 48" width={40} height={40} style={{ opacity: 0.4 }}>
                  <rect x="4" y="4" width="16" height="16" rx="2" fill="none" stroke="#192C46" strokeWidth="2"/>
                  <rect x="8" y="8" width="8" height="8" fill="#192C46"/>
                  <rect x="28" y="4" width="16" height="16" rx="2" fill="none" stroke="#192C46" strokeWidth="2"/>
                  <rect x="32" y="8" width="8" height="8" fill="#192C46"/>
                  <rect x="4" y="28" width="16" height="16" rx="2" fill="none" stroke="#192C46" strokeWidth="2"/>
                  <rect x="8" y="32" width="8" height="8" fill="#192C46"/>
                  <rect x="28" y="28" width="4" height="4" fill="#192C46"/>
                  <rect x="36" y="28" width="4" height="4" fill="#192C46"/>
                  <rect x="28" y="36" width="4" height="4" fill="#192C46"/>
                  <rect x="36" y="36" width="4" height="4" fill="#192C46"/>
                  <rect x="32" y="32" width="4" height="4" fill="#192C46"/>
                </svg>
              : <span style={{ fontSize: 9, color: '#92400E', textAlign: 'center', lineHeight: 1.3 }}>NOT<br/>ISSUED</span>
            }
          </div>
          <div style={{ fontSize: 7, color: '#64748B', marginTop: 4, letterSpacing: '0.06em' }}>SCAN TO VERIFY</div>
        </div>
      </div>

      {/* Footer */}
      <div style={{ borderTop: '1px solid #E2E8F0', margin: '0 14px', padding: '6px 0', textAlign: 'center' }}>
        <div style={{ fontSize: 8.5, color: '#64748B' }}>Valid Until: {validUntil}</div>
      </div>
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
        style={{ background: '#fff', borderRadius: 16, padding: 28, maxWidth: 540, width: '100%', margin: '0 16px' }}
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
      setPeople(r.data.people || [])
      setSelected([])
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load records.')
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
      await load()
      // Refresh preview with updated status
      if (preview && preview.id === p.id) {
        setPreview(prev => ({ ...prev, card_status: 'active' }))
      }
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
    <div>
      {preview && (
        <CardPreview
          person={preview}
          busy={busy}
          onClose={() => setPreview(null)}
          onIssue={async (p) => { await issueOne(p); setPreview(prev => ({ ...prev, card_status: 'active' })) }}
          onPrint={downloadPdf}
        />
      )}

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
        <div className="card-body" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8 }}>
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 220 }}>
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
          className="card"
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
        <div className="table-responsive">
          <table className="table">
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
                  <td>
                    <input
                      type="checkbox"
                      checked={selected.includes(key(p))}
                      onChange={() => toggleOne(p)}
                    />
                  </td>
                  <td>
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
                  <td style={{ color: '#374151', fontSize: 14 }}>{p.detail || '—'}</td>
                  <td style={{ fontFamily: 'monospace', fontSize: 13 }}>{p.card_number || '—'}</td>
                  <td>
                    {p.card_status === 'active'
                      ? <span className="badge badge-green">Active</span>
                      : p.card_status === 'revoked'
                        ? <span className="badge badge-red">Revoked</span>
                        : <span className="badge badge-gray">Not issued</span>
                    }
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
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
