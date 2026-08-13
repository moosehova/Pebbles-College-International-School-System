import { useState, useEffect } from 'react'
import { BookMarked } from 'lucide-react'
import api from '../../utils/api'
import useChildren from '../../hooks/useChildren'
import ChildPicker from '../../components/Shared/ChildPicker'

const fmtDate = d => d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'
const isOverdue = d => d && new Date(d) < new Date() && new Date(d).toDateString() !== new Date().toDateString()

const subBadgeColor = s => ({ not_submitted: 'amber', submitted: 'blue', late: 'red', reviewed: 'green' }[s] || 'amber')
const subLabel = s => ({ not_submitted: 'Not submitted', submitted: 'Submitted', late: 'Late', reviewed: 'Reviewed' }[s] || s)

export default function ParentHomework() {
  const { children, loading, selectedId, selectedChild, selectChild } = useChildren()
  const [terms, setTerms] = useState([])
  const [selectedTermId, setSelectedTermId] = useState(null)
  const [homework, setHomework] = useState([])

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
    api.get(`/homework/for-student/${selectedId}${params}`).then(r => setHomework(r.data)).catch(() => setHomework([]))
  }, [selectedId, selectedTermId])

  if (loading) return <div className="loading">Loading...</div>

  const pending = homework.filter(h => !h.submission_status || h.submission_status === 'not_submitted')
  const done = homework.filter(h => h.submission_status && h.submission_status !== 'not_submitted')

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div>
          <h1 className="page-title">Homework</h1>
          <p className="page-subtitle">{selectedChild ? `${selectedChild.first_name} ${selectedChild.last_name}` : ''}</p>
        </div>
        <ChildPicker children={children} selectedId={selectedId} onChange={selectChild} />
      </div>

      {selectedId && (
        <>
          <div className="stat-grid">
            <div className="stat-card">
              <div className="stat-label">Assigned</div>
              <div className="stat-value">{homework.length}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Pending</div>
              <div className="stat-value" style={{ color: pending.length > 0 ? 'var(--amber)' : undefined }}>
                {pending.length}
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Completed</div>
              <div className="stat-value" style={{ color: done.length > 0 ? 'var(--green)' : undefined }}>
                {done.length}
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
              <span className="card-title">Assignments</span>
              {terms.length > 0 && (
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  <button
                    className={`btn btn-sm ${!selectedTermId ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => setSelectedTermId(null)}
                  >
                    All
                  </button>
                  {terms.map(t => (
                    <button
                      key={t.id}
                      className={`btn btn-sm ${selectedTermId === t.id ? 'btn-primary' : 'btn-ghost'}`}
                      onClick={() => setSelectedTermId(t.id)}
                    >
                      {t.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Subject</th>
                    <th>Type</th>
                    <th>Due</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {homework.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', padding: 56, color: 'var(--muted)' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                          <BookMarked size={32} strokeWidth={1.5} />
                          <span>No homework assigned yet</span>
                        </div>
                      </td>
                    </tr>
                  ) : homework.map(h => {
                    const status = h.submission_status || 'not_submitted'
                    const overdue = isOverdue(h.due_date) && (status === 'not_submitted')
                    return (
                      <tr key={h.id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{h.title}</div>
                          {h.description && (
                            <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
                              {h.description.length > 90 ? h.description.slice(0, 90) + '…' : h.description}
                            </div>
                          )}
                          {h.teacher_comment && (
                            <div style={{ fontSize: 12, color: 'var(--blue)', marginTop: 3 }}>
                              Feedback: {h.teacher_comment}
                            </div>
                          )}
                        </td>
                        <td style={{ fontSize: 13, color: 'var(--muted)' }}>{h.subject_name || '—'}</td>
                        <td>
                          <span className="badge badge-blue" style={{ textTransform: 'capitalize' }}>
                            {h.type?.replace('_', ' ')}
                          </span>
                        </td>
                        <td style={{ fontSize: 13, color: overdue ? 'var(--red)' : 'inherit', fontWeight: overdue ? 600 : undefined }}>
                          {fmtDate(h.due_date)}
                          {overdue && <div style={{ fontSize: 11, fontWeight: 400 }}>Overdue</div>}
                        </td>
                        <td>
                          <span className={`badge badge-${subBadgeColor(status)}`}>
                            {subLabel(status)}
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
