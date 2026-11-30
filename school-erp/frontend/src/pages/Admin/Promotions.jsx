import { useState, useEffect } from 'react'
import { ArrowUpCircle, Calendar, User, Plus, Pencil, Check, X, Star } from 'lucide-react'
import api, { resolveMediaUrl } from '../../utils/api'
import toast from 'react-hot-toast'

const fmtDate = d => d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'

const EMPTY_TERM = { name: '', start_date: '', end_date: '' }

export default function Promotions() {
  const [years, setYears] = useState([])
  const [terms, setTerms] = useState([])
  const [classes, setClasses] = useState([])
  const [showNewYear, setShowNewYear] = useState(false)
  const [yearForm, setYearForm] = useState({ name: '', start_date: '', end_date: '' })

  // Term management state
  const [showAddTerm, setShowAddTerm] = useState(false)
  const [termForm, setTermForm] = useState(EMPTY_TERM)
  const [editingTermId, setEditingTermId] = useState(null)
  const [editTermForm, setEditTermForm] = useState(EMPTY_TERM)

  // Promotion state
  const [sourceClassId, setSourceClassId] = useState('')
  const [roster, setRoster] = useState([])
  const [loadingRoster, setLoadingRoster] = useState(false)
  const [decisions, setDecisions] = useState({})
  const [submitting, setSubmitting] = useState(false)
  const [copyingClasses, setCopyingClasses] = useState(false)

  const load = () => {
    api.get('/classes/academic-years').then(r => setYears(r.data)).catch(() => setYears([]))
    api.get('/classes').then(r => setClasses(r.data)).catch(() => setClasses([]))
  }
  const loadTerms = () => {
    api.get('/classes/terms').then(r => setTerms(r.data)).catch(() => setTerms([]))
  }
  useEffect(() => { load(); loadTerms() }, [])

  const currentYear = years.find(y => y.is_current)
  // The destination for promotions is the next planned year (not yet active).
  // A completed year is never a valid destination.
  const nextYear = years.find(y => y.status === 'planned')
  const currentTerms = terms.filter(t => t.academic_year_id === currentYear?.id)
    .sort((a, b) => new Date(a.start_date) - new Date(b.start_date))
  // Students promote FROM the current active year INTO the planned next year.
  const sourceClasses = currentYear ? classes.filter(c => c.academic_year_id === currentYear.id) : []
  const targetClasses = nextYear ? classes.filter(c => c.academic_year_id === nextYear.id) : []

  const handleCreateYear = async (e) => {
    e.preventDefault()
    try {
      await api.post('/classes/academic-years', yearForm)
      toast.success('Planned academic year created — add class sections when ready')
      setShowNewYear(false)
      setYearForm({ name: '', start_date: '', end_date: '' })
      load(); loadTerms()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to start new academic year') }
  }

  const handleAddTerm = async (e) => {
    e.preventDefault()
    if (!currentYear) return
    try {
      await api.post('/classes/terms', { ...termForm, academic_year_id: currentYear.id })
      toast.success('Term added')
      setShowAddTerm(false)
      setTermForm(EMPTY_TERM)
      loadTerms()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to add term') }
  }

  const startEditTerm = (t) => {
    setEditingTermId(t.id)
    setEditTermForm({ name: t.name, start_date: t.start_date?.split('T')[0] || '', end_date: t.end_date?.split('T')[0] || '' })
  }

  const handleSaveTerm = async (id) => {
    try {
      await api.put(`/classes/terms/${id}`, editTermForm)
      toast.success('Term updated')
      setEditingTermId(null)
      loadTerms()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to update term') }
  }

  const handleSetCurrentTerm = async (id) => {
    try {
      await api.put(`/classes/terms/${id}/set-current`)
      toast.success('Current term updated')
      loadTerms()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to set current term') }
  }

  const handleDeleteTerm = async (id) => {
    try {
      await api.delete(`/classes/terms/${id}`)
      toast.success('Term deleted')
      loadTerms()
    } catch (err) { toast.error(err.response?.data?.error || 'Cannot delete — term has linked records') }
  }

  const loadRoster = (classId) => {
    setSourceClassId(classId)
    setDecisions({})
    if (!classId) { setRoster([]); return }
    setLoadingRoster(true)
    api.get(`/classes/${classId}/roster`).then(r => setRoster(r.data)).catch(() => setRoster([])).finally(() => setLoadingRoster(false))
  }

  const setDecision = (studentId, patch) => setDecisions(prev => ({ ...prev, [studentId]: { ...prev[studentId], ...patch } }))

  const promoteAllTo = (targetClassId) => {
    const next = {}
    roster.forEach(s => { next[s.id] = { action: 'promote', target_class_id: targetClassId } })
    setDecisions(next)
  }

  const handleSubmit = async () => {
    const promotions = []
    const withdrawals = []
    for (const s of roster) {
      const d = decisions[s.id]
      if (!d || !d.action) continue
      if (d.action === 'withdraw') withdrawals.push(s.id)
      else if (d.target_class_id) promotions.push({ student_id: s.id, target_class_id: d.target_class_id })
    }
    if (promotions.length === 0 && withdrawals.length === 0) return toast.error('No decisions made yet')
    setSubmitting(true)
    try {
      const res = await api.post('/classes/promote', { promotions, withdrawals })
      toast.success(`${res.data.promoted} promoted, ${res.data.withdrawn} withdrawn`)
      loadRoster(sourceClassId)
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to process promotions') }
    finally { setSubmitting(false) }
  }

  const handleCopyClasses = async () => {
    if (!nextYear) return
    setCopyingClasses(true)
    try {
      const res = await api.post(`/classes/academic-years/${nextYear.id}/copy-classes`)
      toast.success(`${res.data.copied} class section${res.data.copied !== 1 ? 's' : ''} copied to ${nextYear.name}`)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to copy class sections') }
    finally { setCopyingClasses(false) }
  }

  const decidedCount = Object.values(decisions).filter(d => d?.action).length

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div>
          <h1 className="page-title">Academic Year & Promotions</h1>
          <p className="page-subtitle">Manage terms and move students between year groups</p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowNewYear(!showNewYear)}>
          <Calendar size={15} strokeWidth={2} /> Start new academic year
        </button>
      </div>

      {showNewYear && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">New Academic Year</span></div>
          <div className="card-body">
            <p className="text-muted text-sm" style={{ marginBottom: 14 }}>
              Creates a planned academic year with the dates and terms you specify. Class sections for the new year must be added separately after the year is created.
            </p>
            <form onSubmit={handleCreateYear}>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Year Name *</label><input className="form-control" placeholder="e.g. 2027" required value={yearForm.name} onChange={e => setYearForm({ ...yearForm, name: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Start Date *</label><input className="form-control" type="date" required value={yearForm.start_date} onChange={e => setYearForm({ ...yearForm, start_date: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">End Date *</label><input className="form-control" type="date" required value={yearForm.end_date} onChange={e => setYearForm({ ...yearForm, end_date: e.target.value })} /></div>
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Start new year</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowNewYear(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Academic Calendar ── */}
      {currentYear && (
        <div className="card mb-4">
          <div className="card-header">
            <span className="card-title">
              Academic Calendar — <span style={{ color: 'var(--blue)' }}>{currentYear.name}</span>
              <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--muted)', fontWeight: 400 }}>
                {fmtDate(currentYear.start_date)} – {fmtDate(currentYear.end_date)}
              </span>
            </span>
            <button className="btn btn-ghost btn-sm" onClick={() => { setShowAddTerm(!showAddTerm); setTermForm(EMPTY_TERM) }}>
              <Plus size={13} strokeWidth={2} /> Add term
            </button>
          </div>
          <div className="card-body" style={{ padding: 0 }}>
            {showAddTerm && (
              <form onSubmit={handleAddTerm} style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)', background: 'var(--bg)' }}>
                <div className="form-row" style={{ marginBottom: 0 }}>
                  <div className="form-group" style={{ minWidth: 120 }}>
                    <label className="form-label">Term Name *</label>
                    <input className="form-control" placeholder="e.g. Term 2" required value={termForm.name} onChange={e => setTermForm({ ...termForm, name: e.target.value })} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Start Date *</label>
                    <input className="form-control" type="date" required value={termForm.start_date} onChange={e => setTermForm({ ...termForm, start_date: e.target.value })} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">End Date *</label>
                    <input className="form-control" type="date" required value={termForm.end_date} onChange={e => setTermForm({ ...termForm, end_date: e.target.value })} />
                  </div>
                  <div className="form-group" style={{ justifyContent: 'flex-end', display: 'flex', alignItems: 'flex-end', gap: 6 }}>
                    <button type="submit" className="btn btn-primary btn-sm">Add</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowAddTerm(false)}>Cancel</button>
                  </div>
                </div>
              </form>
            )}

            {currentTerms.length === 0 && !showAddTerm ? (
              <p style={{ padding: '16px 20px', color: 'var(--muted)', fontSize: 13 }}>No terms set up yet. Add Term 1, 2, and 3 above.</p>
            ) : (
              <div className="table-wrap promotions-terms-wrap">
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: '#F8FAFC' }}>
                    <th style={{ padding: '9px 20px', textAlign: 'left', fontWeight: 600, fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.05em' }}>Term</th>
                    <th style={{ padding: '9px 14px', textAlign: 'left', fontWeight: 600, fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.05em' }}>Start</th>
                    <th style={{ padding: '9px 14px', textAlign: 'left', fontWeight: 600, fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.05em' }}>End</th>
                    <th style={{ padding: '9px 14px', textAlign: 'left', fontWeight: 600, fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.05em' }}>Status</th>
                    <th style={{ padding: '9px 14px' }}></th>
                  </tr>
                </thead>
                <tbody>
                  {currentTerms.map(t => (
                    <tr key={t.id} style={{ borderTop: '1px solid var(--border)' }}>
                      {editingTermId === t.id ? (
                        <>
                          <td style={{ padding: '8px 20px' }}>
                            <input className="form-control" style={{ fontSize: 13 }} value={editTermForm.name} onChange={e => setEditTermForm({ ...editTermForm, name: e.target.value })} />
                          </td>
                          <td style={{ padding: '8px 14px' }}>
                            <input className="form-control" type="date" style={{ fontSize: 13 }} value={editTermForm.start_date} onChange={e => setEditTermForm({ ...editTermForm, start_date: e.target.value })} />
                          </td>
                          <td style={{ padding: '8px 14px' }}>
                            <input className="form-control" type="date" style={{ fontSize: 13 }} value={editTermForm.end_date} onChange={e => setEditTermForm({ ...editTermForm, end_date: e.target.value })} />
                          </td>
                          <td style={{ padding: '8px 14px' }} />
                          <td style={{ padding: '8px 14px' }}>
                            <div className="flex gap-2">
                              <button className="btn btn-primary btn-sm" onClick={() => handleSaveTerm(t.id)}><Check size={12} strokeWidth={2} /> Save</button>
                              <button className="btn btn-ghost btn-sm" onClick={() => setEditingTermId(null)}><X size={12} strokeWidth={2} /></button>
                            </div>
                          </td>
                        </>
                      ) : (
                        <>
                          <td style={{ padding: '11px 20px', fontWeight: 600, color: 'var(--ink)' }}>{t.name}</td>
                          <td style={{ padding: '11px 14px', color: 'var(--muted)' }}>{fmtDate(t.start_date)}</td>
                          <td style={{ padding: '11px 14px', color: 'var(--muted)' }}>{fmtDate(t.end_date)}</td>
                          <td style={{ padding: '11px 14px' }}>
                            {t.is_current
                              ? <span className="badge badge-green">Current</span>
                              : <span className="badge badge-gray">Inactive</span>}
                          </td>
                          <td style={{ padding: '11px 14px' }}>
                            <div className="flex gap-2" style={{ justifyContent: 'flex-end' }}>
                              {!t.is_current && (
                                <button className="btn btn-ghost btn-sm" title="Set as current term" onClick={() => handleSetCurrentTerm(t.id)}>
                                  <Star size={12} strokeWidth={2} /> Set current
                                </button>
                              )}
                              <button className="btn btn-ghost btn-sm" onClick={() => startEditTerm(t)}>
                                <Pencil size={12} strokeWidth={2} /> Edit
                              </button>
                              {!t.is_current && (
                                <button className="btn btn-ghost btn-sm" style={{ color: 'var(--red)' }} onClick={() => handleDeleteTerm(t.id)}>
                                  <X size={12} strokeWidth={2} />
                                </button>
                              )}
                            </div>
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table></div>
            )}
          </div>
        </div>
      )}

      {/* ── Promotion workflow ── */}
      <div className="stat-grid">
        <div className="stat-card"><div className="stat-label">Promoting From</div><div className="stat-value">{currentYear?.name || '—'}</div></div>
        <div className="stat-card"><div className="stat-label">Promoting To</div><div className="stat-value">{nextYear?.name || 'No planned year'}</div></div>
      </div>

      {!nextYear ? (
        <div className="empty">
          <div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}><ArrowUpCircle size={32} strokeWidth={1.5} /></div>
          <div className="empty-title">No planned academic year to promote students into</div>
          <p className="text-muted text-sm">Start a new academic year above, then add class sections to it before running promotions.</p>
        </div>
      ) : (
        <>
          <div className="flex gap-2 mb-4 items-center">
            <select className="form-control" style={{ maxWidth: 260 }} value={sourceClassId} onChange={e => loadRoster(e.target.value)}>
              <option value="">Select a class to promote from ({currentYear?.name})</option>
              {sourceClasses.map(c => <option key={c.id} value={c.id}>{c.name} — {c.grade_name}</option>)}
            </select>
            {sourceClassId && targetClasses.length === 0 && (
              <div className="flex items-center gap-3">
                <span className="text-sm" style={{ color: 'var(--red)' }}>
                  ⚠ {nextYear?.name} has no class sections yet.
                </span>
                <button className="btn btn-primary btn-sm" onClick={handleCopyClasses} disabled={copyingClasses}>
                  {copyingClasses ? 'Copying…' : `Copy classes from ${currentYear?.name}`}
                </button>
              </div>
            )}
            {sourceClassId && targetClasses.length > 0 && (
              <>
                <span className="text-muted text-sm">Quick action:</span>
                <select className="form-control" style={{ maxWidth: 220 }} onChange={e => e.target.value && promoteAllTo(e.target.value)} defaultValue="">
                  <option value="">Promote all to… ({nextYear?.name})</option>
                  {targetClasses.map(c => <option key={c.id} value={c.id}>{c.name} — {c.grade_name}</option>)}
                </select>
              </>
            )}
          </div>

          {sourceClassId && (
            <div className="card">
              <div className="card-header">
                <span className="card-title">Roster — {decidedCount}/{roster.length} decided</span>
                <button className="btn btn-primary btn-sm" onClick={handleSubmit} disabled={submitting || decidedCount === 0}>
                  {submitting ? 'Processing...' : 'Apply decisions'}
                </button>
              </div>
              <div className="table-wrap">
                <table style={{ minWidth: 440 }}>
                  <thead><tr><th>Student</th><th>Average</th><th>Decision</th><th>Target Class</th></tr></thead>
                  <tbody>
                    {loadingRoster ? (
                      <tr><td colSpan={4} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</td></tr>
                    ) : roster.length === 0 ? (
                      <tr><td colSpan={4} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No active students in this class</td></tr>
                    ) : roster.map(s => {
                      const d = decisions[s.id] || {}
                      return (
                        <tr key={s.id}>
                          <td>
                            <div className="flex items-center gap-2">
                              <div style={{ width: 26, height: 26, borderRadius: '50%', overflow: 'hidden', background: '#F1F5F9', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)' }}>
                                {s.photo_url ? <img src={resolveMediaUrl(s.photo_url)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <User size={13} strokeWidth={1.75} />}
                              </div>
                              <span style={{ fontWeight: 600, color: 'var(--ink)' }}>{s.first_name} {s.last_name}</span>
                            </div>
                          </td>
                          <td>{s.average !== null ? `${s.average}%` : '—'}</td>
                          <td>
                            <select className="form-control" style={{ minWidth: 140, fontSize: 12 }} value={d.action || ''} onChange={e => setDecision(s.id, { action: e.target.value })}>
                              <option value="">— No decision —</option>
                              <option value="promote">Promote</option>
                              <option value="repeat">Repeat grade</option>
                              <option value="withdraw">Withdraw / graduate</option>
                            </select>
                          </td>
                          <td>
                            {(d.action === 'promote' || d.action === 'repeat') && (
                              <select className="form-control" style={{ minWidth: 160, fontSize: 12 }} value={d.target_class_id || ''} onChange={e => setDecision(s.id, { target_class_id: e.target.value })}>
                                <option value="">Select class ({nextYear?.name})</option>
                                {targetClasses.map(c => <option key={c.id} value={c.id}>{c.name} — {c.grade_name}</option>)}
                              </select>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
