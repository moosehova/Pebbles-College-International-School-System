import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import api from '../../utils/api'
import { Users, CreditCard, Bus, ChevronRight, CalendarDays, AlertCircle } from 'lucide-react'

function greeting() {
  const h = new Date().getHours()
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

// Error banner — used per section so each section fails independently
function SectionError({ message, onRetry, retrying }) {
  return (
    <div role="alert" style={{
      display: 'flex', alignItems: 'center', gap: 8,
      padding: '10px 14px', borderRadius: 8,
      background: '#FFFBEB', borderLeft: '3px solid #D97706',
      fontSize: 13, color: '#92400e', marginBottom: 12,
    }}>
      <AlertCircle size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
      <span style={{ flex: 1 }}>{message}</span>
      <button onClick={onRetry} disabled={retrying} style={{
        background: 'transparent', border: '1px solid #D97706', borderRadius: 6,
        padding: '3px 10px', fontSize: 12, color: '#92400e', cursor: 'pointer',
      }}>
        {retrying ? 'Retrying…' : 'Try again'}
      </button>
    </div>
  )
}

export default function ParentDashboard() {
  const { user } = useAuth()
  const navigate = useNavigate()

  // Track each data source independently so failures don't pollute others
  const [family, setFamily]           = useState(null)
  const [familyStatus, setFamilyStatus] = useState('loading') // 'loading' | 'loaded' | 'error'
  const [familyRetrying, setFamilyRetrying] = useState(false)

  const [notices, setNotices]         = useState([])
  const [noticesStatus, setNoticesStatus] = useState('loading')

  const [events, setEvents]           = useState([])

  const [loading, setLoading]         = useState(true)

  const loadFamily = useCallback(async (isRetry = false) => {
    if (isRetry) setFamilyRetrying(true)
    else setFamilyStatus('loading')
    try {
      const r = await api.get('/fees/family')
      setFamily(r.data)
      setFamilyStatus('loaded')
    } catch {
      setFamilyStatus('error')
    } finally {
      if (isRetry) setFamilyRetrying(false)
    }
  }, [])

  const loadNotices = useCallback(async () => {
    setNoticesStatus('loading')
    try {
      const r = await api.get('/notices')
      setNotices(r.data.slice(0, 3))
      setNoticesStatus('loaded')
    } catch {
      setNoticesStatus('error')
    }
  }, [])

  useEffect(() => {
    Promise.all([
      loadFamily(),
      loadNotices(),
      // Events are a nice-to-have — silent failure is acceptable
      api.get('/calendar/upcoming?limit=3').then(r => setEvents(r.data)).catch(() => {}),
    ]).finally(() => setLoading(false))
  }, [loadFamily, loadNotices])

  const quickActions = [
    { label: 'Children', icon: Users, to: '/parent/children', color: '#6366F1', bg: '#EEF2FF' },
    { label: 'Fees', icon: CreditCard, to: '/parent/fees', color: '#0D9488', bg: '#F0FDFA' },
    { label: 'Calendar', icon: CalendarDays, to: '/parent/calendar', color: '#7C3AED', bg: '#EDE9FE' },
    { label: 'Transport', icon: Bus, to: '/parent/transport', color: '#2563EB', bg: '#EFF6FF' },
  ]

  const children = family?.children ?? []
  const balance = family?.family_balance
  const firstName = user?.first_name || 'Parent'

  if (loading) return <div className="loading">Loading…</div>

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

      {/* Summary strip — only render after data loaded; never show zeros on error */}
      {familyStatus === 'error' ? (
        <SectionError
          message="We couldn't load your children's information."
          onRetry={() => loadFamily(true)}
          retrying={familyRetrying}
        />
      ) : familyStatus === 'loaded' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 24 }}>
          <div className="stat-card" style={{ borderLeft: '3px solid #6366F1' }}>
            <div className="stat-label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <Users size={11} aria-hidden="true" /> Children
            </div>
            <div className="stat-value">{children.length}</div>
            <div className="stat-sub">enrolled</div>
          </div>
          <div className="stat-card" style={{ borderLeft: `3px solid ${(balance ?? 0) > 0 ? 'var(--red)' : 'var(--teal)'}` }}>
            <div className="stat-label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <CreditCard size={11} aria-hidden="true" /> Balance Due
            </div>
            <div className="stat-value" style={{ color: (balance ?? 0) > 0 ? 'var(--red)' : 'var(--teal)', fontSize: 18 }}>
              K {parseFloat(balance ?? 0).toLocaleString()}
            </div>
            <div className="stat-sub">{(balance ?? 0) > 0 ? 'payment required' : 'all clear'}</div>
          </div>
        </div>
      )}

      {/* Quick actions */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 8, marginBottom: 24 }}>
        {quickActions.map(({ label, icon: Icon, to, color, bg }) => (
          <button
            key={to}
            onClick={() => navigate(to)}
            aria-label={label}
            style={{
              background: bg, border: 'none', borderRadius: 12, padding: '12px 6px',
              cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
              transition: 'transform .1s, box-shadow .1s',
            }}
            onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,.08)' }}
            onMouseLeave={e => { e.currentTarget.style.transform = ''; e.currentTarget.style.boxShadow = '' }}
          >
            <div style={{ width: 36, height: 36, borderRadius: 10, background: color, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Icon size={17} color="#fff" strokeWidth={2} aria-hidden="true" />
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
            Fees <ChevronRight size={13} aria-hidden="true" />
          </button>
        </div>

        {familyStatus === 'error' ? (
          <div className="card-body">
            <p style={{ color: 'var(--muted)', fontSize: 13 }}>
              We couldn't load your children's information. Please try refreshing the page or contact the school if the issue persists.
            </p>
          </div>
        ) : familyStatus === 'loaded' && children.length === 0 ? (
          <div className="card-body">
            <p className="text-muted text-sm">No children linked yet. Contact the school office.</p>
          </div>
        ) : familyStatus === 'loaded' ? (
          <div>
            {children.map((child, i) => (
              <div
                key={child.student_id}
                onClick={() => navigate('/parent/children')}
                role="button"
                tabIndex={0}
                onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && navigate('/parent/children')}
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
                  <ChevronRight size={15} color="var(--muted)" aria-hidden="true" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="card-body">
            <p style={{ color: 'var(--muted)', fontSize: 13 }}>Loading…</p>
          </div>
        )}
      </div>

      {/* Upcoming events */}
      {events.length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-header">
            <span className="card-title">Upcoming Events</span>
            <button className="btn btn-ghost btn-sm" onClick={() => navigate('/parent/calendar')} style={{ gap: 4 }}>
              Calendar <ChevronRight size={13} aria-hidden="true" />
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
                  {new Date(ev.event_date + 'T00:00:00').getDate()}
                </div>
                <div style={{ fontSize: 9, color: '#7C3AED', textTransform: 'uppercase', letterSpacing: '.05em' }}>
                  {new Date(ev.event_date + 'T00:00:00').toLocaleString('default', { month: 'short' })}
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
            See all <ChevronRight size={13} aria-hidden="true" />
          </button>
        </div>
        {noticesStatus === 'error' ? (
          <div className="card-body">
            <p style={{ color: 'var(--muted)', fontSize: 13 }}>Couldn't load notices. <button onClick={loadNotices} style={{ color: 'var(--blue)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>Try again</button></p>
          </div>
        ) : noticesStatus === 'loading' ? (
          <div className="card-body"><p style={{ color: 'var(--muted)', fontSize: 13 }}>Loading…</p></div>
        ) : notices.length === 0 ? (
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
