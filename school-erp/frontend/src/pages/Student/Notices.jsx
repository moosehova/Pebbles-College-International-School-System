import { useState, useEffect } from 'react'
import { Megaphone } from 'lucide-react'
import api from '../../utils/api'

const priorityBadge = { urgent: 'badge-red', high: 'badge-amber', normal: 'badge-blue', low: 'badge-gray' }

export default function StudentNotices() {
  const [notices, setNotices] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get('/notices').then(r => setNotices(r.data.filter(n => ['all', 'students'].includes(n.audience)))).catch(() => setNotices([])).finally(() => setLoading(false))
  }, [])

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Notices</h1>
        <p className="page-subtitle">Announcements from the school</p>
      </div>

      {loading ? (
        <div className="loading">Loading...</div>
      ) : notices.length === 0 ? (
        <div className="empty">
          <div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}><Megaphone size={32} strokeWidth={1.5} /></div>
          <div className="empty-title">No notices yet</div>
        </div>
      ) : (
        notices.map(n => (
          <div key={n.id} className="card mb-4">
            <div className="card-body">
              <div className="flex justify-between items-center mb-4">
                <span style={{ fontWeight: 700, fontSize: 15 }}>{n.title}</span>
                <span className={`badge ${priorityBadge[n.priority] || 'badge-gray'}`} style={{ textTransform: 'capitalize' }}>{n.priority}</span>
              </div>
              <p style={{ fontSize: 13, color: 'var(--ink)', marginBottom: 8 }}>{n.body}</p>
              <div style={{ fontSize: 11, color: 'var(--muted)' }}>{new Date(n.created_at).toLocaleString()}</div>
            </div>
          </div>
        ))
      )}
    </div>
  )
}
