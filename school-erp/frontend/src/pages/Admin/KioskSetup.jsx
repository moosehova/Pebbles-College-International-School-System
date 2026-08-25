import { useState, useEffect } from 'react'
import { Copy, RefreshCw, Monitor } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { useAuth } from '../../context/AuthContext'

export default function KioskSetup() {
  const { user } = useAuth()
  const [pin, setPin] = useState(null)
  const [loading, setLoading] = useState(true)
  const [resetting, setResetting] = useState(false)

  const load = () => {
    api.get('/kiosk/pin').then(r => setPin(r.data.kiosk_pin)).catch(() => setPin(null)).finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [])

  const handleReset = async () => {
    setResetting(true)
    try {
      const res = await api.post('/kiosk/pin/reset')
      setPin(res.data.kiosk_pin)
      toast.success('New kiosk PIN generated')
    } catch {
      toast.error('Failed to generate PIN')
    } finally {
      setResetting(false)
    }
  }

  const kioskUrl = `${window.location.origin}/kiosk?school=${user?.school_id || ''}`

  const copyUrl = () => {
    navigator.clipboard.writeText(kioskUrl)
    toast.success('Kiosk URL copied!')
  }
  const copyPin = () => {
    if (pin) { navigator.clipboard.writeText(pin); toast.success('PIN copied!') }
  }

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Kiosk Setup</h1>
        <p className="page-subtitle">Configure a tablet as a self-service student check-in station</p>
      </div>

      <div className="grid-2">
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Kiosk PIN</span></div>
          <div className="card-body">
            <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 20 }}>
              This 6-digit PIN unlocks the kiosk on any tablet. Keep it private — anyone with the PIN
              can check students in. Regenerate it if it's been shared accidentally.
            </p>

            {loading ? (
              <div style={{ fontSize: 13, color: 'var(--muted)' }}>Loading…</div>
            ) : pin ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 20 }}>
                  <div style={{
                    fontSize: 38, fontWeight: 800, letterSpacing: 10,
                    color: 'var(--ink)', fontFamily: 'monospace',
                    background: 'var(--bg)', padding: '12px 20px', borderRadius: 12,
                    border: '2px solid var(--border)', flex: 1, textAlign: 'center',
                  }}>{pin}</div>
                  <button className="btn btn-ghost btn-icon" onClick={copyPin} title="Copy PIN">
                    <Copy size={16} strokeWidth={2} />
                  </button>
                </div>
                <button className="btn btn-secondary" onClick={handleReset} disabled={resetting}>
                  <RefreshCw size={14} strokeWidth={2} /> {resetting ? 'Generating…' : 'Generate new PIN'}
                </button>
              </>
            ) : (
              <>
                <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 16 }}>No PIN set yet. Generate one to activate the kiosk.</p>
                <button className="btn btn-primary" onClick={handleReset} disabled={resetting}>
                  {resetting ? 'Generating…' : 'Generate PIN'}
                </button>
              </>
            )}
          </div>
        </div>

        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Kiosk URL</span></div>
          <div className="card-body">
            <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 16 }}>
              Open this URL on the tablet you want to use as a kiosk. Bookmark it or set it as
              the home page. The tablet stays on the check-in screen until the browser is closed.
            </p>
            <div style={{
              background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 8,
              padding: '10px 14px', fontSize: 12, fontFamily: 'monospace',
              wordBreak: 'break-all', color: 'var(--blue)', marginBottom: 14,
            }}>{kioskUrl}</div>
            <div className="flex gap-2">
              <button className="btn btn-primary btn-sm" onClick={copyUrl}>
                <Copy size={13} strokeWidth={2} /> Copy URL
              </button>
              <a href={kioskUrl} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">
                <Monitor size={13} strokeWidth={2} /> Open kiosk
              </a>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="card-title">How it works</span></div>
        <div className="card-body">
          <ol style={{ fontSize: 13, color: '#475569', lineHeight: 2.2, paddingLeft: 20 }}>
            <li>Generate a PIN above (do this once).</li>
            <li>On a tablet, open the kiosk URL and enter the PIN — the kiosk activates.</li>
            <li>Students type their student number on the numeric pad and tap <strong>Check In</strong>.</li>
            <li>Their attendance is recorded as <em>Present</em> for today.</li>
            <li>The screen resets automatically after 5 seconds for the next student.</li>
            <li>The kiosk works on any browser — no app install needed.</li>
          </ol>
          <div className="alert alert-info" style={{ marginTop: 16 }}>
            The kiosk does not require a staff login. It only knows the school PIN — not any admin credentials.
            If a tablet is lost or stolen, generate a new PIN and the old PIN stops working immediately.
          </div>
        </div>
      </div>
    </div>
  )
}
