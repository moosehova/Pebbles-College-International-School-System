import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import api from '../../utils/api'
import { Users, CreditCard, AlertCircle, BookOpen } from 'lucide-react'

export default function ParentDashboard() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [family, setFamily] = useState(null)
  const [notices, setNotices] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      api.get('/fees/family').catch(() => ({ data: { children: [], family_balance: 0 } })),
      api.get('/notices').catch(() => ({ data: [] })),
    ]).then(([feeRes, noticeRes]) => {
      setFamily(feeRes.data)
      setNotices(noticeRes.data.slice(0, 5))
    }).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="loading">Loading...</div>

  const balance = family?.family_balance ?? 0
  const children = family?.children ?? []

  return (
    <div className="fade-up">
      <div className="page-header">
        <h1 className="page-title">Welcome, {user?.first_name || 'Parent'}</h1>
        <p className="page-subtitle">{new Date().toLocaleDateString('en-ZM', { weekday: 'long', month: 'long', day: 'numeric' })}</p>
      </div>

      {/* Summary stats */}
      <div className="stat-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <div className="stat-card">
          <div className="stat-label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}><Users size={11} /> Children</div>
          <div className="stat-value">{children.length}</div>
          <div className="stat-sub">enrolled</div>
        </div>
        <div className="stat-card" style={{ borderLeft: balance > 0 ? '3px solid var(--red)' : '3px solid var(--teal)' }}>
          <div className="stat-label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}><CreditCard size={11} /> Balance Due</div>
          <div className="stat-value" style={{ color: balance > 0 ? 'var(--red)' : 'var(--teal)', fontSize: 18 }}>
            K {parseFloat(balance).toLocaleString()}
          </div>
          <div className="stat-sub">{balance > 0 ? 'payment required' : 'all clear'}</div>
        </div>
      </div>

      {/* Children */}
      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">My Children</span>
          <button className="btn btn-ghost btn-sm" onClick={() => navigate('/parent/fees')}>View Fees</button>
        </div>
        {children.length === 0 ? (
          <div className="card-body">
            <p className="text-muted text-sm">No children linked to your account. Contact the school office.</p>
          </div>
        ) : (
          <div>
            {children.map(child => (
              <div key={child.student_id} style={{
                padding: '14px 16px', borderBottom: '1px solid var(--border)',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{
                    width: 40, height: 40, borderRadius: '50%', background: 'var(--teal-l)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 16, fontWeight: 700, color: 'var(--teal)',
                  }}>
                    {child.first_name?.[0]}
                  </div>
                  <div>
                    <div style={{ fontWeight: 600 }}>{child.first_name} {child.last_name}</div>
                    <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                      {child.grade || 'Class not assigned'}
                      {child.student_number && <span style={{ marginLeft: 6, fontFamily: 'monospace', fontSize: 11 }}>{child.student_number}</span>}
                    </div>
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: parseFloat(child.balance) > 0 ? 'var(--red)' : 'var(--teal)' }}>
                    K {parseFloat(child.balance || 0).toLocaleString()}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--muted)' }}>balance</div>
                </div>
              </div>
            ))}
            <div style={{ padding: '14px 16px', display: 'flex', justifyContent: 'flex-end' }}>
              <button className="btn btn-primary btn-sm" onClick={() => navigate('/parent/fees')}>
                <CreditCard size={13} /> View all fees
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Recent notices */}
      <div className="card">
        <div className="card-header">
          <span className="card-title">School Notices</span>
          <button className="btn btn-ghost btn-sm" onClick={() => navigate('/parent/notices')}>See all</button>
        </div>
        {notices.length === 0 ? (
          <div className="card-body"><p className="text-muted text-sm">No notices at this time.</p></div>
        ) : (
          <div>
            {notices.map(n => (
              <div key={n.id} className={`priority-${n.priority}`} style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)' }}>
                <div style={{ fontWeight: 600, fontSize: 13 }}>{n.title}</div>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
                  {n.body?.substring(0, 100)}{n.body?.length > 100 ? '…' : ''}
                </div>
                <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                  {new Date(n.created_at).toLocaleDateString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
