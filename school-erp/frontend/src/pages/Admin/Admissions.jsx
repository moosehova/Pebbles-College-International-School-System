import { useState, useEffect, useCallback } from 'react'
import { Plus, Search } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { useAuth } from '../../context/AuthContext'
import AdmissionDetail from './AdmissionDetail'

// ── Constants ─────────────────────────────────────────────────────────────────

const STAGE_LABELS = {
  enquiry:              'Enquiry Received',
  assessment_invited:   'Assessment Invited',
  submitted:            'Submitted',
  under_review:         'Under Review',
  documents_required:   'Documents Required',
  assessment_scheduled: 'Assessment Scheduled',
  assessment_completed: 'Assessment Completed',
  decision_pending:     'Decision Pending',
  approved:             'Approved',
  enrolment_pending:    'Registration Pending',
  enrolled:             'Enrolled',
  rejected:             'Rejected',
  waitlisted:           'Waitlisted',
}

const STAGE_COLORS = {
  enquiry:              'badge-blue',
  assessment_invited:   'badge-amber',
  submitted:            'badge-gray',
  under_review:         'badge-blue',
  documents_required:   'badge-amber',
  assessment_scheduled: 'badge-blue',
  assessment_completed: 'badge-blue',
  decision_pending:     'badge-amber',
  approved:             'badge-green',
  enrolment_pending:    'badge-amber',
  enrolled:             'badge-green',
  rejected:             'badge-red',
  waitlisted:           'badge-blue',
}

// Pipeline group definitions: each has a tab label and the stages it covers
const PIPELINE = [
  { key: 'all',              label: 'All',              stages: null },
  { key: 'inbox',            label: 'Enquiries & Inbox', stages: ['enquiry', 'submitted'] },
  { key: 'in_review',        label: 'In Review',        stages: ['under_review', 'documents_required', 'assessment_scheduled', 'assessment_completed', 'decision_pending'] },
  { key: 'approved',         label: 'Approved',         stages: ['approved'] },
  { key: 'enrolment',        label: 'Registration Pending', stages: ['enrolment_pending'] },
  { key: 'enrolled',         label: 'Enrolled',         stages: ['enrolled'] },
  { key: 'declined',         label: 'Declined',         stages: ['rejected', 'waitlisted'] },
]

function fmt(d) {
  if (!d) return '—'
  return new Date(d).toLocaleDateString('en-ZM', { day: 'numeric', month: 'short', year: 'numeric' })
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

  useEffect(() => { load() }, [load])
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

  const pendingCount = admissions.filter(a => ['enquiry', 'submitted'].includes(a.stage)).length
  const enrolmentCount = admissions.filter(a => a.stage === 'enrolment_pending').length

  return (
    <div>
      {/* Header */}
      <div className="page-header flex justify-between items-center" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h1 className="page-title">Admissions</h1>
          <p className="page-subtitle">
            {pendingCount > 0 && <>{pendingCount} new enquir{pendingCount !== 1 ? 'ies' : 'y'} to review</>}
            {pendingCount > 0 && enrolmentCount > 0 && ' · '}
            {enrolmentCount > 0 && <>{enrolmentCount} awaiting class placement</>}
            {pendingCount === 0 && enrolmentCount === 0 && 'All applications up to date'}
          </p>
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
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 0 }}>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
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
        <div style={{ position: 'relative' }}>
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
      <div className="card" style={{ marginTop: 12 }}>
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
                    <span className={`badge ${STAGE_COLORS[a.stage] || 'badge-gray'}`} style={{ textTransform: 'capitalize', whiteSpace: 'nowrap' }}>
                      {STAGE_LABELS[a.stage] || a.stage}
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
