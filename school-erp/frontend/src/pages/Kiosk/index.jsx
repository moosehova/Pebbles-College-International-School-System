import { useState, useEffect, useRef } from 'react'
import { CheckCircle2, XCircle, Loader2, RefreshCw } from 'lucide-react'
import api, { resolveMediaUrl } from '../../utils/api'

// Reads ?school=UUID from the URL so admin can bookmark a school-specific link
function getSchoolParam() {
  return new URLSearchParams(window.location.search).get('school') || ''
}

const RESET_DELAY = 5 // seconds

export default function Kiosk() {
  const [phase, setPhase] = useState('pin')  // 'pin' | 'lookup' | 'confirm' | 'success' | 'error'
  const [schoolId, setSchoolId] = useState(getSchoolParam)
  const [pinInput, setPinInput] = useState('')
  const [schoolName, setSchoolName] = useState('')
  const [studentNumber, setStudentNumber] = useState('')
  const [student, setStudent] = useState(null)
  const [message, setMessage] = useState('')
  const [checkinTime, setCheckinTime] = useState('')
  const [busy, setBusy] = useState(false)
  const [countdown, setCountdown] = useState(null)
  const kioskPin = useRef('')
  const countdownRef = useRef(null)

  // After success/error, count down then reset to lookup screen
  useEffect(() => {
    if (countdown === null) return
    if (countdown === 0) {
      reset()
      return
    }
    countdownRef.current = setTimeout(() => setCountdown(c => c - 1), 1000)
    return () => clearTimeout(countdownRef.current)
  }, [countdown])

  const reset = () => {
    setPhase('lookup')
    setStudentNumber('')
    setStudent(null)
    setMessage('')
    setCountdown(null)
  }

  const handlePinSubmit = async (e) => {
    e.preventDefault()
    if (!schoolId.trim() || !pinInput.trim()) return
    setBusy(true)
    try {
      const res = await api.post('/kiosk/verify', { school_id: schoolId.trim(), pin: pinInput.trim() })
      kioskPin.current = pinInput.trim()
      setSchoolName(res.data.school_name)
      setPinInput('')
      setPhase('lookup')
    } catch {
      setMessage('Invalid PIN. Check with your administrator.')
    } finally {
      setBusy(false)
    }
  }

  const handleLookup = async (e) => {
    e.preventDefault()
    if (!studentNumber.trim()) return
    setBusy(true)
    try {
      const res = await api.post('/kiosk/lookup', { student_number: studentNumber.trim() }, {
        headers: { 'x-kiosk-school': schoolId, 'x-kiosk-pin': kioskPin.current }
      })
      setStudent(res.data)
      setMessage('')
      setPhase('confirm')
    } catch (err) {
      const msg = err.response?.data?.error || 'Student not found'
      setMessage(msg)
      setStudentNumber('')
    } finally {
      setBusy(false)
    }
  }

  const handleCheckin = async () => {
    setBusy(true)
    try {
      const res = await api.post('/kiosk/checkin', { student_id: student.id }, {
        headers: { 'x-kiosk-school': schoolId, 'x-kiosk-pin': kioskPin.current }
      })
      setCheckinTime(res.data.time)
      setPhase('success')
      setCountdown(RESET_DELAY)
    } catch {
      setPhase('error')
      setCountdown(RESET_DELAY)
    } finally {
      setBusy(false)
    }
  }

  // Numpad key handler for both PIN and student number
  const appendDigit = (d) => {
    if (phase === 'pin') setPinInput(p => (p + d).slice(0, 6))
    else if (phase === 'lookup') setStudentNumber(p => p + d)
  }
  const deleteLast = () => {
    if (phase === 'pin') setPinInput(p => p.slice(0, -1))
    else if (phase === 'lookup') setStudentNumber(p => p.slice(0, -1))
  }

  return (
    <div style={{
      minHeight: '100vh', background: '#0F172A', display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center', fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
      color: '#fff', padding: 24, userSelect: 'none',
    }}>

      {/* School name header */}
      {schoolName && (
        <div style={{ position: 'absolute', top: 24, left: 0, right: 0, textAlign: 'center' }}>
          <div style={{ fontSize: 13, letterSpacing: '.1em', textTransform: 'uppercase', color: '#64748B' }}>{schoolName}</div>
          <div style={{ fontSize: 11, color: '#334155', marginTop: 2 }}>Student Check-in Kiosk</div>
        </div>
      )}

      {/* ── PIN phase ── */}
      {phase === 'pin' && (
        <div style={{ width: '100%', maxWidth: 360, textAlign: 'center' }}>
          <div style={{ fontSize: 32, fontWeight: 800, marginBottom: 8 }}>Kiosk Setup</div>
          <div style={{ color: '#64748B', fontSize: 14, marginBottom: 32 }}>Enter the school kiosk PIN to activate this device</div>
          {message && <div style={{ background: '#7f1d1d', color: '#fca5a5', padding: '10px 16px', borderRadius: 10, fontSize: 13, marginBottom: 16 }}>{message}</div>}
          <form onSubmit={handlePinSubmit}>
            {!getSchoolParam() && (
              <input
                style={inputStyle}
                placeholder="School ID (from admin panel)"
                value={schoolId}
                onChange={e => setSchoolId(e.target.value)}
              />
            )}
            <div style={{ fontSize: 36, letterSpacing: 12, fontWeight: 700, marginBottom: 24, minHeight: 52, color: pinInput ? '#fff' : '#334155' }}>
              {pinInput ? '●'.repeat(pinInput.length) : '• • • • • •'}
            </div>
            <Numpad onDigit={appendDigit} onDelete={deleteLast} onSubmit={() => handlePinSubmit({ preventDefault: () => {} })} />
            <button type="submit" disabled={busy || pinInput.length < 4} style={bigBtnStyle}>
              {busy ? <Loader2 size={20} style={{ animation: 'spin 1s linear infinite' }} /> : 'Activate Kiosk'}
            </button>
          </form>
        </div>
      )}

      {/* ── Lookup phase ── */}
      {phase === 'lookup' && (
        <div style={{ width: '100%', maxWidth: 400, textAlign: 'center' }}>
          <div style={{ fontSize: 40, fontWeight: 800, marginBottom: 8 }}>Good morning!</div>
          <div style={{ color: '#64748B', fontSize: 16, marginBottom: 32 }}>Enter your student number to check in</div>
          {message && <div style={{ background: '#7f1d1d', color: '#fca5a5', padding: '10px 16px', borderRadius: 10, fontSize: 13, marginBottom: 16 }}>{message}</div>}
          <form onSubmit={handleLookup}>
            <div style={{ fontSize: 28, letterSpacing: 6, fontWeight: 700, marginBottom: 24, minHeight: 42, color: studentNumber ? '#fff' : '#334155' }}>
              {studentNumber || 'STD-_ _ _'}
            </div>
            <Numpad onDigit={appendDigit} onDelete={deleteLast} onSubmit={handleLookup} />
            <button type="submit" disabled={busy || !studentNumber} style={bigBtnStyle}>
              {busy ? <Loader2 size={20} style={{ animation: 'spin 1s linear infinite' }} /> : 'Find me →'}
            </button>
          </form>
          <button onClick={() => { setPhase('pin'); setSchoolName(''); kioskPin.current = '' }}
            style={{ marginTop: 24, background: 'none', border: 'none', color: '#334155', cursor: 'pointer', fontSize: 12 }}>
            Change PIN
          </button>
        </div>
      )}

      {/* ── Confirm phase ── */}
      {phase === 'confirm' && student && (
        <div style={{ width: '100%', maxWidth: 380, textAlign: 'center' }}>
          <div style={{ width: 100, height: 100, borderRadius: '50%', overflow: 'hidden', background: '#1E293B', margin: '0 auto 20px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 40 }}>
            {student.photo_url
              ? <img src={resolveMediaUrl(student.photo_url)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              : '👤'}
          </div>
          <div style={{ fontSize: 30, fontWeight: 800 }}>{student.first_name} {student.last_name}</div>
          <div style={{ color: '#64748B', fontSize: 15, marginTop: 6, marginBottom: 6 }}>{student.class_name || student.grade_name || ''}</div>
          <div style={{ fontFamily: 'monospace', color: '#1C4ED8', fontSize: 14, marginBottom: 32 }}>{student.student_number}</div>
          {student.today_status === 'present' && (
            <div style={{ background: '#14532d', color: '#86efac', padding: '8px 16px', borderRadius: 8, fontSize: 13, marginBottom: 16 }}>
              Already checked in today
            </div>
          )}
          <div style={{ display: 'flex', gap: 12 }}>
            <button onClick={reset} style={{ ...bigBtnStyle, background: '#1E293B', flex: 1 }}>Not me</button>
            <button onClick={handleCheckin} disabled={busy} style={{ ...bigBtnStyle, background: '#059669', flex: 2 }}>
              {busy ? <Loader2 size={20} style={{ animation: 'spin 1s linear infinite' }} /> : '✓ CHECK IN'}
            </button>
          </div>
        </div>
      )}

      {/* ── Success phase ── */}
      {phase === 'success' && (
        <div style={{ textAlign: 'center' }}>
          <CheckCircle2 size={80} color="#059669" style={{ margin: '0 auto 20px' }} />
          <div style={{ fontSize: 36, fontWeight: 800, color: '#86efac' }}>Checked In!</div>
          <div style={{ color: '#64748B', fontSize: 18, marginTop: 8 }}>{student?.first_name} — {checkinTime}</div>
          <div style={{ marginTop: 32, color: '#334155', fontSize: 14 }}>Next student in {countdown}s…</div>
          <button onClick={reset} style={{ ...bigBtnStyle, marginTop: 16, background: '#1E293B' }}>
            <RefreshCw size={16} /> Check in now
          </button>
        </div>
      )}

      {/* ── Error phase ── */}
      {phase === 'error' && (
        <div style={{ textAlign: 'center' }}>
          <XCircle size={80} color="#DC2626" style={{ margin: '0 auto 20px' }} />
          <div style={{ fontSize: 28, fontWeight: 800, color: '#fca5a5' }}>Something went wrong</div>
          <div style={{ color: '#64748B', marginTop: 8 }}>Please try again or see a staff member</div>
          <div style={{ marginTop: 32, color: '#334155', fontSize: 14 }}>Resetting in {countdown}s…</div>
        </div>
      )}

      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  )
}

function Numpad({ onDigit, onDelete, onSubmit }) {
  const keys = ['1','2','3','4','5','6','7','8','9','⌫','0','↵']
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginBottom: 20, maxWidth: 280, margin: '0 auto 20px' }}>
      {keys.map(k => (
        <button key={k} type="button"
          onClick={() => k === '⌫' ? onDelete() : k === '↵' ? onSubmit({ preventDefault: () => {} }) : onDigit(k)}
          style={{
            padding: '18px 0', fontSize: k === '⌫' || k === '↵' ? 20 : 22, fontWeight: 700,
            background: k === '↵' ? '#1C4ED8' : '#1E293B', color: '#fff',
            border: 'none', borderRadius: 12, cursor: 'pointer', transition: 'opacity .15s',
          }}
          onMouseDown={e => e.currentTarget.style.opacity = '0.7'}
          onMouseUp={e => e.currentTarget.style.opacity = '1'}
        >{k}</button>
      ))}
    </div>
  )
}

const inputStyle = {
  width: '100%', padding: '12px 16px', borderRadius: 10, border: '1px solid #1E293B',
  background: '#1E293B', color: '#fff', fontSize: 14, marginBottom: 16, boxSizing: 'border-box',
}

const bigBtnStyle = {
  width: '100%', padding: '16px 0', borderRadius: 12, border: 'none', background: '#1C4ED8',
  color: '#fff', fontSize: 17, fontWeight: 700, cursor: 'pointer', display: 'flex',
  alignItems: 'center', justifyContent: 'center', gap: 8,
}
