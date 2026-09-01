import { useState, useEffect } from 'react'
import { Plus, Award } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const getGrade = p => p >= 90 ? 'A+' : p >= 80 ? 'A' : p >= 75 ? 'B+' : p >= 70 ? 'B' : p >= 65 ? 'C+' : p >= 55 ? 'C' : p >= 50 ? 'D' : 'F'
const gColor = g => g.startsWith('A') ? 'green' : g === 'B+' || g === 'B' ? 'blue' : g.startsWith('C') ? 'amber' : 'red'

export default function TeacherGrades() {
  const [classes, setClasses] = useState([])
  const [subjects, setSubjects] = useState([])
  const [classId, setClassId] = useState('')
  const [subjectId, setSubjectId] = useState('')
  const [assessments, setAssessments] = useState([])
  const [selectedAssessment, setSelectedAssessment] = useState(null)
  const [scores, setScores] = useState([])

  const [terms, setTerms] = useState([])
  const [termFilter, setTermFilter] = useState('')
  const [showNewForm, setShowNewForm] = useState(false)
  const [newForm, setNewForm] = useState({ title: '', type: 'test', max_score: 100, weight: 100, date: new Date().toISOString().split('T')[0], term_id: '' })

  useEffect(() => {
    api.get('/classes').then(r => setClasses(r.data)).catch(() => setClasses([]))
    api.get('/classes/subjects').then(r => setSubjects(r.data)).catch(() => setSubjects([]))
    api.get('/classes/terms').then(r => {
      setTerms(r.data)
      const current = r.data.find(t => t.is_current)
      if (current) {
        setTermFilter(current.id)
        setNewForm(f => ({ ...f, term_id: current.id }))
      }
    }).catch(() => {})
  }, [])

  const loadAssessments = () => {
    if (!classId) { setAssessments([]); return }
    api.get('/grades/assessments', { params: { class_id: classId, subject_id: subjectId || undefined, term_id: termFilter || undefined } })
      .then(r => setAssessments(r.data)).catch(() => setAssessments([]))
  }
  useEffect(() => { loadAssessments(); setSelectedAssessment(null) }, [classId, subjectId, termFilter])

  const handleCreateAssessment = async (e) => {
    e.preventDefault()
    if (!classId || !subjectId) return toast.error('Select a class and subject first')
    try {
      await api.post('/grades/assessments', { ...newForm, class_id: classId, subject_id: subjectId, term_id: newForm.term_id || undefined })
      toast.success('Assessment created')
      setShowNewForm(false)
      setNewForm({ title: '', type: 'test', max_score: 100, weight: 100, date: new Date().toISOString().split('T')[0] })
      loadAssessments()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to create assessment') }
  }

  const openAssessment = (a) => {
    setSelectedAssessment(a)
    api.get(`/grades/assessments/${a.id}/scores`).then(r => setScores(r.data)).catch(() => setScores([]))
  }

  const setScore = (studentId, value) => setScores(prev => prev.map(s => s.student_id === studentId ? { ...s, score: value } : s))

  const handleSaveScores = async () => {
    try {
      await api.post('/grades/bulk', {
        assessment_id: selectedAssessment.id,
        scores: scores.filter(s => s.score !== '' && s.score !== null).map(s => ({ student_id: s.student_id, score: s.score })),
      })
      toast.success('Scores saved successfully')
      loadAssessments()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to save scores') }
  }

  const filled = scores.filter(s => s.score !== '' && s.score !== null).length

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div><h1 className="page-title">Grades & Assessments</h1><p className="page-subtitle">Create assessments and enter scores</p></div>
        <button className="btn btn-primary" onClick={() => setShowNewForm(!showNewForm)}><Plus size={15} strokeWidth={2} /> New assessment</button>
      </div>

      <div className="flex gap-2 mb-4" style={{ flexWrap: 'wrap' }}>
        <select className="form-control" style={{ maxWidth: 220 }} value={classId} onChange={e => setClassId(e.target.value)}>
          <option value="">Select a class</option>
          {classes.map(c => <option key={c.id} value={c.id}>{c.name} — {c.grade_name}</option>)}
        </select>
        <select className="form-control" style={{ maxWidth: 220 }} value={subjectId} onChange={e => setSubjectId(e.target.value)}>
          <option value="">Select a subject</option>
          {subjects.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        {terms.length > 0 && (
          <select className="form-control" style={{ maxWidth: 180 }} value={termFilter} onChange={e => setTermFilter(e.target.value)}>
            <option value="">All terms</option>
            {terms.map(t => <option key={t.id} value={t.id}>{t.name} {t.year_name}</option>)}
          </select>
        )}
      </div>

      {showNewForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">New Assessment</span></div>
          <div className="card-body">
            <form onSubmit={handleCreateAssessment}>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Title *</label><input className="form-control" required value={newForm.title} onChange={e => setNewForm({ ...newForm, title: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Type</label>
                  <select className="form-control" value={newForm.type} onChange={e => setNewForm({ ...newForm, type: e.target.value })}>
                    <option value="test">Test</option><option value="exam">Exam</option><option value="assignment">Assignment</option><option value="practical">Practical</option><option value="cat">CAT</option>
                  </select>
                </div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Max Score</label><input className="form-control" type="number" value={newForm.max_score} onChange={e => setNewForm({ ...newForm, max_score: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Date</label><input className="form-control" type="date" value={newForm.date} onChange={e => setNewForm({ ...newForm, date: e.target.value })} /></div>
              </div>
              {terms.length > 0 && (
                <div className="form-group" style={{ maxWidth: 220 }}>
                  <label className="form-label">Term</label>
                  <select className="form-control" value={newForm.term_id} onChange={e => setNewForm({ ...newForm, term_id: e.target.value })}>
                    <option value="">— No term —</option>
                    {terms.map(t => <option key={t.id} value={t.id}>{t.name} {t.year_name}{t.is_current ? ' (current)' : ''}</option>)}
                  </select>
                </div>
              )}
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Create assessment</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowNewForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {!classId || !subjectId ? (
        <div className="empty"><div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}><Award size={32} strokeWidth={1.5} /></div><div className="empty-title">Select a class and subject to see assessments</div></div>
      ) : !selectedAssessment ? (
        <div className="card">
          <div className="card-header"><span className="card-title">Assessments</span></div>
          <div className="table-wrap">
            <table style={{ minWidth: 520 }}>
              <thead><tr><th>Title</th><th>Type</th><th>Term</th><th>Date</th><th>Max Score</th><th>Graded</th><th></th></tr></thead>
              <tbody>
                {assessments.length === 0 ? (
                  <tr><td colSpan={7} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No assessments yet</td></tr>
                ) : assessments.map(a => {
                  const term = terms.find(t => t.id === a.term_id)
                  return (
                  <tr key={a.id}>
                    <td style={{ fontWeight: 600 }}>{a.title}</td>
                    <td><span className="badge badge-blue" style={{ textTransform: 'capitalize' }}>{a.type}</span></td>
                    <td style={{ fontSize: 12, color: 'var(--muted)' }}>{term ? term.name : '—'}</td>
                    <td style={{ fontSize: 12 }}>{a.date ? new Date(a.date).toLocaleDateString() : '—'}</td>
                    <td>{a.max_score}</td>
                    <td>{a.graded_count}</td>
                    <td><button className="btn btn-secondary btn-sm" onClick={() => openAssessment(a)}>Enter scores</button></td>
                  </tr>
                )})}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="card">
          <div className="card-header">
            <span className="card-title">{selectedAssessment.title} ({filled}/{scores.length} entered)</span>
            <button className="btn btn-ghost btn-sm" onClick={() => setSelectedAssessment(null)}>← Back to assessments</button>
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Student</th><th>Score (/{selectedAssessment.max_score})</th><th>Percentage</th><th>Grade</th></tr></thead>
              <tbody>
                {scores.map(s => {
                  const pct = s.score !== '' && s.score !== null ? Math.round(parseFloat(s.score) / selectedAssessment.max_score * 100) : null
                  const grade = pct !== null ? getGrade(pct) : null
                  return (
                    <tr key={s.student_id}>
                      <td style={{ fontWeight: 600 }}>{s.first_name} {s.last_name}</td>
                      <td style={{ width: 140 }}>
                        <input className="form-control" type="number" min={0} max={selectedAssessment.max_score} placeholder={`0–${selectedAssessment.max_score}`} style={{ width: 100 }}
                          value={s.score ?? ''} onChange={e => setScore(s.student_id, e.target.value)} />
                      </td>
                      <td>{pct !== null ? `${pct}%` : '—'}</td>
                      <td>{grade ? <span className={`badge badge-${gColor(grade)}`}>{grade}</span> : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div style={{ padding: '16px 20px', borderTop: '1px solid var(--border)' }}>
            <button className="btn btn-primary" onClick={handleSaveScores}>Save scores</button>
          </div>
        </div>
      )}
    </div>
  )
}
