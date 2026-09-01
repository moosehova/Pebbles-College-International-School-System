import { useState, useEffect } from 'react'
import api from '../../utils/api'

const typeColor = { test: 'badge-blue', assignment: 'badge-purple', practical: 'badge-green', cat: 'badge-amber', exam: 'badge-red' }

export default function Grades() {
  const [classes, setClasses] = useState([])
  const [subjects, setSubjects] = useState([])
  const [classId, setClassId] = useState('')
  const [subjectId, setSubjectId] = useState('')
  const [assessments, setAssessments] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get('/classes').then(r => setClasses(r.data)).catch(() => setClasses([]))
    api.get('/classes/subjects').then(r => setSubjects(r.data)).catch(() => setSubjects([]))
  }, [])

  useEffect(() => {
    setLoading(true)
    api.get('/grades/assessments', { params: { class_id: classId || undefined, subject_id: subjectId || undefined } })
      .then(r => setAssessments(r.data)).catch(() => setAssessments([])).finally(() => setLoading(false))
  }, [classId, subjectId])

  return (
    <div>
      <div className="page-header"><h1 className="page-title">Grades & Assessments</h1><p className="page-subtitle">Academic performance overview</p></div>

      <div className="flex gap-2 mb-4">
        <select className="form-control" style={{ maxWidth: 220 }} value={classId} onChange={e => setClassId(e.target.value)}>
          <option value="">All classes</option>
          {classes.map(c => <option key={c.id} value={c.id}>{c.name} — {c.grade_name}</option>)}
        </select>
        <select className="form-control" style={{ maxWidth: 220 }} value={subjectId} onChange={e => setSubjectId(e.target.value)}>
          <option value="">All subjects</option>
          {subjects.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>

      <div className="card">
        <div className="card-header"><span className="card-title">Assessments</span></div>
        <div className="table-wrap">
          <table style={{ minWidth: 700 }}>
            <thead><tr><th>Subject</th><th>Class</th><th>Assessment</th><th>Type</th><th>Date</th><th>Max Score</th><th>Class Avg</th><th>Highest</th><th>Lowest</th><th>Graded</th></tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={10} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</td></tr>
              ) : assessments.length === 0 ? (
                <tr><td colSpan={10} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No assessments yet — teachers create these from their Grades page</td></tr>
              ) : assessments.map(a => (
                <tr key={a.id}>
                  <td style={{ fontWeight: 600 }}>{a.subject_name}</td>
                  <td>{a.class_name}</td>
                  <td>{a.title}</td>
                  <td><span className={`badge ${typeColor[a.type] || 'badge-gray'}`} style={{ textTransform: 'capitalize' }}>{a.type}</span></td>
                  <td style={{ fontSize: 12 }}>{a.date ? new Date(a.date).toLocaleDateString() : '—'}</td>
                  <td>{a.max_score}</td>
                  <td><strong>{a.avg_pct !== null ? `${a.avg_pct}%` : '—'}</strong></td>
                  <td style={{ color: 'var(--green)' }}>{a.highest_pct !== null ? `${a.highest_pct}%` : '—'}</td>
                  <td style={{ color: 'var(--red)' }}>{a.lowest_pct !== null ? `${a.lowest_pct}%` : '—'}</td>
                  <td><span className={`badge ${a.graded_count === a.total_students ? 'badge-green' : 'badge-amber'}`}>{a.graded_count}/{a.total_students}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
