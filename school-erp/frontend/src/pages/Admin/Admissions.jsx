import { useState, useEffect, useCallback } from 'react'
import { Plus, Search, ChevronRight } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { useAuth } from '../../context/AuthContext'
import AdmissionDetail from './AdmissionDetail'

// ── Shared admissions workflow ────────────────────────────────────────────────
import ADMISSIONS_WORKFLOW from '../../../../shared/admissions-workflow.json'

const STAGE_CONFIG = ADMISSIONS_WORKFLOW.stages
const STAGE_COLORS = {
  neutral: 'badge-gray',
  info: 'badge-blue',
  warning: 'badge-amber',
  success: 'badge-green',
  error: 'badge-red',
}
const PIPELINE = ADMISSIONS_WORKFLOW.pipelineGroups

function fmt(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('en-ZM', { day: 'numeric', month: 'short', year: 'numeric' })
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function Admissions() {
  const { user } = useAuth()
  const [admissions, setAdmissions] = useState([])
  const [classes, setClasses] = useState([])
  const [loading, setLoading] = useState(true)
  const [pipelineTab, setPipelineTab] = useState('all')
  const [search, setSearch] = useState('')
  const [searchInput, setSearchInput] = useState('')

  // Detail panel
  const [detailId, setDetailId] = useState(null)

  // New application form
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({
    first_name: '', last_name: '', date_of_birth: '', gender: '',
    grade_applied: '', parent_name: '', parent_phone: '', parent_email: '', previous_school: '',
  })

  const load = useCallback(() => {
    setLoading(true)
    const params = {}
    if (search) params.search = search
    api.get('/admissions', { params })
      .then(r => setAdmissions(r.data))
      .catch(() => setAdmissions([]))
      .finally(() => setLoading(false))
  }, [search])

  useEffect(() => {
    load()
    const refreshTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load()
    }, ADMISSIONS_WORKFLOW.refreshIntervalMs)
    const refreshOnFocus = () => {
      if (document.visibilityState === 'visible') load()
    }
    window.addEventListener('focus', refreshOnFocus)
    return () => {
      window.clearInterval(refreshTimer)
      window.removeEventListener('focus', refreshOnFocus)
    }
  }, [load])
  useEffect(() => { api.get('/classes').then(r => setClasses(r.data)).catch(() => setClasses([])) }, [])

  // Debounced search
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput), 350)
    return () => clearTimeout(t)
  }, [searchInput])

  // Pipeline counts
  const counts = PIPELINE.reduce((acc, group) => {
    acc[group.key] = group.stages
      ? admissions.filter(a => group.stages.includes(a.stage)).length
      : admissions.length
    return acc
  }, {})

  // Filtered list by pipeline tab
  const activeGroup = PIPELINE.find(p => p.key === pipelineTab)
  const filtered = activeGroup?.stages
    ? admissions.filter(a => activeGroup.stages.includes(a.stage))
    : admissions

  const handleCreate = async (e) => {
    e.preventDefault()
    try {
      await api.post('/admissions', form)
      toast.success('Application submitted')
      setShowForm(false)
      setForm({ first_name: '', last_name: '', date_of_birth: '', gender: '', grade_applied: '', parent_name: '', parent_phone: '', parent_email: '', previous_school: '' })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to submit application') }
  }

  const countStages = stages => admissions.filter(a => stages.includes(a.stage)).length
  const summaryItems = [
    [countStages(['enquiry', 'submitted']), 'new enquiries'],
    [countStages(['under_review']), 'in review'],
    [countStages(['assessment_invited', 'assessment_scheduled', 'assessment_completed']), 'in assessment'],
    [countStages(['documents_required']), 'at document review'],
    [countStages(['decision_pending']), 'awaiting decision'],
    [countStages(['registration_pending', 'enrolment_pending']), 'awaiting registration payment'],
    [countStages(['class_placement_pending']), 'awaiting class placement'],
  ].filter(([count]) => count > 0)
  const summaryText = summaryItems.length
    ? summaryItems.map(([count, label]) => `${count} ${label}`).join(' · ')
    : (admissions.some(a => a.stage === 'enrolled') ? 'Applications are up to date' : 'No active applications')

  return (
    <div>
      {/* Header */}
      <div className="page-header flex justify-between items-center" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h1 className="page-title">Admissions</h1>
          <p className="page-subtitle">{summaryText}</p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}>
          <Plus size={15} strokeWidth={2} /> New Application
        </button>
      </div>

      {/* New application form */}
      {showForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">New Admission Application</span></div>
          <div className="card-body">
            <form onSubmit={handleCreate}>
              <div className="form-row">
                <div className="form-group"><label className="form-label">First Name *</label><input className="form-control" required value={form.first_name} onChange={e => setForm({ ...form, first_name: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Last Name *</label><input className="form-control" required value={form.last_name} onChange={e => setForm({ ...form, last_name: e.target.value })} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Grade Applied</label>
                  <select className="form-control" value={form.grade_applied} onChange={e => setForm({ ...form, grade_applied: e.target.value })}>
                    <option value="">Select grade</option>
                    {['Reception', 'Year 1', 'Year 2', 'Year 3', 'Year 4', 'Year 5', 'Year 6', 'Year 7', 'Year 8', 'Year 9', 'Year 10', 'Year 11', 'Year 12'].map(g => <option key={g}>{g}</option>)}
                  </select>
                </div>
                <div className="form-group"><label className="form-label">Date of Birth</label><input className="form-control" type="date" value={form.date_of_birth} onChange={e => setForm({ ...form, date_of_birth: e.target.value })} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Parent / Guardian Name *</label><input className="form-control" required value={form.parent_name} onChange={e => setForm({ ...form, parent_name: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Parent Phone</label><input className="form-control" placeholder="+260 9XX XXX XXX" value={form.parent_phone} onChange={e => setForm({ ...form, parent_phone: e.target.value })} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Parent Email</label><input className="form-control" type="email" value={form.parent_email} onChange={e => setForm({ ...form, parent_email: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Previous School</label><input className="form-control" value={form.previous_school} onChange={e => setForm({ ...form, previous_school: e.target.value })} /></div>
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Submit application</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pipeline tabs + search */}
      <div className="admissions-filters" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 0 }}>
        <div className="admissions-pipeline-scroll" style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {PIPELINE.map(group => (
            <button
              key={group.key}
              onClick={() => setPipelineTab(group.key)}
              style={{
                padding: '6px 12px',
                fontSize: 13,
                borderRadius: 6,
                border: '1px solid',
                borderColor: pipelineTab === group.key ? 'var(--accent)' : 'var(--border)',
                background: pipelineTab === group.key ? 'var(--accent)' : 'var(--surface)',
                color: pipelineTab === group.key ? '#fff' : counts[group.key] > 0 ? 'var(--ink)' : 'var(--muted)',
                cursor: 'pointer',
                fontWeight: pipelineTab === group.key ? 600 : 400,
                display: 'flex', alignItems: 'center', gap: 5,
              }}
            >
              {group.label}
              {counts[group.key] > 0 && (
                <span style={{
                  background: pipelineTab === group.key ? 'rgba(255,255,255,0.25)' : 'var(--bg)',
                  color: pipelineTab === group.key ? '#fff' : 'var(--ink)',
                  borderRadius: 10, padding: '0 6px', fontSize: 11, fontWeight: 600,
                }}>
                  {counts[group.key]}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="admissions-search" style={{ position: 'relative' }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--muted)' }} />
          <input
            className="form-control"
            placeholder="Search name, reference, email…"
            value={searchInput}
            onChange={e => setSearchInput(e.target.value)}
            style={{ paddingLeft: 32, minWidth: 240 }}
          />
        </div>
      </div>

      {/* Table */}
      <div className="admissions-desktop-table card" style={{ marginTop: 12 }}>
        <div className="table-wrap">
          <table style={{ minWidth: 680 }}>
            <thead>
              <tr>
                <th>Applicant</th>
                <th>Reference</th>
                <th>Grade</th>
                <th>Parent / Guardian</th>
                <th>Applied</th>
                <th>Stage</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading…</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No applications{search ? ` matching "${search}"` : ''}</td></tr>
              ) : filtered.map(a => (
                <tr
                  key={a.id}
                  onClick={() => setDetailId(a.id)}
                  style={{ cursor: 'pointer' }}
                  className="hover:bg-muted"
                >
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>
                    {a.first_name} {a.last_name}
                    {a.document_count > 0 && (
                      <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 400, marginLeft: 6 }}>
                        📎 {a.document_count}
                      </span>
                    )}
                  </td>
                  <td style={{ fontSize: 12, fontFamily: 'monospace', color: 'var(--muted)' }}>
                    {a.application_reference || '—'}
                  </td>
                  <td style={{ fontSize: 13 }}>{a.grade_applied || '—'}</td>
                  <td style={{ fontSize: 13 }}>
                    <div>{a.parent_name || '—'}</div>
                    {a.parent_phone && <div style={{ fontSize: 11, color: 'var(--muted)' }}>{a.parent_phone}</div>}
                  </td>
                  <td style={{ fontSize: 12, color: 'var(--muted)' }}>{fmt(a.applied_at)}</td>
                  <td>
                    <span className={`badge ${STAGE_COLORS[STAGE_CONFIG[a.stage]?.variant] || 'badge-gray'}`} style={{ whiteSpace: 'nowrap' }}>
                      {STAGE_CONFIG[a.stage]?.label || a.stage}
                    </span>
                  </td>
                  <td onClick={e => e.stopPropagation()}>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => setDetailId(a.id)}
                      style={{ fontSize: 12 }}
                    >
                      View
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mobile application cards: easier to open and scan than a wide table. */}
      <div className="admissions-mobile-list" aria-label="Admission applications">
        {loading ? (
          <div className="card" style={{ padding: 24, textAlign: 'center', color: 'var(--muted)' }}>Loading applications…</div>
        ) : filtered.length === 0 ? (
          <div className="card" style={{ padding: 24, textAlign: 'center', color: 'var(--muted)' }}>No applications{search ? ` matching "${search}"` : ''}</div>
        ) : filtered.map(a => (
          <article key={a.id} className="admissions-mobile-card">
            <button type="button" className="admissions-mobile-card-button" onClick={() => setDetailId(a.id)} aria-label={`Open application for ${a.first_name} ${a.last_name}`}>
              <div className="admissions-mobile-card-top">
                <div>
                  <strong>{a.first_name} {a.last_name}</strong>
                  <span>{a.application_reference || 'Application record'}</span>
                </div>
                <ChevronRight size={19} aria-hidden="true"/>
              </div>
              <div className="admissions-mobile-card-meta">
                <span className={`badge ${STAGE_COLORS[STAGE_CONFIG[a.stage]?.variant] || 'badge-gray'}`}>{STAGE_CONFIG[a.stage]?.label || a.stage}</span>
                <span>{a.grade_applied || 'Grade not selected'}</span>
                <span>{fmt(a.applied_at)}</span>
              </div>
              <div className="admissions-mobile-card-parent">
                <span>Parent / Guardian</span>
                <strong>{a.parent_name || 'Not provided'}</strong>
                {a.parent_phone && <span>{a.parent_phone}</span>}
              </div>
              <span className="admissions-mobile-open-label">Tap to open application details</span>
            </button>
          </article>
        ))}
      </div>

      {/* Detail panel */}
      {detailId && (
        <AdmissionDetail
          admissionId={detailId}
          classes={classes}
          onClose={() => setDetailId(null)}
          onUpdated={load}
        />
      )}
    </div>
  )
}
