import { useState, useEffect } from 'react'
import { Users, User } from 'lucide-react'
import api, { resolveMediaUrl } from '../../utils/api'

export default function MyStudents() {
  const [students, setStudents] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get('/classes/my-students').then(r => setStudents(r.data)).catch(() => setStudents([])).finally(() => setLoading(false))
  }, [])

  const byClass = students.reduce((acc, s) => {
    const key = s.class_name || 'Unassigned'
    acc[key] = acc[key] || []
    acc[key].push(s)
    return acc
  }, {})

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">My Students</h1>
        <p className="page-subtitle">{students.length} students across your form class{Object.keys(byClass).length !== 1 ? 'es' : ''}</p>
      </div>

      {loading ? (
        <div className="card"><div className="card-body" style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</div></div>
      ) : students.length === 0 ? (
        <div className="empty">
          <div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}><Users size={32} strokeWidth={1.5} /></div>
          <div className="empty-title">You are not assigned as form teacher of any class</div>
          <p className="text-muted text-sm">Ask an administrator to assign you to a class section in Classes & Subjects.</p>
        </div>
      ) : (
        Object.entries(byClass).map(([className, list]) => (
          <div className="card mb-4" key={className}>
            <div className="card-header">
              <span className="card-title">{className}</span>
              <span className="text-muted text-sm">{list.length} students</span>
            </div>
            <div className="table-wrap">
              <table style={{ minWidth: 480 }}>
                <thead><tr><th>Student</th><th>ID</th><th>Grade</th><th>Gender</th><th>Fee Balance</th></tr></thead>
                <tbody>
                  {list.map(s => (
                    <tr key={s.id}>
                      <td>
                        <div className="flex items-center gap-2">
                          <div style={{ width: 26, height: 26, borderRadius: '50%', overflow: 'hidden', background: '#F1F5F9', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)' }}>
                            {s.photo_url ? <img src={resolveMediaUrl(s.photo_url)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <User size={13} strokeWidth={1.75} />}
                          </div>
                          <span style={{ fontWeight: 600, color: 'var(--ink)' }}>{s.first_name} {s.last_name}</span>
                        </div>
                      </td>
                      <td style={{ fontFamily: 'monospace', fontSize: 11, color: '#1C4ED8' }}>{s.student_number}</td>
                      <td>{s.grade_name}</td>
                      <td style={{ textTransform: 'capitalize' }}>{s.gender}</td>
                      <td>
                        {s.balance > 0
                          ? <span className="badge badge-red">K {parseFloat(s.balance).toLocaleString()}</span>
                          : <span className="badge badge-green">Paid up</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
    </div>
  )
}
