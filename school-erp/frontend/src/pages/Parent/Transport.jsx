import { useState, useEffect, useRef } from 'react'
import { Bus, MapPin, Clock, User, Phone, Navigation, CheckCircle2, Home, AlertCircle, ExternalLink } from 'lucide-react'
import api from '../../utils/api'
import useChildren from '../../hooks/useChildren'
import ChildPicker from '../../components/Shared/ChildPicker'

// ── helpers ────────────────────────────────────────────────────────────────
function fmtTime(iso) {
  if (!iso) return null
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

function timeAgo(iso) {
  if (!iso) return null
  const secs = Math.floor((Date.now() - new Date(iso)) / 1000)
  if (secs < 60) return `${secs}s ago`
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`
  return `${Math.floor(secs / 3600)}h ago`
}

function locationAge(iso) {
  if (!iso) return Infinity
  return (Date.now() - new Date(iso)) / 1000
}

// ── Trip state ─────────────────────────────────────────────────────────────
function tripState(manifest, location) {
  if (manifest?.dropped_at) return 'dropped'
  if (manifest?.boarded_at) return 'boarded'
  if (location) return 'in_transit'   // bus is out, child not yet boarded
  return 'waiting'
}

const STATE_CONFIG = {
  dropped:    { label: 'Arrived Safely',     gradient: 'linear-gradient(135deg, #1E3A8A 0%, #1C4ED8 100%)', pill: '#3B82F6', pillBg: 'rgba(59,130,246,.2)',    pillText: '#BFDBFE', Icon: Home        },
  boarded:    { label: 'On the Bus',          gradient: 'linear-gradient(135deg, #064E3B 0%, #065F46 100%)', pill: '#10B981', pillBg: 'rgba(16,185,129,.2)',   pillText: '#A7F3D0', Icon: CheckCircle2 },
  in_transit: { label: 'Bus is on the Way',  gradient: 'linear-gradient(135deg, #78350F 0%, #92400E 100%)', pill: '#F59E0B', pillBg: 'rgba(245,158,11,.2)',   pillText: '#FDE68A', Icon: Bus         },
  waiting:    { label: 'Awaiting Trip Start', gradient: 'linear-gradient(135deg, #1E293B 0%, #334155 100%)', pill: '#64748B', pillBg: 'rgba(100,116,139,.2)',  pillText: '#CBD5E1', Icon: Clock       },
}

// ── Sub-components ──────────────────────────────────────────────────────────
function InfoRow({ icon: Icon, label, value, href }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 0', borderBottom: '1px solid var(--border)' }}>
      <div style={{
        width: 30, height: 30, borderRadius: 8, flexShrink: 0,
        background: 'var(--surface)', border: '1px solid var(--border)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        <Icon size={14} strokeWidth={2} color="var(--muted)" />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--muted)', marginBottom: 1 }}>{label}</div>
        {href
          ? <a href={href} style={{ fontSize: 13, fontWeight: 600, color: '#1C4ED8', textDecoration: 'none' }}>{value}</a>
          : <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>{value || '—'}</div>
        }
      </div>
    </div>
  )
}

// ── Main ───────────────────────────────────────────────────────────────────
export default function ParentTransport() {
  const { children, loading, selectedId, selectedChild, selectChild } = useChildren()
  const [data, setData] = useState(null)
  const [lastRefresh, setLastRefresh] = useState(null)
  const [, tick] = useState(0)
  const pollRef = useRef(null)

  const load = () => {
    if (!selectedId) return
    api.get(`/transport/my-transport/${selectedId}`)
      .then(r => { setData(r.data); setLastRefresh(new Date()) })
      .catch(() => setData(null))
  }

  useEffect(() => {
    load()
    clearInterval(pollRef.current)
    pollRef.current = setInterval(load, 10000)
    return () => clearInterval(pollRef.current)
  }, [selectedId])

  // tick for timeAgo updates every 30s
  useEffect(() => {
    const t = setInterval(() => tick(n => n + 1), 30000)
    return () => clearInterval(t)
  }, [])

  if (loading) return <div className="loading" style={{ padding: 48, textAlign: 'center' }}>Loading…</div>

  const assignment = data?.assignment
  const location   = data?.location
  const manifest   = data?.manifest
  const state      = assignment ? tripState(manifest, location) : null
  const cfg        = state ? STATE_CONFIG[state] : null
  const ageSeconds = location ? locationAge(location.recorded_at) : Infinity
  const isLive     = ageSeconds < 120
  const isRecent   = ageSeconds < 600
  const mapsUrl    = location ? `https://www.google.com/maps?q=${location.latitude},${location.longitude}` : null
  const childName  = selectedChild ? `${selectedChild.first_name} ${selectedChild.last_name}` : ''

  return (
    <div>
      {/* ── Header ──────────────────────────────────────────────────── */}
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 className="page-title">Bus Tracking</h1>
          <p className="page-subtitle">{childName || 'Select a child to view transport'}</p>
        </div>
        <ChildPicker children={children} selectedId={selectedId} onChange={selectChild} />
      </div>

      {!assignment ? (
        <div className="empty">
          <div className="empty-icon"><Bus size={36} strokeWidth={1.5} /></div>
          <div className="empty-title">No bus route assigned</div>
          <p className="text-muted" style={{ textAlign: 'center', marginTop: 8, fontSize: 13 }}>
            {childName} has not been assigned to a school bus route.<br />
            Contact the school office to arrange transport.
          </p>
        </div>
      ) : (
        <>
          {/* ── Child + Route Hero ─────────────────────────────────── */}
          <div style={{
            background: cfg.gradient,
            borderRadius: 14, padding: '20px 24px', marginBottom: 14,
            color: '#fff', position: 'relative', overflow: 'hidden',
          }}>
            {/* Decorative circles */}
            <div style={{ position: 'absolute', right: -20, top: -20, width: 160, height: 160, borderRadius: '50%', background: 'rgba(255,255,255,.04)', pointerEvents: 'none' }} />
            <div style={{ position: 'absolute', right: 56, bottom: -32, width: 100, height: 100, borderRadius: '50%', background: 'rgba(255,255,255,.03)', pointerEvents: 'none' }} />

            <div style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 14 }}>
              <div>
                <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.1em', color: 'rgba(255,255,255,.5)', marginBottom: 5 }}>
                  Bus Assignment
                </div>
                <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-.01em', lineHeight: 1.2, marginBottom: 4 }}>
                  {childName}
                </div>
                {assignment.route_name && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap', marginTop: 8 }}>
                    <span style={{
                      background: 'rgba(255,255,255,.12)', border: '1px solid rgba(255,255,255,.15)',
                      padding: '4px 11px', borderRadius: 20, fontSize: 12, fontWeight: 600,
                      display: 'flex', alignItems: 'center', gap: 5,
                    }}>
                      <Bus size={11} strokeWidth={2} /> {assignment.route_name}
                    </span>
                    {assignment.stop_name && (
                      <span style={{ fontSize: 12, color: 'rgba(255,255,255,.5)', display: 'flex', alignItems: 'center', gap: 4 }}>
                        <MapPin size={11} strokeWidth={2} /> {assignment.stop_name}
                      </span>
                    )}
                    {assignment.pickup_time && (
                      <span style={{ fontSize: 12, color: 'rgba(255,255,255,.5)', display: 'flex', alignItems: 'center', gap: 4 }}>
                        <Clock size={11} strokeWidth={2} /> {assignment.pickup_time.slice(0, 5)}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Status pill */}
              <div style={{
                display: 'flex', alignItems: 'center', gap: 7,
                background: cfg.pillBg, border: `1px solid rgba(255,255,255,.15)`,
                borderRadius: 20, padding: '7px 14px', alignSelf: 'flex-start',
              }}>
                <span style={{
                  width: 7, height: 7, borderRadius: '50%', flexShrink: 0,
                  background: cfg.pill,
                  boxShadow: state === 'boarded' || state === 'in_transit'
                    ? `0 0 0 3px ${cfg.pillBg}` : 'none',
                }} />
                <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '.05em', color: cfg.pillText }}>
                  {cfg.label.toUpperCase()}
                </span>
              </div>
            </div>

            {/* Trip detail line */}
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid rgba(255,255,255,.1)', display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
              {manifest?.boarded_at && (
                <span style={{ fontSize: 12, color: 'rgba(255,255,255,.65)', display: 'flex', alignItems: 'center', gap: 5 }}>
                  <CheckCircle2 size={12} strokeWidth={2} />
                  Boarded {fmtTime(manifest.boarded_at)}
                </span>
              )}
              {manifest?.dropped_at && (
                <span style={{ fontSize: 12, color: 'rgba(255,255,255,.65)', display: 'flex', alignItems: 'center', gap: 5 }}>
                  <Home size={12} strokeWidth={2} />
                  Dropped off {fmtTime(manifest.dropped_at)}
                </span>
              )}
              {!manifest?.boarded_at && state === 'in_transit' && (
                <span style={{ fontSize: 12, color: 'rgba(255,255,255,.5)' }}>
                  Bus is active — your child has not boarded yet
                </span>
              )}
              {state === 'waiting' && (
                <span style={{ fontSize: 12, color: 'rgba(255,255,255,.4)' }}>
                  Trip has not started yet today
                </span>
              )}
              {lastRefresh && (
                <span style={{ marginLeft: 'auto', fontSize: 11, color: 'rgba(255,255,255,.3)', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ width: 5, height: 5, borderRadius: '50%', background: 'rgba(255,255,255,.3)', display: 'inline-block' }} />
                  Updated {timeAgo(lastRefresh)}
                </span>
              )}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            {/* ── Route & Stop Info ─────────────────────────────────── */}
            <div className="card">
              <div className="card-header" style={{ background: 'var(--surface)' }}>
                <span className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <MapPin size={14} strokeWidth={2} /> Route & Stop
                </span>
              </div>
              <div className="card-body" style={{ padding: '4px 16px 12px' }}>
                <InfoRow icon={Bus}   label="Route"       value={assignment.route_name} />
                <InfoRow icon={MapPin} label="Your Stop"  value={assignment.stop_name} />
                <InfoRow icon={Clock}  label="Pickup Time" value={assignment.pickup_time ? assignment.pickup_time.slice(0, 5) : null} />
                <div style={{ borderBottom: 'none' }}>
                  <InfoRow icon={Navigation} label="Vehicle"  value={assignment.plate_number} />
                </div>
              </div>
            </div>

            {/* ── Driver Info ──────────────────────────────────────── */}
            <div className="card">
              <div className="card-header" style={{ background: 'var(--surface)' }}>
                <span className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <User size={14} strokeWidth={2} /> Driver
                </span>
              </div>
              <div className="card-body" style={{ padding: '4px 16px 12px' }}>
                {assignment.driver_name ? (
                  <>
                    <InfoRow icon={User}  label="Driver Name"  value={assignment.driver_name} />
                    <InfoRow
                      icon={Phone}
                      label="Contact"
                      value={assignment.driver_phone || 'Not available'}
                      href={assignment.driver_phone ? `tel:${assignment.driver_phone}` : null}
                    />
                    {/* Driver identity card */}
                    <div style={{
                      marginTop: 12, padding: '10px 12px', borderRadius: 10,
                      background: 'var(--surface)', border: '1px solid var(--border)',
                      display: 'flex', alignItems: 'center', gap: 10,
                    }}>
                      <div style={{
                        width: 36, height: 36, borderRadius: '50%', flexShrink: 0,
                        background: '#EFF6FF', border: '2px solid #DBEAFE',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                      }}>
                        <User size={16} strokeWidth={2} color="#1C4ED8" />
                      </div>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--ink)' }}>{assignment.driver_name}</div>
                        {assignment.driver_phone && (
                          <a href={`tel:${assignment.driver_phone}`} style={{ fontSize: 12, color: '#1C4ED8', textDecoration: 'none', fontWeight: 500 }}>
                            {assignment.driver_phone}
                          </a>
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  <div style={{ padding: '16px 0', color: 'var(--muted)', fontSize: 13, display: 'flex', alignItems: 'center', gap: 7 }}>
                    <AlertCircle size={14} strokeWidth={2} />
                    Driver not yet assigned to this vehicle
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* ── Live Location ──────────────────────────────────────── */}
          <div className="card" style={{ marginTop: 14, overflow: 'hidden' }}>
            <div className="card-header" style={{
              background: location ? (isLive ? '#F0FDF4' : isRecent ? '#FFFBEB' : 'var(--surface)') : 'var(--surface)',
              borderBottom: '1px solid var(--border)',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            }}>
              <span className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <Navigation size={14} strokeWidth={2} color={location ? (isLive ? '#059669' : isRecent ? '#D97706' : 'var(--muted)') : 'var(--muted)'} />
                Live Location
                {location && (
                  <span style={{
                    display: 'inline-flex', alignItems: 'center', gap: 4,
                    padding: '2px 8px', borderRadius: 10, fontSize: 10, fontWeight: 700,
                    background: isLive ? '#D1FAE5' : isRecent ? '#FEF3C7' : '#F1F5F9',
                    color: isLive ? '#065F46' : isRecent ? '#92400E' : 'var(--muted)',
                    marginLeft: 4,
                  }}>
                    <span style={{
                      width: 5, height: 5, borderRadius: '50%',
                      background: isLive ? '#10B981' : isRecent ? '#F59E0B' : '#94A3B8',
                      display: 'inline-block',
                    }} />
                    {isLive ? 'Live' : isRecent ? 'Recent' : 'Stale'}
                  </span>
                )}
              </span>
              {location && (
                <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                  Updated {timeAgo(location.recorded_at)}
                </span>
              )}
            </div>

            <div className="card-body">
              {!location ? (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '28px 0', gap: 10 }}>
                  <div style={{
                    width: 56, height: 56, borderRadius: '50%',
                    background: 'var(--surface)', border: '1px solid var(--border)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    <Bus size={24} strokeWidth={1.5} color="var(--muted)" />
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--ink)' }}>No location data yet</div>
                  <div style={{ fontSize: 13, color: 'var(--muted)', textAlign: 'center' }}>
                    The driver hasn't started today's trip.<br />
                    Location will appear here once the bus is en route.
                  </div>
                </div>
              ) : (
                <div>
                  {/* Location display block */}
                  <div style={{
                    display: 'flex', alignItems: 'center', gap: 14,
                    padding: '14px 16px',
                    background: isLive ? '#F0FDF4' : isRecent ? '#FFFBEB' : 'var(--surface)',
                    borderRadius: 10, border: `1px solid ${isLive ? '#BBF7D0' : isRecent ? '#FDE68A' : 'var(--border)'}`,
                    marginBottom: 14,
                  }}>
                    {/* Vehicle icon with pulse for live */}
                    <div style={{ position: 'relative', flexShrink: 0 }}>
                      <div style={{
                        width: 44, height: 44, borderRadius: '50%',
                        background: isLive ? '#D1FAE5' : isRecent ? '#FEF3C7' : '#F1F5F9',
                        border: `2px solid ${isLive ? '#6EE7B7' : isRecent ? '#FDE68A' : 'var(--border)'}`,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                      }}>
                        <Bus size={20} strokeWidth={2} color={isLive ? '#059669' : isRecent ? '#D97706' : 'var(--muted)'} />
                      </div>
                      {isLive && (
                        <span style={{
                          position: 'absolute', top: -2, right: -2,
                          width: 10, height: 10, borderRadius: '50%',
                          background: '#10B981', border: '2px solid #fff',
                        }} />
                      )}
                    </div>

                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--ink)', marginBottom: 3 }}>
                        {assignment.plate_number || 'Bus'}
                        {assignment.driver_name && (
                          <span style={{ fontWeight: 400, color: 'var(--muted)', fontSize: 12, marginLeft: 6 }}>
                            · {assignment.driver_name}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--muted)', fontFamily: 'monospace' }}>
                        {parseFloat(location.latitude).toFixed(5)}, {parseFloat(location.longitude).toFixed(5)}
                      </div>
                      <div style={{ fontSize: 11, color: isLive ? '#059669' : isRecent ? '#D97706' : 'var(--muted)', marginTop: 2, fontWeight: 600 }}>
                        {isLive ? '● Live now' : `Last seen ${timeAgo(location.recorded_at)}`}
                      </div>
                    </div>

                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noreferrer"
                      style={{
                        display: 'flex', alignItems: 'center', gap: 5,
                        padding: '8px 14px', borderRadius: 8, fontSize: 12, fontWeight: 700,
                        background: '#1C4ED8', color: '#fff', textDecoration: 'none',
                        flexShrink: 0,
                      }}
                    >
                      <ExternalLink size={12} strokeWidth={2} />
                      Maps
                    </a>
                  </div>

                  {/* Staleness note for old location */}
                  {!isRecent && (
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: 8,
                      padding: '8px 12px', borderRadius: 8,
                      background: '#FFF7ED', border: '1px solid #FDE68A',
                      fontSize: 12, color: '#92400E',
                    }}>
                      <AlertCircle size={13} strokeWidth={2} />
                      Location data is over 10 minutes old. The driver may not be actively tracking.
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
