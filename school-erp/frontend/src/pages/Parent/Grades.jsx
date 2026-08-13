import { useState, useEffect } from 'react'
import { Download } from 'lucide-react'
import api from '../../utils/api'
import useChildren from '../../hooks/useChildren'
import ChildPicker from '../../components/Shared/ChildPicker'
import { usePdfPreview } from '../../context/PdfPreviewContext'

export default function ParentGrades() {
  const { children, loading, selectedId, selectedChild, selectChild } = useChildren()
  const { previewPdf } = usePdfPreview()
  const [terms, setTerms] = useState([])
  const [selectedTermId, setSelectedTermId] = useState(null)
  const [subjects, setSubjects] = useState([])

  useEffect(() => {
    api.get('/classes/terms').then(r => {
      setTerms(r.data)
      const current = r.data.find(t => t.is_current)
      if (current) setSelectedTermId(current.id)
    }).catch(() => {})
  }, [])

  useEffect(() => {
    if (!selectedId) return
    const params = selectedTermId ? `?term_id=${selectedTermId}` : ''
    api.get(`/grades/student/${selectedId}${params}`).then(r => setSubjects(r.data)).catch(() => setSubjects([]))
  }, [selectedId, selectedTermId])

  const activeTerm = terms.find(t => t.id === selectedTermId)
  const handleDownload = () => {
    const params = selectedTermId ? `?term_id=${selectedTermId}` : ''
    previewPdf(`/grades/student/${selectedId}/report-card.pdf${params}`, `report-card-${selectedChild?.student_number || selectedId}.pdf`)
  }

  if (loading) return <div className="loading">Loading...</div>

  const overall = subjects.filter(s => s.average !== null)
  const overallAvg = overall.length ? Math.round(overall.reduce((a, b) => a + b.average, 0) / overall.length * 10) / 10 : null

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div>
          <h1 className="page-title">Grades</h1>
          <p className="page-subtitle">{selectedChild ? `${selectedChild.first_name} ${selectedChild.last_name}` : ''}</p>
        </div>
        <div className="flex gap-2">
          <ChildPicker children={children} selectedId={selectedId} onChange={selectChild} />
          <button className="btn btn-secondary" onClick={handleDownload} disabled={!selectedId}>
            <Download size={14} strokeWidth={2} />
            {activeTerm ? `Report card — ${activeTerm.name}` : 'Report card'}
          </button>
        </div>
      </div>

      {overallAvg !== null && (
        <div className="stat-grid">
          <div className="stat-card"><div className="stat-label">Overall Average</div><div className="stat-value">{overallAvg}%</div></div>
          <div className="stat-card"><div className="stat-label">Subjects</div><div className="stat-value">{subjects.length}</div></div>
        </div>
      )}

      <div className="card">
        <div className="card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
          <span className="card-title">Subject Performance</span>
          {terms.length > 0 && (
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              <button className={`btn btn-sm ${!selectedTermId ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setSelectedTermId(null)}>All terms</button>
              {terms.map(t => (
                <button key={t.id} className={`btn btn-sm ${selectedTermId === t.id ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setSelectedTermId(t.id)}>
                  {t.name} {t.year_name}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Subject</th><th>Assessments</th><th>Average</th><th>Grade</th></tr></thead>
            <tbody>
              {subjects.length === 0 ? (
                <tr><td colSpan={4} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No grades recorded yet</td></tr>
              ) : subjects.map(s => (
                <tr key={s.subject}>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{s.subject}</td>
                  <td>{s.assessments?.length ?? s.assessment_count ?? '—'}</td>
                  <td>{s.average !== null ? `${s.average}%` : '—'}</td>
                  <td>{s.letter_grade ? <span className="badge badge-blue">{s.letter_grade}</span> : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
