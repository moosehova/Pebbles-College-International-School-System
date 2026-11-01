import { useState, useEffect, useCallback } from 'react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { CreditCard, Download, Loader, AlertCircle } from 'lucide-react'

function SectionError({ message, onRetry }) {
  return (
    <div role="alert" style={{
      display: 'flex', alignItems: 'center', gap: 8,
      padding: '10px 14px', borderRadius: 8,
      background: '#FFFBEB', borderLeft: '3px solid #D97706',
      fontSize: 13, color: '#92400e', marginBottom: 12,
    }}>
      <AlertCircle size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
      <span style={{ flex: 1 }}>{message}</span>
      {onRetry && (
        <button onClick={onRetry} style={{
          background: 'transparent', border: '1px solid #D97706', borderRadius: 6,
          padding: '3px 10px', fontSize: 12, color: '#92400e', cursor: 'pointer',
        }}>
          Try again
        </button>
      )}
    </div>
  )
}

export default function ParentFees() {
  const [family, setFamily]           = useState(null)
  const [familyStatus, setFamilyStatus] = useState('loading') // 'loading' | 'loaded' | 'error'
  const [selected, setSelected]       = useState(null)
  const [detail, setDetail]           = useState(null)
  const [detailStatus, setDetailStatus] = useState('idle') // 'idle' | 'loading' | 'loaded' | 'error'
  const [downloading, setDownloading] = useState(null) // paymentId being downloaded

  const loadFamily = useCallback(async () => {
    setFamilyStatus('loading')
    try {
      const r = await api.get('/fees/family')
      setFamily(r.data)
      setFamilyStatus('loaded')
      // Auto-select the only child
      if (r.data.children?.length === 1) fetchDetail(r.data.children[0].student_id)
    } catch {
      setFamilyStatus('error')
    }
  }, [])

  useEffect(() => { loadFamily() }, [loadFamily])

  const fetchDetail = useCallback(async (studentId) => {
    setSelected(studentId)
    setDetailStatus('loading')
    try {
      const r = await api.get(`/fees/student/${studentId}`)
      setDetail(r.data)
      setDetailStatus('loaded')
    } catch {
      setDetailStatus('error')
    }
  }, [])

  // Download a receipt via the API with the Authorization header attached.
  // The receipt endpoint at /fees/payments/:id/receipt.pdf requires auth —
  // a plain <a href> anchor cannot send the Bearer token, so we fetch as blob.
  const downloadReceipt = async (paymentId) => {
    setDownloading(paymentId)
    try {
      const res = await api.get(`/fees/payments/${paymentId}/receipt.pdf`, {
        responseType: 'blob',
      })
      const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }))
      const a = document.createElement('a')
      a.href = url
      a.download = `receipt-${paymentId}.pdf`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(url), 60000)
    } catch {
      toast.error('Could not download receipt. Please try again.')
    } finally {
      setDownloading(null)
    }
  }

  const children = family?.children ?? []
  const currentChild = children.find(c => c.student_id === selected)

  if (familyStatus === 'loading') return <div className="loading">Loading…</div>

  // If the family fetch failed, we must NOT show "No children linked" or K 0.
  // Show a proper error instead.
  if (familyStatus === 'error') {
    return (
      <div className="fade-up">
        <div className="page-header">
          <h1 className="page-title">Fees</h1>
        </div>
        <SectionError
          message="We couldn't load your fee information. Please check your connection and try again."
          onRetry={loadFamily}
        />
      </div>
    )
  }

  return (
    <div className="fade-up">
      <div className="page-header">
        <h1 className="page-title">Fees</h1>
        <p className="page-subtitle">
          {/* Only show balance when we actually have data — never show K 0 on error */}
          {familyStatus === 'loaded' && `K ${parseFloat(family?.family_balance || 0).toLocaleString()} total balance due`}
        </p>
      </div>

      {/* Per-child summary cards */}
      {children.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, marginBottom: 16 }}>
          {children.map(c => (
            <div
              key={c.student_id}
              className="card"
              style={{
                padding: 14, cursor: 'pointer',
                border: selected === c.student_id ? '2px solid var(--teal)' : undefined,
              }}
              onClick={() => fetchDetail(c.student_id)}
              role="button"
              tabIndex={0}
              aria-label={`View ${c.first_name}'s invoices`}
              onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && fetchDetail(c.student_id)}
            >
              <div style={{ fontWeight: 600, fontSize: 13 }}>{c.first_name} {c.last_name}</div>
              <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 8 }}>{c.grade}</div>
              <div style={{ fontWeight: 700, fontSize: 18, color: parseFloat(c.balance) > 0 ? 'var(--red)' : 'var(--teal)' }}>
                K {parseFloat(c.balance || 0).toLocaleString()}
              </div>
              <div style={{ fontSize: 11, color: 'var(--muted)' }}>balance due</div>
            </div>
          ))}
        </div>
      )}

      {/* Invoice detail for selected child */}
      {selected && (
        <div className="card">
          <div className="card-header">
            <span className="card-title">
              {currentChild ? `${currentChild.first_name}'s Invoices` : 'Invoices'}
            </span>
          </div>

          {detailStatus === 'loading' ? (
            <div className="card-body"><p className="text-muted text-sm">Loading…</p></div>
          ) : detailStatus === 'error' ? (
            <div className="card-body">
              <SectionError
                message="Couldn't load invoice details."
                onRetry={() => fetchDetail(selected)}
              />
            </div>
          ) : !detail ? (
            <div className="card-body"><p className="text-muted text-sm">No invoice data available.</p></div>
          ) : (
            <div>
              {(!detail.invoices || detail.invoices.length === 0) ? (
                <div className="card-body"><p className="text-muted text-sm">No invoices yet.</p></div>
              ) : detail.invoices.map(inv => (
                <div key={inv.id} style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{inv.fee_type || 'School Fees'}</div>
                      <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
                        Due: {inv.due_date ? new Date(inv.due_date).toLocaleDateString() : '—'}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontWeight: 700 }}>K {parseFloat(inv.amount_due).toLocaleString()}</div>
                      <span
                        className={`badge ${inv.status === 'paid' ? 'badge-green' : inv.status === 'partial' ? 'badge-amber' : 'badge-red'}`}
                        style={{ textTransform: 'capitalize' }}
                      >
                        {inv.status}
                      </span>
                    </div>
                  </div>
                  {parseFloat(inv.amount_paid || 0) > 0 && (
                    <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>
                      Paid: K {parseFloat(inv.amount_paid).toLocaleString()} · Outstanding: K {parseFloat(inv.amount_due - inv.amount_paid).toLocaleString()}
                    </div>
                  )}
                </div>
              ))}

              {/* Payment history */}
              {detail.payments?.length > 0 && (
                <>
                  <div style={{ padding: '10px 16px 6px', borderTop: '1px solid var(--border)' }}>
                    <div className="card-title">Payment History</div>
                  </div>
                  {detail.payments.map(p => (
                    <div key={p.id} style={{
                      padding: '10px 16px', borderBottom: '1px solid var(--border)',
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    }}>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 500 }}>{p.payment_method || 'Payment'}</div>
                        <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                          {new Date(p.payment_date).toLocaleDateString()}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontWeight: 700, color: 'var(--teal)' }}>
                          K {parseFloat(p.amount).toLocaleString()}
                        </span>
                        {p.receipt_number && (
                          // Use an authenticated fetch instead of a plain anchor — the
                          // receipt endpoint requires the Authorization Bearer header.
                          <button
                            onClick={() => downloadReceipt(p.id)}
                            disabled={downloading === p.id}
                            aria-label={`Download receipt for payment on ${new Date(p.payment_date).toLocaleDateString()}`}
                            title="Download receipt"
                            style={{
                              background: 'none', border: 'none', cursor: downloading === p.id ? 'wait' : 'pointer',
                              color: 'var(--muted)', display: 'flex', alignItems: 'center', padding: 4,
                              opacity: downloading === p.id ? 0.6 : 1,
                            }}
                          >
                            {downloading === p.id
                              ? <Loader size={14} strokeWidth={2} style={{ animation: 'spin 1s linear infinite' }} aria-hidden="true" />
                              : <Download size={14} strokeWidth={2} aria-hidden="true" />
                            }
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Empty state — only when data loaded and genuinely no children */}
      {familyStatus === 'loaded' && children.length === 0 && (
        <div className="empty">
          <CreditCard size={32} strokeWidth={1.5} style={{ marginBottom: 10 }} aria-hidden="true" />
          <div className="empty-title">No children linked</div>
          <p>Contact the school office to link your children to your account.</p>
        </div>
      )}
    </div>
  )
}
