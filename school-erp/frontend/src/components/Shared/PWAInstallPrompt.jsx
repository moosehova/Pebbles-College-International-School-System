import { useState, useEffect } from 'react'
import { X, Share, Plus, Download } from 'lucide-react'

// Capture the browser's install event as early as possible (module scope runs
// when this file is first imported, before any component mounts).
let _deferredPrompt = null
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  _deferredPrompt = e
  // Notify any mounted component waiting for this event
  window.dispatchEvent(new Event('pwa-prompt-ready'))
})

const DISMISS_KEY = 'pwa_install_dismissed_at'
const DISMISS_DAYS = 30
const SHOW_DELAY_MS = 3500

function isAlreadyInstalled() {
  return (
    window.navigator.standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches
  )
}

function wasDismissedRecently() {
  const ts = localStorage.getItem(DISMISS_KEY)
  if (!ts) return false
  return (Date.now() - parseInt(ts, 10)) < DISMISS_DAYS * 86400000
}

function getDeviceType() {
  const ua = navigator.userAgent
  if (/iphone|ipad|ipod/i.test(ua)) return 'ios'
  if (/android/i.test(ua)) return 'android'
  return null
}

// Only render on mobile
function isMobileDevice() {
  return /iphone|ipad|ipod|android/i.test(navigator.userAgent)
}

export default function PWAInstallPrompt() {
  const [visible, setVisible] = useState(false)
  const [animateIn, setAnimateIn] = useState(false)
  const [deviceType, setDeviceType] = useState(null)
  const [promptReady, setPromptReady] = useState(!!_deferredPrompt)

  useEffect(() => {
    // Never show if already installed or recently dismissed or not mobile
    if (isAlreadyInstalled() || wasDismissedRecently() || !isMobileDevice()) return

    const type = getDeviceType()
    if (!type) return
    setDeviceType(type)

    // For Android: show when the deferred prompt is available
    // For iOS: show after a delay (no browser event)
    if (type === 'android') {
      const onReady = () => { setPromptReady(true) }
      window.addEventListener('pwa-prompt-ready', onReady)

      // If already captured before this component mounted
      if (_deferredPrompt) setPromptReady(true)

      return () => window.removeEventListener('pwa-prompt-ready', onReady)
    }

    if (type === 'ios') {
      // Show after delay on iOS (no event available)
      const timer = setTimeout(() => {
        setVisible(true)
        setTimeout(() => setAnimateIn(true), 30)
      }, SHOW_DELAY_MS)
      return () => clearTimeout(timer)
    }
  }, [])

  // For Android: show once prompt is available
  useEffect(() => {
    if (deviceType !== 'android' || !promptReady) return
    const timer = setTimeout(() => {
      setVisible(true)
      setTimeout(() => setAnimateIn(true), 30)
    }, SHOW_DELAY_MS)
    return () => clearTimeout(timer)
  }, [promptReady, deviceType])

  const dismiss = () => {
    setAnimateIn(false)
    setTimeout(() => setVisible(false), 300)
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())) } catch {}
  }

  const handleInstall = async () => {
    if (!_deferredPrompt) return
    _deferredPrompt.prompt()
    const { outcome } = await _deferredPrompt.userChoice
    _deferredPrompt = null
    if (outcome === 'accepted') {
      try { localStorage.setItem(DISMISS_KEY, String(Date.now())) } catch {}
    }
    dismiss()
  }

  if (!visible || !deviceType) return null

  return (
    <>
      {/* Backdrop */}
      <div
        className="pwa-install-overlay"
        onClick={dismiss}
        style={{
          position: 'fixed', inset: 0, background: 'rgba(15,23,42,.45)',
          zIndex: 9000, backdropFilter: 'blur(2px)',
          opacity: animateIn ? 1 : 0,
          transition: 'opacity .3s ease',
        }}
      />

      {/* Bottom sheet */}
      <div className="pwa-install-sheet" style={{
        position: 'fixed', left: 0, right: 0,
        bottom: animateIn ? 0 : '-100%',
        transition: 'bottom .35s cubic-bezier(.34,1.1,.64,1)',
        zIndex: 9001,
        background: '#0F172A',
        borderRadius: '20px 20px 0 0',
        padding: '0 0 calc(20px + env(safe-area-inset-bottom))',
        boxShadow: '0 -8px 40px rgba(0,0,0,.5)',
      }}>
        {/* Handle */}
        <div style={{ display: 'flex', justifyContent: 'center', padding: '12px 0 4px' }}>
          <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,.2)' }} />
        </div>

        {/* Close button */}
        <button
          onClick={dismiss}
          style={{
            position: 'absolute', top: 16, right: 16,
            background: 'rgba(255,255,255,.08)', border: 'none', cursor: 'pointer',
            width: 30, height: 30, borderRadius: '50%',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <X size={15} strokeWidth={2} color="rgba(255,255,255,.6)" />
        </button>

        {/* App identity row */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '10px 24px 18px' }}>
          <div style={{
            width: 56, height: 56, borderRadius: 14, flexShrink: 0,
            background: '#fff', padding: 8,
            boxShadow: '0 4px 16px rgba(0,0,0,.4)',
          }}>
            <img src="/icon-192.png" alt="Pebbles College" style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
          </div>
          <div>
            <div style={{ fontWeight: 800, fontSize: 16, color: '#fff', letterSpacing: '-.01em', lineHeight: 1.2 }}>
              Pebbles College
            </div>
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,.45)', marginTop: 3 }}>
              School Management System
            </div>
          </div>
        </div>

        {deviceType === 'android' ? (
          /* ── Android: one-tap install ── */
          <div style={{ padding: '0 24px 8px' }}>
            <div style={{
              background: 'rgba(255,255,255,.05)', border: '1px solid rgba(255,255,255,.08)',
              borderRadius: 14, padding: '14px 16px', marginBottom: 16,
            }}>
              <div style={{ fontSize: 13, color: 'rgba(255,255,255,.7)', lineHeight: 1.55 }}>
                Install the app for a faster, offline-capable experience — no App Store required.
                Works just like a native app on your home screen.
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10 }}>
              <button
                onClick={handleInstall}
                style={{
                  flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                  background: '#1C4ED8', color: '#fff',
                  border: 'none', borderRadius: 12, cursor: 'pointer',
                  padding: '14px 20px', fontSize: 15, fontWeight: 700,
                  boxShadow: '0 4px 14px rgba(28,78,216,.5)',
                }}
              >
                <Download size={18} strokeWidth={2.5} /> Install App
              </button>
              <button
                onClick={dismiss}
                style={{
                  padding: '14px 18px', borderRadius: 12,
                  background: 'rgba(255,255,255,.06)', color: 'rgba(255,255,255,.5)',
                  border: '1px solid rgba(255,255,255,.08)', cursor: 'pointer',
                  fontSize: 13, fontWeight: 600,
                }}
              >
                Not now
              </button>
            </div>
          </div>
        ) : (
          /* ── iOS: manual steps ── */
          <div style={{ padding: '0 24px 8px' }}>
            <div style={{ fontSize: 13, color: 'rgba(255,255,255,.5)', marginBottom: 16, lineHeight: 1.5 }}>
              Add to your Home Screen for a full-screen app experience:
            </div>

            {[
              {
                num: '1',
                icon: <ShareIcon />,
                text: <>Tap the <strong style={{ color: '#fff' }}>Share</strong> button at the bottom of your browser</>,
              },
              {
                num: '2',
                icon: <PlusSquareIcon />,
                text: <>Scroll down and tap <strong style={{ color: '#fff' }}>"Add to Home Screen"</strong></>,
              },
              {
                num: '3',
                icon: <CheckCircleIcon />,
                text: <>Tap <strong style={{ color: '#fff' }}>"Add"</strong> in the top-right corner</>,
              },
            ].map(step => (
              <div key={step.num} style={{
                display: 'flex', alignItems: 'flex-start', gap: 14, marginBottom: 14,
              }}>
                <div style={{
                  width: 32, height: 32, borderRadius: '50%', flexShrink: 0,
                  background: '#1C4ED8',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  {step.icon}
                </div>
                <div style={{ fontSize: 13, color: 'rgba(255,255,255,.65)', paddingTop: 6, lineHeight: 1.5 }}>
                  {step.text}
                </div>
              </div>
            ))}

            {/* Arrow pointing to share button */}
            <div style={{
              marginTop: 4,
              background: 'rgba(255,255,255,.05)', border: '1px solid rgba(255,255,255,.08)',
              borderRadius: 12, padding: '10px 14px',
              display: 'flex', alignItems: 'center', gap: 8,
              fontSize: 12, color: 'rgba(255,255,255,.4)',
            }}>
              <ShareIcon size={14} />
              <span>Look for the share icon <strong style={{ color: 'rgba(255,255,255,.6)' }}>↑</strong> at the bottom of Safari</span>
            </div>

            <button
              onClick={dismiss}
              style={{
                width: '100%', marginTop: 16, padding: '13px',
                borderRadius: 12, border: '1px solid rgba(255,255,255,.08)',
                background: 'rgba(255,255,255,.05)', color: 'rgba(255,255,255,.4)',
                fontSize: 14, fontWeight: 600, cursor: 'pointer',
              }}
            >
              Maybe later
            </button>
          </div>
        )}
      </div>
    </>
  )
}

// Inline icon components so no extra dependency needed

function ShareIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,.9)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
      <polyline points="16 6 12 2 8 6" />
      <line x1="12" y1="2" x2="12" y2="15" />
    </svg>
  )
}

function PlusSquareIcon() {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,.9)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <line x1="12" y1="8" x2="12" y2="16" />
      <line x1="8" y1="12" x2="16" y2="12" />
    </svg>
  )
}

function CheckCircleIcon() {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,.9)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  )
}
