import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import api from '../../utils/api'
import { parseCalendarDate } from '../../utils/calendarDates'
import { Users, CreditCard, Bell, Bus, BookOpen, Clock, ChevronRight, CalendarDays } from 'lucide-react'

function greeting() {
  const h = new Date().getHours()
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

export default function ParentDashboard() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [family, setFamily] = useState(null)
  const [notices, setNotices] = useState([])
  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      api.get('/fees/family').catch(() => ({ data: { children: [], family_balance: 0 } })),
      api.get('/notices').catch(() => ({ data: [] })),
      api.get('/calendar/upcoming?limit=3').catch(() => ({ data: [] })),
    ]).then(([feeRes, noticeRes, calRes]) => {
      setFamily(feeRes.data)
      setNotices(noticeRes.data.slice(0, 3))
      setEvents(calRes.data)
    }).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="loading">Loading...</div>

  const balance = family?.family_balance ?? 0
  const children = family?.children ?? []
  const firstName = user?.first_name || 'Parent'

  const quickActions = [
    { label: 'Children', icon: Users, to: '/parent/children', color: '#6366F1', bg: '#EEF2FF' },
    { label: 'Fees', icon: CreditCard, to: '/parent/fees', color: '#0D9488', bg: '#F0FDFA' },
    { label: 'Calendar', icon: CalendarDays, to: '/parent/calendar', color: '#7C3AED', bg: '#EDE9FE' },
    { label: 'Transport', icon: Bus, to: '/parent/transport', color: '#2563EB', bg: '#EFF6FF' },
  ]

  return (
    <div className="fade-up">

      {/* Hero greeting */}
      <div style={{ marginBottom: 24 }}>
        <h1 style={{ fontSize: 22, fontWeight: 800, color: 'var(--ink)', lineHeight: 1.2 }}>
          {greeting()}, {firstName}
        </h1>
        <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 3 }}>
          {new Date().toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })}
        </p>
      </div>

      {/* Summary strip */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 24 }}>
        <div className="stat-card" style={{ borderLeft: '3px solid #6366F1' }}>
          <div className="stat-label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <Users size={11} /> Children
          </div>
          <div className="stat-value">{children.length}</div>
          <div className="stat-sub">enrolled</div>
        </div>
        <div className="stat-card" style={{ borderLeft: `3px solid ${balance > 0 ? 'var(--red)' : 'var(--teal)'}` }}>
          <div className="stat-label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <CreditCard size={11} /> Balance Due
          </div>
          <div className="stat-value" style={{ color: balance > 0 ? 'var(--red)' : 'var(--teal)', fontSize: 18 }}>
            K {parseFloat(balance).toLocaleString()}
          </div>
          <div className="stat-sub">{balance > 0 ? 'payment required' : 'all clear'}</div>
        </div>
      </div>

      {/* Quick actions */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 8, marginBottom: 24 }}>
        {quickActions.map(({ label, icon: Icon, to, color, bg }) => (
          <button key={to} onClick={() => navigate(to)}
            style={{
              background: bg, border: 'none', borderRadius: 12, padding: '12px 6px',
              cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
              transition: 'transform .1s, box-shadow .1s',
            }}
            onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,.08)' }}
            onMouseLeave={e => { e.currentTarget.style.transform = ''; e.currentTarget.style.boxShadow = '' }}
          >
            <div style={{ width: 36, height: 36, borderRadius: 10, background: color, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Icon size={17} color="#fff" strokeWidth={2} />
            </div>
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--ink)' }}>{label}</span>
          </button>
        ))}
      </div>

      {/* My children */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <span className="card-title">My Children</span>
          <button className="btn btn-ghost btn-sm" onClick={() => navigate('/parent/fees')} style={{ gap: 4 }}>
            Fees <ChevronRight size={13} />
          </button>
        </div>
        {children.length === 0 ? (
          <div className="card-body">
            <p className="text-muted text-sm">No children linked yet. Contact the school office.</p>
          </div>
        ) : (
          <div>
            {children.map((child, i) => (
              <div key={child.student_id}
                onClick={() => navigate('/parent/children')}
                style={{
                  padding: '14px 16px',
                  borderBottom: i < children.length - 1 ? '1px solid var(--border)' : 'none',
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  cursor: 'pointer', transition: 'background .1s',
                }}
                onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
                onMouseLeave={e => e.currentTarget.style.background = ''}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{
                    width: 42, height: 42, borderRadius: '50%',
                    background: `hsl(${(child.first_name?.charCodeAt(0) || 65) * 7 % 360}, 55%, 88%)`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 16, fontWeight: 700,
                    color: `hsl(${(child.first_name?.charCodeAt(0) || 65) * 7 % 360}, 45%, 35%)`,
                    flexShrink: 0,
                  }}>
                    {child.first_name?.[0]}
                  </div>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{child.first_name} {child.last_name}</div>
                    <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 1 }}>
                      {child.grade || 'No class assigned'}
                      {child.student_number && (
                        <span style={{ marginLeft: 6, fontFamily: 'monospace', fontSize: 10, background: 'var(--bg)', padding: '1px 5px', borderRadius: 4 }}>
                          {child.student_number}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontWeight: 700, fontSize: 14, color: parseFloat(child.balance) > 0 ? 'var(--red)' : 'var(--teal)' }}>
                      K {parseFloat(child.balance || 0).toLocaleString()}
                    </div>
                    <div style={{ fontSize: 10, color: 'var(--muted)' }}>balance</div>
                  </div>
                  <ChevronRight size={15} color="var(--muted)" />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Upcoming events */}
      {events.length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-header">
            <span className="card-title">Upcoming Events</span>
            <button className="btn btn-ghost btn-sm" onClick={() => navigate('/parent/calendar')} style={{ gap: 4 }}>
              Calendar <ChevronRight size={13} />
            </button>
          </div>
          {events.map((ev, i) => (
            <div key={ev.id} style={{
              padding: '11px 16px',
              borderBottom: i < events.length - 1 ? '1px solid var(--border)' : 'none',
              display: 'flex', alignItems: 'center', gap: 12,
            }}>
              <div style={{ width: 38, height: 38, borderRadius: 10, background: '#EDE9FE', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: '#7C3AED', lineHeight: 1 }}>
                  {parseCalendarDate(ev.event_date)?.getDate() ?? '—'}
                </div>
                <div style={{ fontSize: 9, color: '#7C3AED', textTransform: 'uppercase', letterSpacing: '.05em' }}>
                  {parseCalendarDate(ev.event_date)?.toLocaleString('en-AU', { month: 'short' }) || 'Date TBC'}
                </div>
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 600, fontSize: 13 }}>{ev.title}</div>
                {ev.description && <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 1 }}>{ev.description.substring(0, 60)}{ev.description.length > 60 ? '…' : ''}</div>}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Recent notices */}
      <div className="card">
        <div className="card-header">
          <span className="card-title">School Notices</span>
          <button className="btn btn-ghost btn-sm" onClick={() => navigate('/parent/notices')} style={{ gap: 4 }}>
            See all <ChevronRight size={13} />
          </button>
        </div>
        {notices.length === 0 ? (
          <div className="card-body"><p className="text-muted text-sm">No notices at this time.</p></div>
        ) : (
          <div>
            {notices.map((n, i) => (
              <div key={n.id} style={{
                padding: '12px 16px',
                borderBottom: i < notices.length - 1 ? '1px solid var(--border)' : 'none',
                borderLeft: `3px solid ${n.priority === 'urgent' ? 'var(--red)' : n.priority === 'high' ? 'var(--amber)' : 'var(--blue)'}`,
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{n.title}</div>
                  <div style={{ fontSize: 10, color: 'var(--muted)', flexShrink: 0 }}>
                    {new Date(n.created_at).toLocaleDateString()}
                  </div>
                </div>
                {n.body && (
                  <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 3, lineHeight: 1.5 }}>
                    {n.body.substring(0, 90)}{n.body.length > 90 ? '…' : ''}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
