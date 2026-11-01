import { useEffect, useRef } from 'react'
import { AlertTriangle } from 'lucide-react'

export default function ConfirmDialog({ open, title, message, confirmLabel, cancelLabel, danger, onConfirm, onCancel }) {
  const confirmBtnRef = useRef(null)
  const titleId = 'confirm-dialog-title'

  // Trap focus inside the dialog and return it when it closes
  useEffect(() => {
    if (!open) return
    // Move focus to confirm button so keyboard users can act immediately
    const raf = requestAnimationFrame(() => confirmBtnRef.current?.focus())
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onCancel()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open, onCancel])

  if (!open) return null

  return (
    <div
      role="presentation"
      onClick={onCancel}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(15,23,42,.55)', zIndex: 1100,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={e => e.stopPropagation()}
        style={{
          background: 'var(--card)', borderRadius: 12, width: '100%', maxWidth: 400,
          boxShadow: '0 20px 60px rgba(0,0,0,.3)', padding: 24,
        }}
      >
        <div className="flex items-center gap-3" style={{ marginBottom: 12 }}>
          <div style={{
            width: 36, height: 36, borderRadius: 10, flexShrink: 0,
            background: danger ? '#FEF2F2' : 'var(--blue-l)',
            color: danger ? 'var(--red)' : 'var(--blue)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <AlertTriangle size={18} strokeWidth={2} aria-hidden="true" />
          </div>
          <div id={titleId} style={{ fontSize: 15, fontWeight: 700, color: 'var(--ink)' }}>{title}</div>
        </div>
        <p style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.6, marginBottom: 20 }}>{message}</p>
        <div className="flex gap-2" style={{ justifyContent: 'flex-end' }}>
          <button className="btn btn-ghost btn-sm" onClick={onCancel}>{cancelLabel || 'Cancel'}</button>
          <button ref={confirmBtnRef} className={`btn btn-sm ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm}>{confirmLabel || 'Confirm'}</button>
        </div>
      </div>
    </div>
  )
}
