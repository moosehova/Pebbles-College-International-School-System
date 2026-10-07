import { useState, useEffect } from 'react'
import { Plus, ChevronLeft, Trash2, BookMarked } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const fmtDate = d => d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'
const isOverdue = d => d && new Date(d) < new Date() && new Date(d).toDateString() !== new Date().toDateString()

const SUB_STATUS = ['not_submitted', 'submitted', 'late', 'reviewed']
const subBadgeColor = s => ({ not_submitted: 'amber', submitted: 'blue', late: 'red', reviewed: 'green' }[s] || 'amber')
const subLabel = s => ({ not_submitted: 'Not submitted', submitted: 'Submitted', late: 'Late', reviewed: 'Reviewed' }[s] || s)

const EMPTY_FORM = { title: '', description: '', type: 'homework', due_date: '', status: 'active', subject_id: '', term_id: '', class_id: '' }

export default function TeacherHomework() {
  const [classes, setClasses] = useState([])
  const [subjects, setSubjects] = useState([])
  const [terms, setTerms] = useState([])
  const [classFilter, setClassFilter] = useState('')
  const [termFilter, setTermFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [homework, setHomework] = useState([])
  const [selected, setSelected] = useState(null)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [submissionEdits, setSubmissionEdits] = useState({})

  useEffect(() => {
    api.get('/classes').then(r => setClasses(r.data)).catch(() => {})
    api.get('/classes/subjects').then(r => setSubjects(r.data)).catch(() => {})
    api.get('/classes/terms').then(r => {
      setTerms(r.data)
      const current = r.data.find(t => t.is_current)
      if (current) {
        setTermFilter(current.id)
        setForm(f => ({ ...f, term_id: current.id }))
      }
    }).catch(() => {})
  }, [])

  const loadHomework = () => {
    const params = {}
    if (classFilter) params.class_id = classFilter
    if (termFilter) params.term_id = termFilter
    if (typeFilter) params.type = typeFilter
    api.get('/homework', { params }).then(r => setHomework(r.data)).catch(() => {})
  }

  useEffect(() => { loadHomework() }, [classFilter, termFilter, typeFilter])

  const openDetail = async (hw) => {
    try {
      const r = await api.get(`/homework/${hw.id}`)
      setSelected(r.data)
      const edits = {}
      r.data.submissions.forEach(s => {
        edits[s.student_id] = { status: s.status, teacher_comment: s.teacher_comment || '' }
      })
      setSubmissionEdits(edits)
    } catch {
      toast.error('Failed to load details')
    }
  }

  const handleCreate = async (e) => {
    e.preventDefault()
    if (!form.class_id || !form.title) return toast.error('Class and title are required')
    try {
      await api.post('/homework', form)
      toast.success('Homework created')
      setShowForm(false)
      setForm(f => ({ ...EMPTY_FORM, term_id: f.term_id }))
      loadHomework()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to create')
    }
  }

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this homework and all submission records?')) return
    try {
      await api.delete(`/homework/${id}`)
      toast.success('Deleted')
      if (selected?.id === id) setSelected(null)
      loadHomework()
    } catch {
      toast.error('Failed to delete')
    }
  }

  const saveSubmission = async (homeworkId, studentId) => {
    const edit = submissionEdits[studentId]
    if (!edit) return
    try {
      await api.put(`/homework/${homeworkId}/submissions/${studentId}`, edit)
      toast.success('Saved')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to save')
    }
  }

  const setEdit = (studentId, patch) =>
    setSubmissionEdits(prev => ({ ...prev, [studentId]: { ...prev[studentId], ...patch } }))

  if (selected) {
    const submitted = selected.submissions.filter(s => ['submitted', 'late', 'reviewed'].includes(submissionEdits[s.student_id]?.status || s.status)).length
    return (
      <div>
        <div className="page-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <button className="btn btn-ghost" onClick={() => setSelected(null)}>
              <ChevronLeft size={16} strokeWidth={2} /> Back
            </button>
            <div>
              <h1 className="page-title">{selected.title}</h1>
              <p className="page-subtitle">
                {selected.class_name}
                {selected.subject_name ? ` · ${selected.subject_name}` : ''}
                {selected.term_name ? ` · ${selected.term_name}` : ''}
                {selected.due_date ? ` · Due ${fmtDate(selected.due_date)}` : ''}
              </p>
            </div>
          </div>
        </div>

        {selected.description && (
          <div className="card mb-4">
            <div style={{ padding: '14px 20px', fontSize: 14, color: 'var(--ink)', lineHeight: 1.6 }}>
              {selected.description}
            </div>
          </div>
        )}

        <div className="card">
          <div className="card-header">
            <span className="card-title">Submissions</span>
            <span style={{ fontSize: 13, color: 'var(--muted)' }}>
              {submitted} / {selected.submissions.length} submitted
            </span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Status</th>
                  <th>Teacher comment</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {selected.submissions.length === 0 ? (
                  <tr>
                    <td colSpan={4} style={{ textAlign: 'center', padding: 40, color: 'var(--muted)' }}>
                      No students enrolled in this class
                    </td>
                  </tr>
                ) : selected.submissions.map(s => {
                  const edit = submissionEdits[s.student_id] || { status: s.status, teacher_comment: '' }
                  return (
                    <tr key={s.student_id}>
                      <td style={{ fontWeight: 600 }}>
                        {s.first_name} {s.last_name}
                        <div style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 400 }}>{s.student_number}</div>
                      </td>
                      <td>
                        <select
                          className="form-control"
                          style={{ width: 160 }}
                          value={edit.status}
                          onChange={e => setEdit(s.student_id, { status: e.target.value })}
                        >
                          {SUB_STATUS.map(st => (
                            <option key={st} value={st}>{subLabel(st)}</option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <input
                          className="form-control"
                          style={{ width: 220 }}
                          placeholder="Add feedback..."
                          value={edit.teacher_comment}
                          onChange={e => setEdit(s.student_id, { teacher_comment: e.target.value })}
                        />
                      </td>
                      <td>
                        <button className="btn btn-secondary btn-sm" onClick={() => saveSubmission(selected.id, s.student_id)}>
                          Save
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div>
          <h1 className="page-title">Homework</h1>
          <p className="page-subtitle">Manage homework and assignments</p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}>
          <Plus size={15} strokeWidth={2} /> New homework
        </button>
      </div>

      {showForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">New Homework</span></div>
          <div className="card-body">
            <form onSubmit={handleCreate}>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Title *</label>
                  <input className="form-control" required value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="e.g. Chapter 3 exercises" />
                </div>
                <div className="form-group">
                  <label className="form-label">Type</label>
                  <select className="form-control" value={form.type} onChange={e => {
                    const t = e.target.value
                    setForm(f => ({ ...f, type: t, term_id: t === 'holiday_lesson' ? '' : f.term_id }))
                  }}>
                    <option value="homework">Homework</option>
                    <option value="assignment">Assignment</option>
                    <option value="project">Project</option>
                    <option value="holiday_lesson">Holiday Lesson</option>
                  </select>
                  {form.type === 'holiday_lesson' && (
                    <div style={{ fontSize: 12, color: 'var(--amber)', marginTop: 4 }}>
                      Holiday lessons are shown to students outside of term time — no term needed.
                    </div>
                  )}
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">Description / Instructions</label>
                <textarea className="form-control" rows={3} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} placeholder="What should students do?" />
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Class *</label>
                  <select className="form-control" required value={form.class_id} onChange={e => setForm({ ...form, class_id: e.target.value })}>
                    <option value="">Select class</option>
                    {classes.map(c => <option key={c.id} value={c.id}>{c.name} — {c.grade_name}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Subject</label>
                  <select className="form-control" value={form.subject_id} onChange={e => setForm({ ...form, subject_id: e.target.value })}>
                    <option value="">Any subject</option>
                    {subjects.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Term</label>
                  <select className="form-control" value={form.term_id} onChange={e => setForm({ ...form, term_id: e.target.value })}>
                    <option value="">— No term —</option>
                    {terms.map(t => <option key={t.id} value={t.id}>{t.name} {t.year_name}{t.is_current ? ' (current)' : ''}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Due Date</label>
                  <input className="form-control" type="date" value={form.due_date} onChange={e => setForm({ ...form, due_date: e.target.value })} />
                </div>
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Create homework</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="flex gap-2 mb-4" style={{ flexWrap: 'wrap' }}>
        <select className="form-control" style={{ maxWidth: 220 }} value={classFilter} onChange={e => setClassFilter(e.target.value)}>
          <option value="">All classes</option>
          {classes.map(c => <option key={c.id} value={c.id}>{c.name} — {c.grade_name}</option>)}
        </select>
        {terms.length > 0 && (
          <select className="form-control" style={{ maxWidth: 180 }} value={termFilter} onChange={e => setTermFilter(e.target.value)}>
            <option value="">All terms</option>
            {terms.map(t => <option key={t.id} value={t.id}>{t.name} {t.year_name}</option>)}
          </select>
        )}
        <select className="form-control" style={{ maxWidth: 180 }} value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>
          <option value="">All types</option>
          <option value="homework">Homework</option>
          <option value="assignment">Assignment</option>
          <option value="project">Project</option>
          <option value="holiday_lesson">Holiday Lessons</option>
        </select>
      </div>

      <div className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Title</th>
                <th>Type</th>
                <th>Class</th>
                <th>Subject</th>
                <th>Due Date</th>
                <th>Submitted</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {homework.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 56, color: 'var(--muted)' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                      <BookMarked size={32} strokeWidth={1.5} />
                      <span>No homework yet. Click "New homework" to get started.</span>
                    </div>
                  </td>
                </tr>
              ) : homework.map(hw => {
                const overdue = isOverdue(hw.due_date) && hw.status === 'active'
                return (
                  <tr key={hw.id}>
                    <td style={{ fontWeight: 600 }}>{hw.title}</td>
                    <td>
                      <span className="badge badge-blue" style={{ textTransform: 'capitalize' }}>
                        {hw.type.replace('_', ' ')}
                      </span>
                    </td>
                    <td style={{ fontSize: 13 }}>{hw.class_name}</td>
                    <td style={{ fontSize: 13, color: 'var(--muted)' }}>{hw.subject_name || '—'}</td>
                    <td style={{ fontSize: 13, color: overdue ? 'var(--red)' : 'inherit' }}>
                      {fmtDate(hw.due_date)}
                      {overdue && <div style={{ fontSize: 11 }}>Overdue</div>}
                    </td>
                    <td style={{ fontSize: 13 }}>
                      {hw.submitted_count}/{hw.total_students}
                    </td>
                    <td>
                      <div className="flex gap-1">
                        <button className="btn btn-secondary btn-sm" onClick={() => openDetail(hw)}>
                          Submissions
                        </button>
                        <button
                          className="btn btn-ghost btn-sm"
                          style={{ color: 'var(--red)', padding: '4px 8px' }}
                          onClick={() => handleDelete(hw.id)}
                        >
                          <Trash2 size={14} strokeWidth={2} />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
