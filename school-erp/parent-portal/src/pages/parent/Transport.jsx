import { useState, useEffect } from 'react'
import { Bus, MapPin, Clock, Phone, CheckCircle2, Circle, Navigation, Users } from 'lucide-react'
import api from '../../utils/api'

function fmtTime(t) {
  if (!t) return null
  return new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

function TransportCard({ studentId, studentName }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get(`/transport/my-transport/${studentId}`)
      .then(r => setData(r.data))
      .catch(() => setData(null))
      .finally(() => setLoading(false))
  }, [studentId])

  if (loading) return (
    <div className="card" style={{ marginBottom: 16, padding: 24 }}>
      <div className="loading" style={{ fontSize: 13 }}>Loading transport info…</div>
    </div>
  )

  if (!data?.assignment) {
    return (
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ padding: '20px 20px', display: 'flex', alignItems: 'center', gap: 10, color: 'var(--muted)' }}>
          <Bus size={18} strokeWidth={1.5} />
          <div>
            <div style={{ fontWeight: 700, color: 'var(--ink)', fontSize: 14, marginBottom: 2 }}>{studentName}</div>
            <div style={{ fontSize: 13 }}>No transport assignment. Contact the school office.</div>
          </div>
        </div>
      </div>
    )
  }

  const { assignment, location, manifest } = data
  const isBoarded = !!manifest?.boarded_at
  const isDropped = !!manifest?.dropped_at
  const isActive = isBoarded && !isDropped

  // Find child's stop index for timeline highlight
  const stops = assignment.stops || []
  const childStopIdx = stops.findIndex(s => s.id === assignment.stop_id)

  return (
    <div style={{ marginBottom: 20 }}>

      {/* ── Vehicle / Route Hero ─────────────────────── */}
      <div style={{
        background: 'linear-gradient(135deg, #1E3A8A 0%, #1C4ED8 60%, #2563EB 100%)',
        borderRadius: 14, padding: '20px 24px', marginBottom: 12, color: '#fff',
        position: 'relative', overflow: 'hidden',
      }}>
        {/* Decorative circles */}
        <div style={{ position: 'absolute', right: -24, top: -24, width: 140, height: 140, borderRadius: '50%', background: 'rgba(255,255,255,.05)', pointerEvents: 'none' }} />
        <div style={{ position: 'absolute', right: 44, top: 36, width: 70, height: 70, borderRadius: '50%', background: 'rgba(255,255,255,.04)', pointerEvents: 'none' }} />

        <div style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.1em', color: 'rgba(255,255,255,.5)', marginBottom: 3 }}>
              {studentName}
            </div>
            <div style={{ fontSize: 22, fontWeight: 900, letterSpacing: '-.01em', fontFamily: 'monospace', lineHeight: 1 }}>
              {assignment.plate_number || 'No vehicle'}
            </div>
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,.6)', marginTop: 3 }}>
              {assignment.route_name || 'Unknown route'}
            </div>
            {assignment.driver_name && (
              <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{
                  background: 'rgba(255,255,255,.12)', border: '1px solid rgba(255,255,255,.15)',
                  padding: '3px 10px', borderRadius: 20, fontSize: 12, fontWeight: 600,
                  display: 'flex', alignItems: 'center', gap: 5,
                }}>
                  <Bus size={11} strokeWidth={2} /> {assignment.driver_name}
                </span>
              </div>
            )}
          </div>

          {/* Status pill */}
          <div style={{
            display: 'flex', alignItems: 'center', gap: 7,
            background: isBoarded ? 'rgba(16,185,129,.2)' : 'rgba(255,255,255,.08)',
            border: `1px solid ${isBoarded ? 'rgba(16,185,129,.45)' : 'rgba(255,255,255,.12)'}`,
            borderRadius: 20, padding: '7px 14px', alignSelf: 'flex-start', flexShrink: 0,
          }}>
            <span style={{
              width: 7, height: 7, borderRadius: '50%', flexShrink: 0,
              background: isBoarded ? '#10B981' : 'rgba(255,255,255,.25)',
              boxShadow: isBoarded ? '0 0 0 3px rgba(16,185,129,.25)' : 'none',
            }} />
            <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '.05em', color: isBoarded ? '#6EE7B7' : 'rgba(255,255,255,.4)' }}>
              {isDropped ? 'DROPPED' : isBoarded ? 'ON BUS' : 'WAITING'}
            </span>
          </div>
        </div>
      </div>

      {/* ── Today's Status ───────────────────────────── */}
      {isActive ? (
        <div style={{
          background: 'linear-gradient(135deg, #064E3B 0%, #065F46 100%)',
          borderRadius: 14, padding: '16px 20px', marginBottom: 12, color: '#fff',
        }}>
          <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.08em', color: 'rgba(255,255,255,.5)', marginBottom: 8 }}>
            Today's Status
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 800, color: '#34D399' }}>On the bus</div>
              {manifest?.boarded_at && (
                <div style={{ fontSize: 12, color: 'rgba(255,255,255,.5)', marginTop: 2 }}>
                  Boarded at {fmtTime(manifest.boarded_at)}
                </div>
              )}
            </div>
            <CheckCircle2 size={28} strokeWidth={2} color="#34D399" />
          </div>
        </div>
      ) : isDropped ? (
        <div style={{
          background: 'linear-gradient(135deg, #1E3A8A 0%, #1E40AF 100%)',
          borderRadius: 14, padding: '16px 20px', marginBottom: 12, color: '#fff',
        }}>
          <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.08em', color: 'rgba(255,255,255,.5)', marginBottom: 8 }}>
            Today's Status
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 800, color: '#93C5FD' }}>Dropped off safely</div>
              <div style={{ fontSize: 12, color: 'rgba(255,255,255,.5)', marginTop: 2 }}>
                Arrived at {fmtTime(manifest.dropped_at)}
              </div>
            </div>
            <CheckCircle2 size={28} strokeWidth={2} color="#93C5FD" />
          </div>
        </div>
      ) : null}

      {/* ── Quick info stats ─────────────────────────── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(90px, 1fr))', gap: 10, marginBottom: 12 }}>
        <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 10, padding: '12px 14px', textAlign: 'center' }}>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--muted)', marginBottom: 4 }}>Stop</div>
          <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--ink)', lineHeight: 1.3 }}>{assignment.stop_name || '—'}</div>
        </div>
        <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 10, padding: '12px 14px', textAlign: 'center' }}>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--muted)', marginBottom: 4 }}>Pickup</div>
          <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--ink)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3 }}>
            <Clock size={11} color="var(--muted)" />
            {assignment.pickup_time ? assignment.pickup_time.slice(0, 5) : '—'}
          </div>
        </div>
        <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 10, padding: '12px 14px', textAlign: 'center' }}>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--muted)', marginBottom: 4 }}>Today</div>
          <div style={{ fontWeight: 700, fontSize: 12, color: isDropped ? '#2563EB' : isBoarded ? '#059669' : 'var(--muted)' }}>
            {isDropped ? 'Dropped' : isBoarded ? 'Boarded' : 'Awaiting'}
          </div>
        </div>
      </div>

      {/* ── Driver contact ───────────────────────────── */}
      {assignment.driver_phone && (
        <a href={`tel:${assignment.driver_phone}`} style={{
          display: 'flex', alignItems: 'center', gap: 12, textDecoration: 'none',
          background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12,
          padding: '13px 16px', marginBottom: 12, transition: 'background .1s',
        }}
          onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
          onMouseLeave={e => e.currentTarget.style.background = 'var(--card)'}
        >
          <div style={{ width: 36, height: 36, borderRadius: 9, background: '#D1FAE5', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Phone size={16} color="#065F46" strokeWidth={1.75} />
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--muted)' }}>Call Driver</div>
            <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--ink)', marginTop: 1 }}>{assignment.driver_name || 'Driver'}</div>
          </div>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#059669' }}>{assignment.driver_phone}</div>
        </a>
      )}

      {/* ── Route Stop Timeline ──────────────────────── */}
      {stops.length > 0 && (
        <div className="card" style={{ marginBottom: 12 }}>
          <div className="card-header" style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface)' }}>
            <span className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <MapPin size={14} strokeWidth={2} /> Route Stops
            </span>
          </div>
          <div style={{ padding: '16px 20px' }}>
            <div style={{ position: 'relative', paddingLeft: 22 }}>
              <div style={{ position: 'absolute', left: 6, top: 8, bottom: 8, width: 2, background: 'var(--border)', borderRadius: 2 }} />
              {stops.map((s, i) => {
                const isFirst = i === 0
                const isLast = i === stops.length - 1
                const isChildStop = i === childStopIdx
                const dotColor = isChildStop ? '#6366F1' : isFirst ? '#1C4ED8' : isLast ? '#DC2626' : 'var(--muted)'
                const dotBg = isChildStop ? '#EEF2FF' : isFirst ? '#DBEAFE' : isLast ? '#FEE2E2' : 'var(--border)'

                return (
                  <div key={s.id} style={{ position: 'relative', display: 'flex', flexDirection: 'column', marginBottom: i < stops.length - 1 ? 16 : 0 }}>
                    <div style={{
                      position: 'absolute', left: -22, top: 2,
                      width: 14, height: 14, borderRadius: '50%',
                      background: dotBg, border: `2px solid ${dotColor}`,
                    }} />
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontWeight: isChildStop ? 700 : 600, fontSize: 13, color: isChildStop ? '#6366F1' : 'var(--ink)' }}>
                        {s.name}
                      </span>
                      {isChildStop && (
                        <span style={{ fontSize: 10, fontWeight: 700, background: '#EEF2FF', color: '#6366F1', padding: '1px 6px', borderRadius: 6 }}>
                          Your stop
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 8, marginTop: 2 }}>
                      {s.pickup_time && (
                        <span style={{ fontSize: 11, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 3 }}>
                          <Clock size={9} strokeWidth={2} /> {s.pickup_time.slice(0, 5)}
                        </span>
                      )}
                      {isFirst && <span style={{ fontSize: 10, color: '#1C4ED8', fontWeight: 700 }}>START</span>}
                      {isLast && <span style={{ fontSize: 10, color: '#DC2626', fontWeight: 700 }}>END</span>}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {/* ── View on map ──────────────────────────────── */}
      {location && (
        <a
          href={`https://maps.google.com/?q=${location.latitude},${location.longitude}`}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            background: '#1C4ED8', color: '#fff', textDecoration: 'none',
            borderRadius: 12, padding: '13px 20px', fontWeight: 700, fontSize: 14,
          }}
        >
          <Navigation size={16} strokeWidth={2} /> View Bus on Map
        </a>
      )}
    </div>
  )
}

export default function ParentTransport() {
  const [children, setChildren] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get('/fees/family')
      .then(r => setChildren(r.data?.children ?? []))
      .catch(() => setChildren([]))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="loading">Loading…</div>

  return (
    <div className="fade-up">
      <div className="page-header">
        <h1 className="page-title">Transport</h1>
        <p className="page-subtitle">Bus routes, live tracking and pickup info</p>
      </div>

      {children.length === 0 ? (
        <div className="card">
          <div style={{ padding: '40px 24px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, textAlign: 'center' }}>
            <div style={{ width: 56, height: 56, borderRadius: '50%', background: 'var(--bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Bus size={24} strokeWidth={1.5} color="var(--muted)" />
            </div>
            <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink)' }}>No children linked</div>
            <div style={{ fontSize: 13, color: 'var(--muted)', maxWidth: 260 }}>Contact the school office to link your children to your account.</div>
          </div>
        </div>
      ) : (
        children.map(child => (
          <TransportCard
            key={child.student_id}
            studentId={child.student_id}
            studentName={`${child.first_name} ${child.last_name}`}
          />
        ))
      )}
    </div>
  )
}
