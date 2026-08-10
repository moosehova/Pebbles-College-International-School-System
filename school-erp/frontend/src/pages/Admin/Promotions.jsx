import { useState, useEffect } from 'react'
import { ArrowUpCircle, Calendar, User } from 'lucide-react'
import api, { resolveMediaUrl } from '../../utils/api'
import toast from 'react-hot-toast'

export default function Promotions() {
  const [years, setYears] = useState([])
  const [classes, setClasses] = useState([])
  const [showNewYear, setShowNewYear] = useState(false)
  const [yearForm, setYearForm] = useState({ name: '', start_date: '', end_date: '' })

  const [sourceClassId, setSourceClassId] = useState('')
  const [roster, setRoster] = useState([])
  const [loadingRoster, setLoadingRoster] = useState(false)
  const [decisions, setDecisions] = useState({}) // student_id -> { action: 'promote'|'repeat'|'withdraw', target_class_id }
  const [submitting, setSubmitting] = useState(false)

  const load = () => {
    api.get('/classes/academic-years').then(r => setYears(r.data)).catch(() => setYears([]))
    api.get('/classes').then(r => setClasses(r.data)).catch(() => setClasses([]))
  }
  useEffect(() => { load() }, [])

  const currentYear = years.find(y => y.is_current)
  const outgoingYear = years.find(y => !y.is_current) // most recent non-current, since sorted desc
  const sourceClasses = outgoingYear ? classes.filter(c => c.academic_year_id === outgoingYear.id) : []
  const targetClasses = currentYear ? classes.filter(c => c.academic_year_id === currentYear.id) : []

  const handleCreateYear = async (e) => {
    e.preventDefault()
    try {
      await api.post('/classes/academic-years', yearForm)
      toast.success('New academic year started — class sections copied over')
      setShowNewYear(false)
      setYearForm({ name: '', start_date: '', end_date: '' })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to start new academic year') }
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

  const decidedCount = Object.values(decisions).filter(d => d?.action).length

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div><h1 className="page-title">Promotions</h1><p className="page-subtitle">Move students up a grade, hold them back, or graduate/withdraw them</p></div>
        <button className="btn btn-primary" onClick={() => setShowNewYear(!showNewYear)}><Calendar size={15} strokeWidth={2} /> Start new academic year</button>
      </div>

      {showNewYear && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">New Academic Year</span></div>
          <div className="card-body">
            <p className="text-muted text-sm" style={{ marginBottom: 14 }}>This copies every current class section (name, grade, capacity, form teacher) into the new year, so you'll have somewhere to promote students into.</p>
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

      <div className="stat-grid">
        <div className="stat-card"><div className="stat-label">Current Academic Year</div><div className="stat-value">{currentYear?.name || '—'}</div></div>
        <div className="stat-card"><div className="stat-label">Promoting From</div><div className="stat-value">{outgoingYear?.name || 'No prior year'}</div></div>
      </div>

      {!outgoingYear ? (
        <div className="empty">
          <div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}><ArrowUpCircle size={32} strokeWidth={1.5} /></div>
          <div className="empty-title">No prior academic year to promote from yet</div>
          <p className="text-muted text-sm">Start a new academic year above once you're ready to promote students — that creates the "from" and "to" years this page needs.</p>
        </div>
      ) : (
        <>
          <div className="flex gap-2 mb-4 items-center">
            <select className="form-control" style={{ maxWidth: 260 }} value={sourceClassId} onChange={e => loadRoster(e.target.value)}>
              <option value="">Select a class to promote ({outgoingYear.name})</option>
              {sourceClasses.map(c => <option key={c.id} value={c.id}>{c.name} — {c.grade_name}</option>)}
            </select>
            {sourceClassId && targetClasses.length > 0 && (
              <>
                <span className="text-muted text-sm">Quick action:</span>
                <select className="form-control" style={{ maxWidth: 220 }} onChange={e => e.target.value && promoteAllTo(e.target.value)} defaultValue="">
                  <option value="">Promote all to…</option>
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
                <table>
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
                                <option value="">Select target class</option>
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
