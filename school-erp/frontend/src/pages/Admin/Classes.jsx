import { useState, useEffect } from 'react'
import { X, CheckCircle, Circle, Plus, Pencil, Check } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { useConfirm } from '../../context/ConfirmContext'

export default function Classes() {
  const confirm = useConfirm()
  const [academicYears, setAcademicYears] = useState([])
  const [terms, setTerms] = useState([])
  const [gradeLevels, setGradeLevels] = useState([])
  const [subjects, setSubjects] = useState([])
  const [classes, setClasses] = useState([])
  const [staff, setStaff] = useState([])
  const [loading, setLoading] = useState(true)

  const [yearForm, setYearForm] = useState({ name: '', start_date: '', end_date: '' })
  const [showYearForm, setShowYearForm] = useState(false)
  const [termForm, setTermForm] = useState({ name: '', start_date: '', end_date: '', academic_year_id: '' })
  const [showTermForm, setShowTermForm] = useState(false)
  const [gradeForm, setGradeForm] = useState({ name: '', sort_order: '' })
  const [subjectForm, setSubjectForm] = useState({ name: '', code: '', department: '' })
  const [classForm, setClassForm] = useState({ name: '', grade_level_id: '', capacity: 40 })
  const [editingClass, setEditingClass] = useState(null)
  const [editForm, setEditForm] = useState({ name: '', grade_level_id: '', capacity: 40 })

  const currentYear = academicYears.find(y => y.is_current)
  const currentTerm = terms.find(t => t.is_current)

  const load = () => {
    api.get('/classes/academic-years').then(r => setAcademicYears(r.data)).catch(() => setAcademicYears([]))
    api.get('/classes/terms').then(r => setTerms(r.data)).catch(() => setTerms([]))
    api.get('/classes/grade-levels').then(r => setGradeLevels(r.data)).catch(() => setGradeLevels([]))
    api.get('/classes/subjects').then(r => setSubjects(r.data)).catch(() => setSubjects([]))
    api.get('/classes').then(r => setClasses(r.data)).catch(() => setClasses([])).finally(() => setLoading(false))
    api.get('/staff').then(r => setStaff(r.data)).catch(() => setStaff([]))
  }

  useEffect(() => { load() }, [])

  const handleCreateYear = async (e) => {
    e.preventDefault()
    try {
      await api.post('/classes/academic-years', yearForm)
      toast.success('Academic year created — Term 1 added automatically')
      setYearForm({ name: '', start_date: '', end_date: '' })
      setShowYearForm(false)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to create academic year') }
  }

  const handleCreateTerm = async (e) => {
    e.preventDefault()
    if (!termForm.academic_year_id) return toast.error('Select an academic year first')
    try {
      await api.post('/classes/terms', termForm)
      toast.success('Term added')
      setTermForm({ name: '', start_date: '', end_date: '', academic_year_id: '' })
      setShowTermForm(false)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to add term') }
  }

  const handleSetCurrentTerm = async (termId) => {
    try {
      await api.put(`/classes/terms/${termId}/set-current`)
      toast.success('Current term updated')
      load()
    } catch { toast.error('Failed to update current term') }
  }

  const handleAssignFormTeacher = async (classId, formTeacherId) => {
    try {
      await api.put(`/classes/${classId}`, { form_teacher_id: formTeacherId || null })
      toast.success('Form teacher updated')
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to update form teacher') }
  }

  const handleAddGrade = async (e) => {
    e.preventDefault()
    try {
      await api.post('/classes/grade-levels', gradeForm)
      toast.success('Grade level added')
      setGradeForm({ name: '', sort_order: '' })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to add grade level') }
  }

  const handleAddSubject = async (e) => {
    e.preventDefault()
    try {
      await api.post('/classes/subjects', subjectForm)
      toast.success('Subject added')
      setSubjectForm({ name: '', code: '', department: '' })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to add subject') }
  }

  const handleDeleteSubject = async (id) => {
    try {
      await api.delete(`/classes/subjects/${id}`)
      toast.success('Subject removed')
      load()
    } catch { toast.error('Failed to remove subject') }
  }

  const handleAddClass = async (e) => {
    e.preventDefault()
    if (!currentYear) return toast.error('Create an academic year first before adding classes')
    try {
      await api.post('/classes', classForm)
      toast.success('Class created')
      setClassForm({ name: '', grade_level_id: '', capacity: 40 })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to create class') }
  }

  const handleDeleteClass = async (id, force = false) => {
    if (!force) {
      const ok = await confirm({ title: 'Delete class?', message: 'This will permanently remove the class. This cannot be undone.', confirmLabel: 'Delete', danger: true })
      if (!ok) return
    }
    try {
      await api.delete(`/classes/${id}${force ? '?force=true' : ''}`)
      toast.success('Class removed')
      load()
    } catch (err) {
      const data = err.response?.data
      if (data?.canForce) {
        const ok = await confirm({
          title: 'Force delete?',
          message: 'This class has no students but still has orphaned records (timetable slots, assessments, etc.). Force delete will remove all those records permanently.',
          confirmLabel: 'Force delete',
          danger: true,
        })
        if (ok) return handleDeleteClass(id, true)
      } else {
        toast.error(data?.error || 'Failed to remove class')
      }
    }
  }

  const startEdit = (c) => {
    setEditingClass(c.id)
    setEditForm({ name: c.name, grade_level_id: c.grade_level_id, capacity: c.capacity })
  }

  const handleEditClass = async (id) => {
    try {
      await api.put(`/classes/${id}`, editForm)
      toast.success('Class updated')
      setEditingClass(null)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to update class') }
  }

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Classes & Subjects</h1>
        <p className="page-subtitle">Set up your academic year, grade levels, class sections, and subjects</p>
      </div>

      {/* Setup status banner */}
      {(!currentYear || !currentTerm) && (
        <div className="alert alert-info mb-4" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
          <strong style={{ fontSize: 14 }}>⚠️ Complete setup before adding students or fees</strong>
          <div style={{ fontSize: 13, display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            <span style={{ color: currentYear ? 'var(--green)' : 'var(--amber)' }}>
              {currentYear ? `✓ Academic Year: ${currentYear.name}` : '✗ No academic year set'}
            </span>
            <span style={{ color: currentTerm ? 'var(--green)' : 'var(--amber)' }}>
              {currentTerm ? `✓ Current Term: ${currentTerm.name}` : '✗ No current term set'}
            </span>
            <span style={{ color: gradeLevels.length ? 'var(--green)' : 'var(--amber)' }}>
              {gradeLevels.length ? `✓ ${gradeLevels.length} grade level(s)` : '✗ No grade levels'}
            </span>
            <span style={{ color: classes.length ? 'var(--green)' : 'var(--amber)' }}>
              {classes.length ? `✓ ${classes.length} class(es)` : '✗ No classes'}
            </span>
          </div>
        </div>
      )}

      {/* Academic Years */}
      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Academic Years</span>
          <button className="btn btn-primary btn-sm" onClick={() => setShowYearForm(v => !v)}>
            <Plus size={14} strokeWidth={2.5} /> New Year
          </button>
        </div>
        <div className="card-body">
          {showYearForm && (
            <form onSubmit={handleCreateYear} style={{ background: 'var(--bg)', borderRadius: 8, padding: 16, marginBottom: 16, border: '1px solid var(--border)' }}>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Year Name *</label>
                  <input className="form-control" placeholder="e.g. 2026" required value={yearForm.name} onChange={e => setYearForm({ ...yearForm, name: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Start Date *</label>
                  <input className="form-control" type="date" required value={yearForm.start_date} onChange={e => setYearForm({ ...yearForm, start_date: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">End Date *</label>
                  <input className="form-control" type="date" required value={yearForm.end_date} onChange={e => setYearForm({ ...yearForm, end_date: e.target.value })} />
                </div>
              </div>
              <p style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 12 }}>Term 1 is created automatically. Add Term 2 and 3 below after creating the year.</p>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="submit" className="btn btn-primary btn-sm">Create Academic Year</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowYearForm(false)}>Cancel</button>
              </div>
            </form>
          )}
          {academicYears.length === 0 ? (
            <p className="text-muted text-sm">No academic years yet. Create one above to get started.</p>
          ) : (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {academicYears.map(y => (
                <div key={y.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, background: y.is_current ? 'var(--blue)' : 'var(--bg)', border: '1px solid var(--border)', fontSize: 13, fontWeight: 600, color: y.is_current ? '#fff' : 'var(--ink)' }}>
                  {y.is_current ? <CheckCircle size={14} strokeWidth={2.5} /> : <Circle size={14} strokeWidth={1.5} />}
                  {y.name}
                  {y.is_current && <span style={{ fontSize: 10, opacity: .8, fontWeight: 400 }}>current</span>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Terms */}
      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Terms</span>
          {academicYears.length > 0 && (
            <button className="btn btn-primary btn-sm" onClick={() => setShowTermForm(v => !v)}>
              <Plus size={14} strokeWidth={2.5} /> Add Term
            </button>
          )}
        </div>
        <div className="card-body">
          {showTermForm && (
            <form onSubmit={handleCreateTerm} style={{ background: 'var(--bg)', borderRadius: 8, padding: 16, marginBottom: 16, border: '1px solid var(--border)' }}>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Academic Year *</label>
                  <select className="form-control" required value={termForm.academic_year_id} onChange={e => setTermForm({ ...termForm, academic_year_id: e.target.value })}>
                    <option value="">Select year</option>
                    {academicYears.map(y => <option key={y.id} value={y.id}>{y.name}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Term Name *</label>
                  <input className="form-control" placeholder="e.g. Term 2" required value={termForm.name} onChange={e => setTermForm({ ...termForm, name: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Start Date</label>
                  <input className="form-control" type="date" value={termForm.start_date} onChange={e => setTermForm({ ...termForm, start_date: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">End Date</label>
                  <input className="form-control" type="date" value={termForm.end_date} onChange={e => setTermForm({ ...termForm, end_date: e.target.value })} />
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="submit" className="btn btn-primary btn-sm">Add Term</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowTermForm(false)}>Cancel</button>
              </div>
            </form>
          )}
          {terms.length === 0 ? (
            <p className="text-muted text-sm">No terms yet. Create an academic year first — Term 1 is added automatically.</p>
          ) : (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {terms.map(t => (
                <button key={t.id} onClick={() => !t.is_current && handleSetCurrentTerm(t.id)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, background: t.is_current ? 'var(--green)' : 'var(--bg)', border: '1px solid var(--border)', fontSize: 13, fontWeight: 600, color: t.is_current ? '#fff' : 'var(--ink)', cursor: t.is_current ? 'default' : 'pointer' }}>
                  {t.is_current ? <CheckCircle size={14} strokeWidth={2.5} /> : <Circle size={14} strokeWidth={1.5} />}
                  {t.name}
                  {t.is_current ? <span style={{ fontSize: 10, opacity: .8, fontWeight: 400 }}>current</span> : <span style={{ fontSize: 10, color: 'var(--muted)', fontWeight: 400 }}>click to set</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="grid-2">
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Grade Levels</span></div>
          <div className="card-body">
            <form onSubmit={handleAddGrade} className="flex gap-2 mb-4">
              <input className="form-control" style={{ flex: 1, minWidth: 0 }} placeholder="e.g. Year 1" required value={gradeForm.name} onChange={e => setGradeForm({ ...gradeForm, name: e.target.value })} />
              <input className="form-control" type="number" placeholder="Order" style={{ maxWidth: 90 }} value={gradeForm.sort_order} onChange={e => setGradeForm({ ...gradeForm, sort_order: e.target.value })} />
              <button className="btn btn-primary btn-sm" type="submit">Add</button>
            </form>
            {gradeLevels.length === 0 ? (
              <p className="text-muted text-sm">No grade levels yet</p>
            ) : (
              <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
                {gradeLevels.map(g => <span key={g.id} className="badge badge-blue">{g.name}</span>)}
              </div>
            )}
          </div>
        </div>

        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Subjects</span></div>
          <div className="card-body">
            <form onSubmit={handleAddSubject} className="flex gap-2 mb-4">
              <input className="form-control" style={{ flex: 1, minWidth: 0 }} placeholder="Subject name" required value={subjectForm.name} onChange={e => setSubjectForm({ ...subjectForm, name: e.target.value })} />
              <input className="form-control" placeholder="Code" style={{ maxWidth: 90 }} value={subjectForm.code} onChange={e => setSubjectForm({ ...subjectForm, code: e.target.value })} />
              <button className="btn btn-primary btn-sm" type="submit">Add</button>
            </form>
            {subjects.length === 0 ? (
              <p className="text-muted text-sm">No subjects yet</p>
            ) : (
              <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
                {subjects.map(s => (
                  <span key={s.id} className="badge badge-purple" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {s.name}{s.code ? ` (${s.code})` : ''}
                    <button onClick={() => handleDeleteSubject(s.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: 0, display: 'flex' }}><X size={12} strokeWidth={2.5} /></button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="card mb-4">
        <div className="card-header"><span className="card-title">New Class Section</span></div>
        <div className="card-body">
          {!currentYear && (
            <p className="text-muted text-sm mb-4" style={{ color: 'var(--amber)' }}>⚠️ Create an academic year above before adding classes.</p>
          )}
          <form onSubmit={handleAddClass}>
            <div className="form-row">
              <div className="form-group">
                <label className="form-label">Grade Level *</label>
                <select className="form-control" required value={classForm.grade_level_id} onChange={e => setClassForm({ ...classForm, grade_level_id: e.target.value })}>
                  <option value="">Select grade level</option>
                  {gradeLevels.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              </div>
              <div className="form-group"><label className="form-label">Section Name *</label><input className="form-control" placeholder="e.g. Year 1A" required value={classForm.name} onChange={e => setClassForm({ ...classForm, name: e.target.value })} /></div>
              <div className="form-group" style={{ maxWidth: 120 }}>
                <label className="form-label">Capacity</label>
                <input className="form-control" type="number" min={1} value={classForm.capacity} onChange={e => setClassForm({ ...classForm, capacity: e.target.value })} />
              </div>
            </div>
            <button type="submit" className="btn btn-primary" disabled={!currentYear}>Create class</button>
          </form>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="card-title">Classes</span>
          {currentYear && <span className="badge badge-blue" style={{ fontSize: 11 }}>{currentYear.name}</span>}
        </div>
        <div className="table-wrap">
          <table style={{ minWidth: 500 }}>
            <thead><tr><th>Section</th><th>Grade</th><th>Enrolled</th><th>Capacity</th><th>Form Teacher</th><th></th></tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</td></tr>
              ) : classes.length === 0 ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No classes created yet</td></tr>
              ) : classes.map(c => {
                const isEditing = editingClass === c.id
                return (
                  <tr key={c.id} style={{ background: isEditing ? 'var(--blue-l)' : undefined }}>
                    <td style={{ fontWeight: 600, color: 'var(--ink)' }}>
                      {isEditing
                        ? <input className="form-control" style={{ fontSize: 13 }} value={editForm.name} onChange={e => setEditForm({ ...editForm, name: e.target.value })} />
                        : c.name}
                    </td>
                    <td>
                      {isEditing
                        ? <select className="form-control" style={{ fontSize: 13 }} value={editForm.grade_level_id} onChange={e => setEditForm({ ...editForm, grade_level_id: e.target.value })}>
                            {gradeLevels.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                          </select>
                        : c.grade_name}
                    </td>
                    <td>{c.enrolled}</td>
                    <td>
                      {isEditing
                        ? <input className="form-control" type="number" min={1} style={{ maxWidth: 90, fontSize: 13 }} value={editForm.capacity} onChange={e => setEditForm({ ...editForm, capacity: e.target.value })} />
                        : c.capacity}
                    </td>
                    <td>
                      <select className="form-control" style={{ minWidth: 160, fontSize: 12 }} value={c.form_teacher_id || ''} onChange={e => handleAssignFormTeacher(c.id, e.target.value)}>
                        <option value="">— Unassigned —</option>
                        {staff.map(s => <option key={s.id} value={s.id}>{s.first_name} {s.last_name}</option>)}
                      </select>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        {isEditing ? (
                          <>
                            <button className="btn btn-primary btn-sm" style={{ display: 'flex', alignItems: 'center', gap: 4 }} onClick={() => handleEditClass(c.id)}>
                              <Check size={13} strokeWidth={2.5} /> Save
                            </button>
                            <button className="btn btn-ghost btn-sm" onClick={() => setEditingClass(null)}>Cancel</button>
                          </>
                        ) : (
                          <>
                            <button className="btn btn-ghost btn-sm" style={{ display: 'flex', alignItems: 'center', gap: 4 }} onClick={() => startEdit(c)}>
                              <Pencil size={12} strokeWidth={2} /> Edit
                            </button>
                            <button className="btn btn-ghost btn-sm" style={{ color: 'var(--red)' }} onClick={() => handleDeleteClass(c.id)}>Delete</button>
                          </>
                        )}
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
