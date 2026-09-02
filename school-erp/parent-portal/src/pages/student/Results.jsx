import { useState, useEffect } from 'react'
import { useAuth } from '../../context/AuthContext'
import api from '../../utils/api'
import { BookOpen, Download } from 'lucide-react'

export default function StudentResults() {
  const { user } = useAuth()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!user?.student_id) { setLoading(false); return }
    api.get(`/grades/student/${user.student_id}`)
      .then(r => setData(r.data))
      .catch(() => setData(null))
      .finally(() => setLoading(false))
  }, [user])

  if (loading) return <div className="loading">Loading...</div>

  const grades = data?.grades || []
  const avg = grades.length > 0
    ? Math.round(grades.reduce((s, g) => s + parseFloat(g.score || 0), 0) / grades.length)
    : null

  return (
    <div className="fade-up">
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <h1 className="page-title">Results</h1>
          {avg !== null && <p className="page-subtitle">Average: {avg}%</p>}
        </div>
        {user?.student_id && (
          <a href={`/api/grades/student/${user.student_id}/report-card.pdf`}
            target="_blank" rel="noreferrer"
            className="btn btn-ghost btn-sm">
            <Download size={13} strokeWidth={2} /> Report Card
          </a>
        )}
      </div>

      {grades.length === 0 ? (
        <div className="empty">
          <BookOpen size={32} strokeWidth={1.5} style={{ marginBottom: 10 }} />
          <div className="empty-title">No results yet</div>
          <p>Your grades will appear here once assessments are marked.</p>
        </div>
      ) : (
        <div className="card">
          <div className="card-header"><span className="card-title">Assessments</span></div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Subject</th><th>Assessment</th><th>Score</th><th>Grade</th></tr>
              </thead>
              <tbody>
                {grades.map((g, i) => {
                  const pct = g.max_score > 0 ? Math.round((g.score / g.max_score) * 100) : null
                  const letter = pct >= 90 ? 'A+' : pct >= 80 ? 'A' : pct >= 70 ? 'B' : pct >= 60 ? 'C' : pct >= 50 ? 'D' : 'F'
                  const color = pct >= 70 ? 'var(--teal)' : pct >= 50 ? 'var(--amber)' : 'var(--red)'
                  return (
                    <tr key={g.id || i}>
                      <td style={{ fontWeight: 500 }}>{g.subject_name || '—'}</td>
                      <td style={{ color: 'var(--muted)', fontSize: 12 }}>{g.assessment_title || g.title || '—'}</td>
                      <td style={{ fontFamily: 'monospace' }}>
                        {g.score}/{g.max_score}
                        {pct !== null && <span style={{ color: 'var(--muted)', fontSize: 11, marginLeft: 4 }}>({pct}%)</span>}
                      </td>
                      <td>
                        {pct !== null && (
                          <span style={{ fontWeight: 700, color, fontSize: 13 }}>{letter}</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {data?.remarks && (
            <div style={{ padding: '12px 16px', borderTop: '1px solid var(--border)', fontSize: 13, color: 'var(--muted)' }}>
              <strong>Teacher remarks:</strong> {data.remarks}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
