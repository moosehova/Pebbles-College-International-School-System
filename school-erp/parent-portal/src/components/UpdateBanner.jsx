import { useState, useCallback } from 'react'
import { RefreshCw, X } from 'lucide-react'
import { useVersionCheck } from '../hooks/useVersionCheck'

export default function UpdateBanner() {
  const [visible, setVisible] = useState(false)
  const onNewVersion = useCallback(() => setVisible(true), [])
  useVersionCheck(onNewVersion)

  if (!visible) return null

  return (
    <div style={{
      position: 'fixed', bottom: 90, left: '50%', transform: 'translateX(-50%)',
      display: 'flex', alignItems: 'center', gap: 12,
      background: '#0F172A', color: '#fff',
      borderRadius: 12, padding: '12px 12px 12px 18px',
      boxShadow: '0 8px 32px rgba(0,0,0,.3)',
      zIndex: 9999, fontSize: 14, whiteSpace: 'nowrap',
      maxWidth: 'calc(100vw - 32px)',
    }}>
      <RefreshCw size={15} strokeWidth={2} style={{ flexShrink: 0, opacity: 0.75 }} />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>New version available.</span>
      <button
        onClick={() => window.location.reload()}
        style={{
          background: '#6366F1', color: '#fff', border: 'none', borderRadius: 7,
          padding: '6px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer',
          flexShrink: 0,
        }}
      >
        Update
      </button>
      <button
        onClick={() => setVisible(false)}
        aria-label="Dismiss"
        style={{
          background: 'none', border: 'none', color: 'rgba(255,255,255,.4)',
          cursor: 'pointer', padding: 4, display: 'flex', flexShrink: 0,
        }}
      >
        <X size={16} strokeWidth={2} />
      </button>
    </div>
  )
}
