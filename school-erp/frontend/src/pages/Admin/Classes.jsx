import { useState, useEffect } from 'react'
import { X } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

export default function Classes() {
  const [gradeLevels, setGradeLevels] = useState([])
  const [subjects, setSubjects] = useState([])
  const [classes, setClasses] = useState([])
  const [staff, setStaff] = useState([])
  const [loading, setLoading] = useState(true)

  const [gradeForm, setGradeForm] = useState({ name: '', sort_order: '' })
  const [subjectForm, setSubjectForm] = useState({ name: '', code: '', department: '' })
  const [classForm, setClassForm] = useState({ name: '', grade_level_id: '', capacity: 40 })

  const load = () => {
    api.get('/classes/grade-levels').then(r => setGradeLevels(r.data)).catch(() => setGradeLevels([]))
    api.get('/classes/subjects').then(r => setSubjects(r.data)).catch(() => setSubjects([]))
    api.get('/classes').then(r => setClasses(r.data)).catch(() => setClasses([])).finally(() => setLoading(false))
    api.get('/staff').then(r => setStaff(r.data)).catch(() => setStaff([]))
  }

  useEffect(() => { load() }, [])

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
    try {
      await api.post('/classes', classForm)
      toast.success('Class created')
      setClassForm({ name: '', grade_level_id: '', capacity: 40 })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to create class') }
  }

  const handleDeleteClass = async (id) => {
    try {
      await api.delete(`/classes/${id}`)
      toast.success('Class removed')
      load()
    } catch { toast.error('Failed to remove class') }
  }

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Classes & Subjects</h1>
        <p className="page-subtitle">Academic structure — grade levels, subjects, class sections</p>
      </div>

      <div className="grid-2">
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Grade Levels</span></div>
          <div className="card-body">
            <form onSubmit={handleAddGrade} className="flex gap-2 mb-4">
              <input className="form-control" style={{ flex: 1, minWidth: 0 }} placeholder="e.g. Grade 8" required value={gradeForm.name} onChange={e => setGradeForm({ ...gradeForm, name: e.target.value })} />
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
          <form onSubmit={handleAddClass}>
            <div className="form-row">
              <div className="form-group">
                <label className="form-label">Grade Level *</label>
                <select className="form-control" required value={classForm.grade_level_id} onChange={e => setClassForm({ ...classForm, grade_level_id: e.target.value })}>
                  <option value="">Select grade level</option>
                  {gradeLevels.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              </div>
              <div className="form-group"><label className="form-label">Section Name *</label><input className="form-control" placeholder="e.g. 8A" required value={classForm.name} onChange={e => setClassForm({ ...classForm, name: e.target.value })} /></div>
            </div>
            <div className="form-group" style={{ maxWidth: 160 }}>
              <label className="form-label">Capacity</label>
              <input className="form-control" type="number" min={1} value={classForm.capacity} onChange={e => setClassForm({ ...classForm, capacity: e.target.value })} />
            </div>
            <button type="submit" className="btn btn-primary">Create class</button>
          </form>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="card-title">Classes</span></div>
        <div className="table-wrap">
          <table style={{ minWidth: 500 }}>
            <thead><tr><th>Section</th><th>Grade</th><th>Enrolled</th><th>Capacity</th><th>Form Teacher</th><th></th></tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</td></tr>
              ) : classes.length === 0 ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No classes created yet</td></tr>
              ) : classes.map(c => (
                <tr key={c.id}>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{c.name}</td>
                  <td>{c.grade_name}</td>
                  <td>{c.enrolled}</td>
                  <td>{c.capacity}</td>
                  <td>
                    <select className="form-control" style={{ minWidth: 160, fontSize: 12 }} value={c.form_teacher_id || ''} onChange={e => handleAssignFormTeacher(c.id, e.target.value)}>
                      <option value="">— Unassigned —</option>
                      {staff.map(s => <option key={s.id} value={s.id}>{s.first_name} {s.last_name}</option>)}
                    </select>
                  </td>
                  <td><button className="btn btn-ghost btn-sm" onClick={() => handleDeleteClass(c.id)}>Delete</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
