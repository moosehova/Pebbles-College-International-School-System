import { useState, useCallback } from 'react'
import { CheckCircle, AlertTriangle, XCircle, RefreshCw, Activity, Clock } from 'lucide-react'
import api from '../../utils/api'

const STATUS_META = {
  ok:    { icon: CheckCircle,    color: 'var(--green)',  bg: '#f0fdf4', label: 'OK' },
  warn:  { icon: AlertTriangle,  color: 'var(--amber)',  bg: '#fffbeb', label: 'Warning' },
  error: { icon: XCircle,        color: 'var(--red)',    bg: '#fef2f2', label: 'Error' },
}

const GROUPS = [
  { heading: 'Infrastructure',   keys: ['Database', 'Database URL', 'JWT Secret'] },
  { heading: 'School Data',      keys: ['Students', 'Staff', 'Users', 'Classes', 'Academic Years', 'School Record', 'Academic Year', 'Fee Structures'] },
  { heading: 'Email & Comms',    keys: ['Email (Resend)', 'Email (SMTP)', 'Email', 'Frontend URL', 'Parent Portal URL'] },
  { heading: 'Optional Services', keys: ['Resend API Key', 'Storage Bucket', 'ZRA Client ID'] },
  { heading: 'Activity',         keys: ['Audit Logs', 'Urgent Maintenance'] },
]

function StatusBadge({ status }) {
  const m = STATUS_META[status] || STATUS_META.warn
  const Icon = m.icon
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 600,
      color: m.color, background: m.bg, padding: '2px 8px', borderRadius: 99, border: `1px solid ${m.color}33` }}>
      <Icon size={11} strokeWidth={2.5} />
      {m.label}
    </span>
  )
}

function CheckRow({ check }) {
  const m = STATUS_META[check.status] || STATUS_META.warn
  const Icon = m.icon
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0',
      borderBottom: '1px solid var(--border)' }}>
      <Icon size={16} strokeWidth={2} color={m.color} style={{ flexShrink: 0 }} />
      <div style={{ flex: 1 }}>
        <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink)' }}>{check.name}</div>
        <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 1 }}>{check.detail}</div>
      </div>
      <StatusBadge status={check.status} />
    </div>
  )
}

export default function SystemHealth() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [lastRun, setLastRun] = useState(null)

  const run = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await api.get('/health/detailed')
      setData(res.data)
      setLastRun(new Date())
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Failed to run health check')
    } finally {
      setLoading(false)
    }
  }, [])

  // Group checks by category
  const grouped = []
  const placed = new Set()
  if (data?.checks) {
    for (const group of GROUPS) {
      const items = data.checks.filter(c => group.keys.includes(c.name))
      if (items.length > 0) {
        grouped.push({ heading: group.heading, items })
        items.forEach(c => placed.add(c.name))
      }
    }
    const rest = data.checks.filter(c => !placed.has(c.name))
    if (rest.length > 0) grouped.push({ heading: 'Other', items: rest })
  }

  const summaryItems = data ? [
    { label: 'Healthy', value: data.summary.ok,    color: 'var(--green)' },
    { label: 'Warnings', value: data.summary.warn,  color: 'var(--amber)' },
    { label: 'Errors',   value: data.summary.error, color: 'var(--red)' },
    { label: 'Checked',  value: data.summary.total, color: 'var(--ink)' },
  ] : []

  const overallStatus = !data ? null
    : data.summary.error > 0 ? 'error'
    : data.summary.warn  > 0 ? 'warn'
    : 'ok'

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">System Health</h1>
          <p className="page-subtitle">Live diagnostic check of all system components</p>
        </div>
        <button className="btn btn-primary" onClick={run} disabled={loading} style={{ gap: 6 }}>
          <RefreshCw size={14} strokeWidth={2.5} style={{ animation: loading ? 'spin 1s linear infinite' : 'none' }} />
          {loading ? 'Checking…' : data ? 'Re-run Check' : 'Run Health Check'}
        </button>
      </div>

      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>

      {error && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px',
          background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 8, marginBottom: 16,
          color: 'var(--red)', fontSize: 13 }}>
          <XCircle size={16} strokeWidth={2} />
          {error}
        </div>
      )}

      {!data && !loading && !error && (
        <div style={{ textAlign: 'center', padding: '60px 24px', color: 'var(--muted)' }}>
          <Activity size={40} strokeWidth={1.5} style={{ marginBottom: 12, opacity: 0.4 }} />
          <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>No check run yet</div>
          <div style={{ fontSize: 13 }}>Click "Run Health Check" to scan all system components</div>
        </div>
      )}

      {data && (
        <>
          {/* Summary bar */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 20px',
            background: overallStatus === 'ok' ? '#f0fdf4' : overallStatus === 'error' ? '#fef2f2' : '#fffbeb',
            border: `1px solid ${STATUS_META[overallStatus]?.color}44`,
            borderRadius: 10, marginBottom: 20, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1 }}>
              {(() => { const m = STATUS_META[overallStatus]; const Icon = m.icon; return <Icon size={18} strokeWidth={2} color={m.color} /> })()}
              <span style={{ fontWeight: 700, fontSize: 14, color: STATUS_META[overallStatus].color }}>
                {overallStatus === 'ok' ? 'All systems operational' : overallStatus === 'error' ? 'Critical issues detected' : 'Some warnings to review'}
              </span>
            </div>
            <div style={{ display: 'flex', gap: 20 }}>
              {summaryItems.map(({ label, value, color }) => (
                <div key={label} style={{ textAlign: 'center' }}>
                  <div style={{ fontWeight: 800, fontSize: 20, color, lineHeight: 1 }}>{value}</div>
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>{label}</div>
                </div>
              ))}
            </div>
            {lastRun && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--muted)' }}>
                <Clock size={11} strokeWidth={2} />
                {lastRun.toLocaleTimeString()} · {data.summary.durationMs}ms
              </div>
            )}
          </div>

          {/* Grouped checks */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 16 }}>
            {grouped.map(({ heading, items }) => {
              const groupStatus = items.some(c => c.status === 'error') ? 'error'
                : items.some(c => c.status === 'warn') ? 'warn' : 'ok'
              const m = STATUS_META[groupStatus]
              return (
                <div key={heading} className="card" style={{ marginBottom: 0 }}>
                  <div className="card-header" style={{ paddingBottom: 0, borderBottom: 'none' }}>
                    <span className="card-title" style={{ fontSize: 13 }}>{heading}</span>
                    <StatusBadge status={groupStatus} />
                  </div>
                  <div style={{ padding: '0 20px 8px' }}>
                    {items.map(c => (
                      <CheckRow key={c.name} check={c} />
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
