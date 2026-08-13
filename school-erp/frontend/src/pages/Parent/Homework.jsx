import { useState, useEffect } from 'react'
import { BookMarked, Sun } from 'lucide-react'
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
  const [activeTab, setActiveTab] = useState('term') // 'term' | 'holidays'
  const [homework, setHomework] = useState([])
  const [holidayLessons, setHolidayLessons] = useState([])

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

  useEffect(() => {
    if (!selectedId) return
    api.get(`/homework/for-student/${selectedId}?type=holiday_lesson`)
      .then(r => setHolidayLessons(r.data)).catch(() => setHolidayLessons([]))
  }, [selectedId])

  if (loading) return <div className="loading">Loading...</div>

  const list = activeTab === 'holidays' ? holidayLessons : homework
  const pending = list.filter(h => !h.submission_status || h.submission_status === 'not_submitted')
  const done = list.filter(h => h.submission_status && h.submission_status !== 'not_submitted')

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
              <div className="stat-value">{list.length}</div>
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
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {activeTab === 'term' && terms.length > 0 && (
                  <>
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
                    <span style={{ borderLeft: '1px solid var(--border)', margin: '0 2px' }} />
                  </>
                )}
                <button
                  className={`btn btn-sm ${activeTab === 'term' ? 'btn-ghost' : 'btn-primary'}`}
                  style={activeTab === 'holidays' ? { background: 'var(--amber)', borderColor: 'var(--amber)' } : {}}
                  onClick={() => setActiveTab(activeTab === 'holidays' ? 'term' : 'holidays')}
                >
                  <Sun size={13} strokeWidth={2} style={{ marginRight: 4 }} />
                  Holidays
                  {holidayLessons.length > 0 && (
                    <span style={{
                      marginLeft: 5, background: activeTab === 'holidays' ? 'rgba(255,255,255,0.3)' : 'var(--amber)',
                      color: '#fff', borderRadius: 10, fontSize: 11,
                      padding: '1px 6px', lineHeight: 1.4,
                    }}>
                      {holidayLessons.length}
                    </span>
                  )}
                </button>
              </div>
            </div>

            {activeTab === 'holidays' && (
              <div style={{ padding: '10px 20px', background: 'var(--bg)', borderBottom: '1px solid var(--border)', fontSize: 13, color: 'var(--muted)' }}>
                Holiday lessons are assigned during school breaks — complete them before term resumes.
              </div>
            )}

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Subject</th>
                    <th>Due</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {list.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ textAlign: 'center', padding: 56, color: 'var(--muted)' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                          {activeTab === 'holidays'
                            ? <Sun size={32} strokeWidth={1.5} />
                            : <BookMarked size={32} strokeWidth={1.5} />}
                          <span>{activeTab === 'holidays' ? 'No holiday lessons assigned' : 'No homework assigned yet'}</span>
                        </div>
                      </td>
                    </tr>
                  ) : list.map(h => {
                    const status = h.submission_status || 'not_submitted'
                    const overdue = isOverdue(h.due_date) && status === 'not_submitted'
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
