import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'

const SCHOOL = 'Pebbles College International School'

const BLUE  = '#3D55A2'
const NAVY  = '#192C46'
const INK   = '#0F172A'
const BODY  = '#374151'
const MUTED = '#6B7280'
const BDR   = '#E5E7EB'
const BG    = '#F9FAFB'

const DOC_LABELS = {
  invoice:   'Fee Invoice',
  receipt:   'Payment Receipt',
  payslip:   'Payslip',
  statement: 'Fee Statement',
  student_statement: 'Student Fee Statement',
  family_statement:  'Family Account Statement',
}

/* ── Responsive row styles injected once ─────────────────────────── */
const STYLES = `
  .vfy-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 0;
    border-bottom: 1px solid ${BDR};
  }
  .vfy-row:last-child { border-bottom: none; }
  .vfy-label {
    font-size: 12px;
    color: ${MUTED};
    flex-shrink: 0;
    padding-top: 1px;
    min-width: 90px;
  }
  .vfy-value {
    font-size: 13px;
    color: ${INK};
    font-weight: 500;
    text-align: right;
    word-break: break-word;
  }
  .vfy-value.bold { font-weight: 700; letter-spacing: .01em; }
  .vfy-note {
    font-size: 12px;
    color: ${MUTED};
    line-height: 1.6;
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid ${BDR};
  }
  .vfy-zra {
    font-size: 11px;
    color: ${MUTED};
    margin-top: 8px;
    line-height: 1.5;
  }
  .vfy-retry {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-top: 14px;
    padding: 8px 18px;
    border-radius: 6px;
    font-size: 13px;
    font-weight: 600;
    color: #fff;
    background: ${BLUE};
    border: none;
    cursor: pointer;
  }
  .vfy-retry:hover { opacity: .88; }
  @media (max-width: 400px) {
    .vfy-row {
      flex-direction: column;
      gap: 2px;
    }
    .vfy-value { text-align: left; }
    .vfy-label { min-width: unset; }
  }
`

export default function Verify() {
  const { token } = useParams()
  const [status, setStatus] = useState('loading')
  const [data, setData]     = useState(null)

  useEffect(() => {
    const isNativeApp = typeof window !== 'undefined' && !!window.Capacitor
    const apiBase   = (isNativeApp && import.meta.env.VITE_API_URL) || '/api'
    const apiOrigin = apiBase.replace(/\/api\/?$/, '')
    fetch(`${apiOrigin}/api/public/verify/${token}`)
      .then(r => r.json())
      .then(json => { setStatus(json.status); setData(json) })
      .catch(() => setStatus('error'))
  }, [token])

  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      background: BG,
      padding: '28px 16px',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    }}>
      <style>{STYLES}</style>

      {/* Card */}
      <div style={{
        width: '100%',
        maxWidth: 460,
        background: '#fff',
        borderRadius: 12,
        border: `1px solid ${BDR}`,
        boxShadow: '0 2px 12px rgba(0,0,0,0.07)',
        overflow: 'hidden',
      }}>
        {/* Blue top strip */}
        <div style={{ height: 5, background: BLUE }} />

        {/* Logo */}
        <div style={{ padding: '22px 28px 0', textAlign: 'center' }}>
          <img
            src="/logo.png"
            alt={SCHOOL}
            style={{ maxWidth: 160, height: 'auto', display: 'block', margin: '0 auto' }}
          />
        </div>

        {/* Content */}
        <div style={{ padding: '20px 28px 26px' }}>
          {status === 'loading'    && <LoadingState />}
          {status === 'verified'   && <VerifiedState data={data} />}
          {status === 'revoked'    && <RevokedState data={data} />}
          {status === 'superseded' && <SupersededState data={data} />}
          {status === 'not_found'  && <NotFoundState />}
          {status === 'error'      && <ErrorState />}
        </div>
      </div>

      {/* Footer */}
      <p style={{
        marginTop: 18,
        fontSize: 11,
        color: MUTED,
        textAlign: 'center',
        lineHeight: 1.6,
      }}>
        School document verification &middot; {SCHOOL}
      </p>
    </div>
  )
}

/* ── State components ─────────────────────────────────────────────── */

function LoadingState() {
  return (
    <div style={{ textAlign: 'center', padding: '16px 0 8px' }}>
      <Spinner />
      <p style={{ marginTop: 14, color: BODY, fontSize: 14 }}>Verifying document&hellip;</p>
    </div>
  )
}

function VerifiedState({ data }) {
  const docLabel  = DOC_LABELS[data.document_type] || data.document_type
  const issuedDate = data.issued_at
    ? new Date(data.issued_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })
    : '—'

  return (
    <div>
      {/* Status header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <CheckCircle color="#059669" size={38} />
        <div>
          <h1 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: INK, lineHeight: 1.2 }}>
            Document Verified
          </h1>
          <p style={{ margin: '3px 0 0', fontSize: 12, color: '#059669', fontWeight: 600 }}>
            Authentic school-issued document
          </p>
        </div>
      </div>

      {/* Detail rows */}
      <div style={{
        background: '#F0FDF4',
        border: '1px solid #BBF7D0',
        borderRadius: 8,
        padding: '2px 16px 4px',
      }}>
        <Row label="Document Type" value={docLabel} />
        <Row label="Reference"     value={data.document_number} bold />
        <Row label="Issued"        value={issuedDate} />
        <Row label="Issued By"     value={data.school_name || SCHOOL} />
      </div>

      <p className="vfy-note">
        This reference matches a document issued by {SCHOOL}. Compare the details above with your copy.
      </p>
      <p className="vfy-zra">
        School verification is separate from ZRA fiscal verification.
      </p>
    </div>
  )
}

function RevokedState({ data }) {
  return (
    <div>
      <StatusHeader icon={<XCircle color="#DC2626" size={38} />}
        title="Document Revoked"
        subtitle="This document is no longer valid"
        subtitleColor="#DC2626" />
      <p style={bodyStyle}>
        This document was issued by <strong>{data?.school_name || SCHOOL}</strong> but has since
        been revoked. Contact the school directly for a valid replacement.
      </p>
    </div>
  )
}

function SupersededState({ data }) {
  return (
    <div>
      <StatusHeader icon={<AlertCircle color="#D97706" size={38} />}
        title="Superseded Document"
        subtitle="A newer version of this document exists"
        subtitleColor="#D97706" />
      <p style={bodyStyle}>
        This version from <strong>{data?.school_name || SCHOOL}</strong> has been replaced by a
        newer issue. Please request the latest copy from the school.
      </p>
    </div>
  )
}

function NotFoundState() {
  return (
    <div>
      <StatusHeader icon={<AlertCircle color={MUTED} size={38} />}
        title="Document Not Found"
        subtitle="This reference is not recognised"
        subtitleColor={MUTED} />
      <p style={bodyStyle}>
        This QR code does not match any document in our records. It may have been generated
        by a different system or the link may be incomplete. Contact the school if you believe
        this is an error.
      </p>
    </div>
  )
}

function ErrorState() {
  return (
    <div style={{ textAlign: 'center', paddingTop: 8 }}>
      <AlertCircle color="#DC2626" size={38} style={{ margin: '0 auto 12px' }} />
      <h1 style={{ margin: '0 0 8px', fontSize: 17, fontWeight: 700, color: INK }}>
        Verification Unavailable
      </h1>
      <p style={{ ...bodyStyle, textAlign: 'center' }}>
        We could not reach the verification service. Check your connection and try again.
      </p>
      <button className="vfy-retry" onClick={() => window.location.reload()}>
        <RetryIcon /> Retry
      </button>
    </div>
  )
}

/* ── Shared helpers ───────────────────────────────────────────────── */

const bodyStyle = { fontSize: 13, color: BODY, lineHeight: 1.65, marginTop: 14 }

function StatusHeader({ icon, title, subtitle, subtitleColor }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 6 }}>
      {icon}
      <div>
        <h1 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: INK, lineHeight: 1.2 }}>
          {title}
        </h1>
        <p style={{ margin: '3px 0 0', fontSize: 12, color: subtitleColor, fontWeight: 600 }}>
          {subtitle}
        </p>
      </div>
    </div>
  )
}

function Row({ label, value, bold = false }) {
  return (
    <div className="vfy-row">
      <span className="vfy-label">{label}</span>
      <span className={bold ? 'vfy-value bold' : 'vfy-value'}>{value}</span>
    </div>
  )
}

/* ── Icons ────────────────────────────────────────────────────────── */

function Spinner() {
  return (
    <div style={{
      width: 36, height: 36, margin: '0 auto',
      border: `3px solid ${BDR}`, borderTopColor: BLUE,
      borderRadius: '50%', animation: 'spin 0.8s linear infinite',
    }} />
  )
}

function CheckCircle({ color, size }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={{ flexShrink: 0 }}>
      <circle cx="12" cy="12" r="11" stroke={color} strokeWidth="1.8" fill={color + '1A'} />
      <path d="M7 12.5l3.5 3.5 6.5-7" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function XCircle({ color, size }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={{ flexShrink: 0 }}>
      <circle cx="12" cy="12" r="11" stroke={color} strokeWidth="1.8" fill={color + '1A'} />
      <path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke={color} strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

function AlertCircle({ color, size, style: s }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={{ flexShrink: 0, ...s }}>
      <circle cx="12" cy="12" r="11" stroke={color} strokeWidth="1.8" fill={color + '1A'} />
      <path d="M12 7v5.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
      <circle cx="12" cy="16.5" r="1.1" fill={color} />
    </svg>
  )
}

function RetryIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
      <path d="M3 12a9 9 0 1 1 2.3 6.1M3 12V6m0 6H9" stroke="#fff" strokeWidth="2.2"
        strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
