import { useState, useEffect } from 'react'
import api from '../utils/api'
import { Bell } from 'lucide-react'

const PRIORITY_COLOR = { urgent: '#991b1b', high: '#92400e', normal: '#0f766e' }
const PRIORITY_BG = { urgent: '#FEF2F2', high: '#FFFBEB', normal: '#F0FDFA' }

export default function Notices() {
  const [notices, setNotices] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get('/notices').then(r => setNotices(r.data)).catch(() => setNotices([])).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="loading">Loading...</div>

  return (
    <div className="fade-up">
      <div className="page-header">
        <h1 className="page-title">Notices</h1>
        <p className="page-subtitle">{notices.length} active {notices.length === 1 ? 'notice' : 'notices'}</p>
      </div>

      {notices.length === 0 ? (
        <div className="empty">
          <Bell size={32} strokeWidth={1.5} style={{ marginBottom: 10 }} />
          <div className="empty-title">No notices</div>
          <p>School notices and announcements will appear here.</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {notices.map(n => (
            <div key={n.id} className="card" style={{
              borderLeft: `3px solid ${PRIORITY_COLOR[n.priority] || PRIORITY_COLOR.normal}`,
            }}>
              <div style={{ padding: '14px 16px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, flex: 1 }}>{n.title}</div>
                  <span style={{
                    fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 4,
                    background: PRIORITY_BG[n.priority] || PRIORITY_BG.normal,
                    color: PRIORITY_COLOR[n.priority] || PRIORITY_COLOR.normal,
                    textTransform: 'uppercase', whiteSpace: 'nowrap',
                  }}>{n.priority}</span>
                </div>
                <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 8, lineHeight: 1.6 }}>{n.body}</p>
                <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 10 }}>
                  {new Date(n.created_at).toLocaleDateString('en-ZM', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                  {n.expires_at && <span style={{ marginLeft: 8 }}>· Expires {new Date(n.expires_at).toLocaleDateString()}</span>}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
