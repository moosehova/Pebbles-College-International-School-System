import { useState, useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { X, Smartphone, CreditCard, CheckCircle2, AlertTriangle, Eye, Loader2, Users } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import useChildren from '../../hooks/useChildren'
import ChildPicker from '../../components/Shared/ChildPicker'
import { usePdfPreview } from '../../context/PdfPreviewContext'

function FamilySummary({ children: kids, onSelect }) {
  const [family, setFamily] = useState(null)

  useEffect(() => {
    if (kids.length < 2) return
    api.get('/fees/family').then(r => setFamily(r.data)).catch(() => {})
  }, [kids.length])

  if (kids.length < 2 || !family) return null

  const fmt = n => `K ${parseFloat(n || 0).toLocaleString()}`

  return (
    <div className="card mb-4">
      <div className="card-header">
        <span className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Users size={15} strokeWidth={2} /> Family Billing Summary
        </span>
        <span style={{ fontSize: 13, color: family.family_balance > 0 ? 'var(--red)' : 'var(--green)', fontWeight: 700 }}>
          Total outstanding: {fmt(family.family_balance)}
        </span>
      </div>
      <div className="table-wrap">
        <table style={{ minWidth: 520 }}>
          <thead><tr><th>Child</th><th>Grade</th><th>Billed</th><th>Paid</th><th>Balance</th><th>Open invoices</th><th></th></tr></thead>
          <tbody>
            {family.children.map(c => (
              <tr key={c.student_id}>
                <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{c.name}</td>
                <td style={{ fontSize: 12, color: 'var(--muted)' }}>{c.grade || '—'}</td>
                <td>{fmt(c.total_billed)}</td>
                <td style={{ color: 'var(--green)' }}>{fmt(c.total_paid)}</td>
                <td style={{ fontWeight: 700, color: c.balance > 0 ? 'var(--red)' : 'var(--green)' }}>{fmt(c.balance)}</td>
                <td>{c.open_invoices > 0 ? <span className="badge badge-amber">{c.open_invoices} open</span> : <span className="badge badge-green">Paid up</span>}</td>
                <td>
                  <button className="btn btn-ghost btn-sm" onClick={() => onSelect(c.student_id)}>View →</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export default function ParentFees() {
  const { children, loading, selectedId, selectedChild, selectChild } = useChildren()
  const { previewPdf } = usePdfPreview()
  const [invoices, setInvoices] = useState([])
  const [payments, setPayments] = useState([])
  const [payingInvoice, setPayingInvoice] = useState(null)
  const [payMethod, setPayMethod] = useState('mobile') // 'mobile' | 'card'

  // Mobile money state
  const [phone, setPhone] = useState('')
  const [txStatus, setTxStatus] = useState(null) // null | 'pending' | 'successful' | 'failed'
  const pollRef = useRef(null)

  // Card state
  const [card, setCard] = useState({ number: '', expiryMonth: '', expiryYear: '', cvv: '' })
  const [billing, setBilling] = useState({ street: '', city: 'Lusaka', postal: '10101' })
  const [cardStatus, setCardStatus] = useState(null) // null | 'submitting' | 'redirecting' | 'successful' | 'failed'
  const [cardError, setCardError] = useState(null)

  const load = () => {
    if (!selectedId) return
    api.get(`/fees/student/${selectedId}`).then(r => {
      setInvoices(r.data.invoices)
      setPayments(r.data.payments)
    }).catch(() => { setInvoices([]); setPayments([]) })
  }

  // Handle return from Lenco 3DS redirect
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const cardRef = params.get('card_ref')
    const status = params.get('status')
    if (!cardRef) return

    // Clean URL without triggering a reload
    window.history.replaceState({}, '', window.location.pathname)

    if (status === 'successful') {
      // Verify with our backend to record the payment
      api.post('/payments/lenco/card/verify', { reference: cardRef })
        .then(() => { toast.success('Card payment confirmed!'); load() })
        .catch(() => toast.error('Could not verify payment — contact the school office'))
    } else if (status === 'failed') {
      const msg = params.get('errorMessage') || 'Card payment was declined'
      toast.error(msg)
    }
  }, [])

  useEffect(() => { load() }, [selectedId])
  useEffect(() => () => clearInterval(pollRef.current), [])

  const startPay = (invoice) => {
    setPayingInvoice(invoice)
    setPhone('')
    setTxStatus(null)
    setCard({ number: '', expiryMonth: '', expiryYear: '', cvv: '' })
    setBilling({ street: '', city: 'Lusaka', postal: '10101' })
    setCardStatus(null)
    setCardError(null)
    setPayMethod('mobile')
  }

  // ── Mobile money submit ──────────────────────────────────────────────────
  const submitMobile = async (e) => {
    e.preventDefault()
    try {
      const balance = parseFloat(payingInvoice.amount_due) - parseFloat(payingInvoice.amount_paid)
      const tx = await api.post('/payments/lenco/initiate', { invoice_id: payingInvoice.id, phone, amount: balance })
      setTxStatus('pending')
      toast('Check your phone to approve the Lenco payment prompt', { icon: <Smartphone size={18} color="#1C4ED8" /> })

      pollRef.current = setInterval(async () => {
        try {
          const res = await api.get(`/payments/lenco/status/${tx.data.id}`)
          if (res.data.status === 'successful') {
            clearInterval(pollRef.current)
            setTxStatus('successful')
            toast.success('Payment received!')
            load()
          } else if (res.data.status === 'failed') {
            clearInterval(pollRef.current)
            setTxStatus('failed')
            toast.error(res.data.failure_reason || 'Payment failed')
          }
        } catch { clearInterval(pollRef.current) }
      }, 2000)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to start payment')
    }
  }

  // ── Card submit ──────────────────────────────────────────────────────────
  const submitCard = async (e) => {
    e.preventDefault()
    setCardError(null)
    setCardStatus('submitting')
    try {
      const res = await api.post('/payments/lenco/card/initiate', {
        invoice_id: payingInvoice.id,
        cardNumber: card.number,
        cvv: card.cvv,
        expiryMonth: card.expiryMonth,
        expiryYear: card.expiryYear,
        billingStreet: billing.street,
        billingCity: billing.city,
        billingPostal: billing.postal,
      })
      if (res.data.status === 'successful') {
        setCardStatus('successful')
        toast.success('Payment successful!')
        load()
      } else if (res.data.status === '3ds-auth-required') {
        setCardStatus('redirecting')
        // Small delay so user sees the "redirecting" state before navigation
        setTimeout(() => { window.location.href = res.data.redirect_url }, 800)
      } else {
        setCardStatus('failed')
        setCardError(res.data.reason || 'Card was declined')
      }
    } catch (err) {
      setCardStatus('failed')
      setCardError(err.response?.data?.error || 'Payment failed — please try again')
    }
  }

  const handleReceipt = (p) => previewPdf(`/fees/payments/${p.id}/receipt.pdf`, `receipt-${p.reference_number || p.id}.pdf`)

  if (loading) return <div className="loading">Loading...</div>

  const totalBalance = invoices.reduce((sum, inv) => sum + (parseFloat(inv.amount_due) - parseFloat(inv.amount_paid)), 0)

  const currentYear = new Date().getFullYear()
  const years = Array.from({ length: 10 }, (_, i) => currentYear + i)

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div>
          <h1 className="page-title">Fees</h1>
          <p className="page-subtitle">{selectedChild ? `${selectedChild.first_name} ${selectedChild.last_name}` : ''}</p>
        </div>
        <ChildPicker children={children} selectedId={selectedId} onChange={selectChild} />
      </div>

      <FamilySummary children={children} onSelect={selectChild} />

      <div className="card mb-4">
        <div className="card-body flex justify-between items-center" style={{ flexWrap: 'wrap', gap: 16 }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 4 }}>Current balance</div>
            <div style={{ fontSize: 28, fontWeight: 700, color: totalBalance > 0 ? 'var(--red)' : 'var(--green)' }}>
              K {totalBalance.toLocaleString()} {totalBalance === 0 && <span style={{ fontSize: 14, fontWeight: 400, color: 'var(--muted)' }}>— Fully paid</span>}
            </div>
          </div>
        </div>
      </div>

      {payingInvoice && (
        <div className="card mb-4">
          <div className="card-header">
            <span className="card-title">Pay {payingInvoice.fee_type} — K {(parseFloat(payingInvoice.amount_due) - parseFloat(payingInvoice.amount_paid)).toLocaleString()}</span>
            <button className="btn btn-ghost btn-sm" onClick={() => setPayingInvoice(null)}><X size={13} strokeWidth={2} /></button>
          </div>
          <div className="card-body">
            {/* Method tabs */}
            {txStatus === null && cardStatus === null && (
              <div className="flex gap-2 mb-4">
                <button
                  className={`btn btn-sm ${payMethod === 'mobile' ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setPayMethod('mobile')}
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <Smartphone size={14} strokeWidth={2} /> Mobile Money
                </button>
                <button
                  className={`btn btn-sm ${payMethod === 'card' ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setPayMethod('card')}
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <CreditCard size={14} strokeWidth={2} /> Card
                </button>
              </div>
            )}

            {/* ── Mobile money ── */}
            {payMethod === 'mobile' && (
              txStatus === 'pending' ? (
                <div className="alert alert-info"><Smartphone size={16} strokeWidth={2} style={{ flexShrink: 0 }} /> Payment prompt sent to {phone}. Approve it on your phone to complete the payment...</div>
              ) : txStatus === 'successful' ? (
                <div className="alert alert-success"><CheckCircle2 size={16} strokeWidth={2} style={{ flexShrink: 0 }} /> Payment successful!</div>
              ) : txStatus === 'failed' ? (
                <div className="alert alert-warn"><AlertTriangle size={16} strokeWidth={2} style={{ flexShrink: 0 }} /> Payment failed. You can try again.</div>
              ) : (
                <form onSubmit={submitMobile} className="flex gap-2 items-center">
                  <input className="form-control" placeholder="Mobile number e.g. 0977123456" required value={phone} onChange={e => setPhone(e.target.value)} style={{ maxWidth: 260 }} />
                  <button type="submit" className="btn btn-primary">Pay via Lenco</button>
                </form>
              )
            )}

            {/* ── Card ── */}
            {payMethod === 'card' && (
              cardStatus === 'successful' ? (
                <div className="alert alert-success"><CheckCircle2 size={16} strokeWidth={2} style={{ flexShrink: 0 }} /> Card payment successful!</div>
              ) : cardStatus === 'redirecting' ? (
                <div className="alert alert-info"><Loader2 size={16} strokeWidth={2} style={{ flexShrink: 0, animation: 'spin 1s linear infinite' }} /> Redirecting to your bank for 3D Secure verification…</div>
              ) : (
                <form onSubmit={submitCard}>
                  {cardStatus === 'failed' && cardError && (
                    <div className="alert alert-warn mb-3" style={{ marginBottom: 12 }}><AlertTriangle size={16} strokeWidth={2} style={{ flexShrink: 0 }} /> {cardError}</div>
                  )}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
                    <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                      <label className="form-label">Card Number</label>
                      <input className="form-control" placeholder="1234 5678 9012 3456" required maxLength={19}
                        value={card.number}
                        onChange={e => setCard({ ...card, number: e.target.value.replace(/[^\d\s]/g, '').replace(/(\d{4})(?=\d)/g, '$1 ').trim().slice(0, 19) })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Expiry Month</label>
                      <select className="form-control" required value={card.expiryMonth} onChange={e => setCard({ ...card, expiryMonth: e.target.value })}>
                        <option value="">Month</option>
                        {Array.from({ length: 12 }, (_, i) => {
                          const m = String(i + 1).padStart(2, '0')
                          return <option key={m} value={m}>{m}</option>
                        })}
                      </select>
                    </div>
                    <div className="form-group">
                      <label className="form-label">Expiry Year</label>
                      <select className="form-control" required value={card.expiryYear} onChange={e => setCard({ ...card, expiryYear: e.target.value })}>
                        <option value="">Year</option>
                        {years.map(y => <option key={y} value={y}>{y}</option>)}
                      </select>
                    </div>
                    <div className="form-group">
                      <label className="form-label">CVV</label>
                      <input className="form-control" type="password" placeholder="•••" required maxLength={4}
                        value={card.cvv} onChange={e => setCard({ ...card, cvv: e.target.value.replace(/\D/g, '').slice(0, 4) })} />
                    </div>
                  </div>

                  <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, marginBottom: 12 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 8 }}>Billing Address</div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                      <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                        <label className="form-label">Street Address</label>
                        <input className="form-control" placeholder="123 Cairo Road" required value={billing.street} onChange={e => setBilling({ ...billing, street: e.target.value })} />
                      </div>
                      <div className="form-group">
                        <label className="form-label">City</label>
                        <input className="form-control" required value={billing.city} onChange={e => setBilling({ ...billing, city: e.target.value })} />
                      </div>
                      <div className="form-group">
                        <label className="form-label">Postal Code</label>
                        <input className="form-control" required value={billing.postal} onChange={e => setBilling({ ...billing, postal: e.target.value })} />
                      </div>
                    </div>
                  </div>

                  <button type="submit" className="btn btn-primary" disabled={cardStatus === 'submitting'} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {cardStatus === 'submitting' ? <><Loader2 size={14} strokeWidth={2} style={{ animation: 'spin 1s linear infinite' }} /> Processing…</> : <><CreditCard size={14} strokeWidth={2} /> Pay by Card</>}
                  </button>
                </form>
              )
            )}
          </div>
        </div>
      )}

      <div className="card mb-4">
        <div className="card-header"><span className="card-title">Invoices</span></div>
        <div className="table-wrap">
          <table style={{ minWidth: 480 }}>
            <thead><tr><th>Fee Type</th><th>Due Date</th><th>Due</th><th>Paid</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {invoices.length === 0 ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No invoices yet</td></tr>
              ) : invoices.map(inv => (
                <tr key={inv.id}>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{inv.fee_type}</td>
                  <td style={{ fontSize: 12 }}>{inv.due_date ? new Date(inv.due_date).toLocaleDateString() : '—'}</td>
                  <td>K {parseFloat(inv.amount_due).toLocaleString()}</td>
                  <td>K {parseFloat(inv.amount_paid).toLocaleString()}</td>
                  <td><span className={`badge ${inv.status === 'paid' ? 'badge-green' : inv.status === 'partial' ? 'badge-amber' : 'badge-red'}`}>{inv.status}</span></td>
                  <td>{inv.status !== 'paid' && <button className="btn btn-primary btn-sm" onClick={() => startPay(inv)}>Pay now</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="card-title">Payment History</span></div>
        <div className="table-wrap">
          <table style={{ minWidth: 480 }}>
            <thead><tr><th>Date</th><th>Fee Type</th><th>Amount</th><th>Method</th><th>Reference</th><th></th></tr></thead>
            <tbody>
              {payments.length === 0 ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No payments yet</td></tr>
              ) : payments.map(p => (
                <tr key={p.id}>
                  <td style={{ fontSize: 12 }}>{new Date(p.payment_date).toLocaleDateString()}</td>
                  <td>{p.fee_type}</td>
                  <td style={{ fontWeight: 700 }}>K {parseFloat(p.amount).toLocaleString()}</td>
                  <td><span className="badge badge-blue">{p.payment_method}</span></td>
                  <td style={{ fontFamily: 'monospace', fontSize: 11 }}>{p.reference_number}</td>
                  <td><button className="btn btn-ghost btn-sm" onClick={() => handleReceipt(p)}><Eye size={13} strokeWidth={2} /> Preview</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  )
}
