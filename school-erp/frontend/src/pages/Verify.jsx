import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'

// Document type labels
const DOC_LABELS = {
  invoice: 'Fee Invoice',
  receipt: 'Payment Receipt',
  payslip: 'Payslip',
}

export default function Verify() {
  const { token } = useParams()
  const [state, setState] = useState('loading') // loading | verified | revoked | superseded | not_found | error
  const [data, setData] = useState(null)

  useEffect(() => {
    const isNativeApp = typeof window !== 'undefined' && !!window.Capacitor
    const apiBase = (isNativeApp && import.meta.env.VITE_API_URL) || '/api'
    const apiOrigin = apiBase.replace(/\/api\/?$/, '')
    fetch(`${apiOrigin}/api/public/verify/${token}`)
      .then(r => r.json())
      .then(json => {
        setState(json.status)
        setData(json)
      })
      .catch(() => setState('error'))
  }, [token])

  return (
    <div style={{
      minHeight: '100vh', display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center',
      background: '#F8FAFC', padding: '24px 16px',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    }}>
      {/* noindex meta tag for verification pages */}
      <meta name="robots" content="noindex" />

      <div style={{
        width: '100%', maxWidth: 480,
        background: '#FFFFFF', borderRadius: 12,
        boxShadow: '0 4px 24px rgba(0,0,0,0.08)',
        overflow: 'hidden',
      }}>
        {/* School brand strip */}
        <div style={{ height: 6, background: '#476CB2' }} />

        <div style={{ padding: '32px 28px 28px' }}>
          {state === 'loading' && <LoadingState />}
          {state === 'verified' && <VerifiedState data={data} />}
          {state === 'revoked' && <RevokedState data={data} />}
          {state === 'superseded' && <SupersededState data={data} />}
          {state === 'not_found' && <NotFoundState />}
          {state === 'error' && <ErrorState />}
        </div>
      </div>

      <p style={{ marginTop: 20, fontSize: 12, color: '#94A3B8', textAlign: 'center' }}>
        School document verification · Pebbles College International School
      </p>
    </div>
  )
}

function LoadingState() {
  return (
    <div style={{ textAlign: 'center', padding: '20px 0' }}>
      <Spinner />
      <p style={{ marginTop: 16, color: '#475569', fontSize: 15 }}>Verifying document…</p>
    </div>
  )
}

function VerifiedState({ data }) {
  const docLabel = DOC_LABELS[data.document_type] || data.document_type
  const issuedDate = data.issued_at
    ? new Date(data.issued_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })
    : '—'

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
        <CheckCircle color="#059669" size={40} />
        <div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: '#0F172A' }}>Document Verified</h1>
          <p style={{ margin: 0, fontSize: 13, color: '#059669', fontWeight: 600 }}>Authentic school-issued document</p>
        </div>
      </div>

      <div style={{ background: '#F0FDF4', border: '1px solid #86EFAC', borderRadius: 8, padding: '16px 18px', marginBottom: 20 }}>
        <Row label="Document Type" value={docLabel} />
        <Row label="Reference" value={data.document_number} bold />
        <Row label="Issued" value={issuedDate} />
        <Row label="Issued By" value={data.school_name} />
      </div>

      <p style={{ fontSize: 12, color: '#94A3B8', margin: 0, lineHeight: 1.5 }}>
        This QR code was embedded in an official document issued by {data.school_name}.
        The information above is as recorded at the time of issuance.
      </p>
    </div>
  )
}

function RevokedState({ data }) {
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
        <XCircle color="#DC2626" size={40} />
        <div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: '#0F172A' }}>Document Revoked</h1>
          <p style={{ margin: 0, fontSize: 13, color: '#DC2626', fontWeight: 600 }}>This document has been revoked</p>
        </div>
      </div>
      <p style={{ fontSize: 14, color: '#475569', lineHeight: 1.6 }}>
        This document was issued by <strong>{data?.school_name}</strong> but has since been revoked.
        Please contact the school directly to obtain a valid replacement.
      </p>
    </div>
  )
}

function SupersededState({ data }) {
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
        <AlertCircle color="#D97706" size={40} />
        <div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: '#0F172A' }}>Superseded Document</h1>
          <p style={{ margin: 0, fontSize: 13, color: '#D97706', fontWeight: 600 }}>A newer version exists</p>
        </div>
      </div>
      <p style={{ fontSize: 14, color: '#475569', lineHeight: 1.6 }}>
        This version of the document from <strong>{data?.school_name}</strong> has been superseded by a newer version.
        Please request the latest version from the school.
      </p>
    </div>
  )
}

function NotFoundState() {
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
        <AlertCircle color="#6B7280" size={40} />
        <div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: '#0F172A' }}>Document Not Found</h1>
          <p style={{ margin: 0, fontSize: 13, color: '#6B7280' }}>This QR code is not recognised</p>
        </div>
      </div>
      <p style={{ fontSize: 14, color: '#475569', lineHeight: 1.6 }}>
        This QR code does not match any document in our records. It may have been generated
        by a different system, or the link may be incomplete. Contact the school if you believe
        this is an error.
      </p>
    </div>
  )
}

function ErrorState() {
  return (
    <div style={{ textAlign: 'center', padding: '8px 0' }}>
      <AlertCircle color="#DC2626" size={40} style={{ margin: '0 auto 12px' }} />
      <h1 style={{ margin: '0 0 8px', fontSize: 18, fontWeight: 700, color: '#0F172A' }}>Verification Unavailable</h1>
      <p style={{ fontSize: 14, color: '#475569', lineHeight: 1.6 }}>
        We could not reach the verification service. Please check your connection and try again.
      </p>
    </div>
  )
}

// ── Inline micro-components ────────────────────────────────────────

function Row({ label, value, bold = false }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8, gap: 12 }}>
      <span style={{ fontSize: 12, color: '#6B7280', flexShrink: 0, paddingTop: 1 }}>{label}</span>
      <span style={{ fontSize: 13, color: '#0F172A', fontWeight: bold ? 700 : 500, textAlign: 'right' }}>{value}</span>
    </div>
  )
}

function Spinner() {
  return (
    <div style={{
      width: 40, height: 40, margin: '0 auto',
      border: '3px solid #E2E8F0', borderTopColor: '#476CB2',
      borderRadius: '50%', animation: 'spin 0.8s linear infinite',
    }}>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  )
}

function CheckCircle({ color, size }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="11" stroke={color} strokeWidth="2" fill={color + '18'} />
      <path d="M7 12.5l3.5 3.5 6.5-7" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function XCircle({ color, size }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="11" stroke={color} strokeWidth="2" fill={color + '18'} />
      <path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke={color} strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  )
}

function AlertCircle({ color, size, style: s }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={s}>
      <circle cx="12" cy="12" r="11" stroke={color} strokeWidth="2" fill={color + '18'} />
      <path d="M12 7v5.5" stroke={color} strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="12" cy="16.5" r="1" fill={color} />
    </svg>
  )
}
