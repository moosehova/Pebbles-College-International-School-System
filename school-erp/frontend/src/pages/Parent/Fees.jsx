import { useState, useEffect, useRef } from 'react'
import { X, Smartphone, CheckCircle2, AlertTriangle, Eye } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import useChildren from '../../hooks/useChildren'
import ChildPicker from '../../components/Shared/ChildPicker'
import { usePdfPreview } from '../../context/PdfPreviewContext'

export default function ParentFees() {
  const { children, loading, selectedId, selectedChild, selectChild } = useChildren()
  const { previewPdf } = usePdfPreview()
  const [invoices, setInvoices] = useState([])
  const [payments, setPayments] = useState([])
  const [payingInvoice, setPayingInvoice] = useState(null)
  const [phone, setPhone] = useState('')
  const [txStatus, setTxStatus] = useState(null) // null | 'pending' | 'successful' | 'failed'
  const pollRef = useRef(null)

  const load = () => {
    if (!selectedId) return
    api.get(`/fees/student/${selectedId}`).then(r => {
      setInvoices(r.data.invoices)
      setPayments(r.data.payments)
    }).catch(() => { setInvoices([]); setPayments([]) })
  }

  useEffect(() => { load() }, [selectedId])
  useEffect(() => () => clearInterval(pollRef.current), [])

  const startPay = (invoice) => {
    setPayingInvoice(invoice)
    setPhone('')
    setTxStatus(null)
  }

  const submitPay = async (e) => {
    e.preventDefault()
    try {
      const balance = parseFloat(payingInvoice.amount_due) - parseFloat(payingInvoice.amount_paid)
      const tx = await api.post('/payments/momo/initiate', { invoice_id: payingInvoice.id, phone, amount: balance })
      setTxStatus('pending')
      toast('Check your phone to approve the MTN MoMo payment prompt', { icon: <Smartphone size={18} color="#1C4ED8" /> })

      pollRef.current = setInterval(async () => {
        try {
          const res = await api.get(`/payments/momo/status/${tx.data.id}`)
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

  const handleReceipt = (p) => previewPdf(`/fees/payments/${p.id}/receipt.pdf`, `receipt-${p.reference_number || p.id}.pdf`)

  if (loading) return <div className="loading">Loading...</div>

  const totalBalance = invoices.reduce((sum, inv) => sum + (parseFloat(inv.amount_due) - parseFloat(inv.amount_paid)), 0)

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div>
          <h1 className="page-title">Fees</h1>
          <p className="page-subtitle">{selectedChild ? `${selectedChild.first_name} ${selectedChild.last_name}` : ''}</p>
        </div>
        <ChildPicker children={children} selectedId={selectedId} onChange={selectChild} />
      </div>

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
            {txStatus === 'pending' ? (
              <div className="alert alert-info"><Smartphone size={16} strokeWidth={2} style={{ flexShrink: 0 }} /> Payment prompt sent to {phone}. Approve it on your phone to complete the payment...</div>
            ) : txStatus === 'successful' ? (
              <div className="alert alert-success"><CheckCircle2 size={16} strokeWidth={2} style={{ flexShrink: 0 }} /> Payment successful!</div>
            ) : txStatus === 'failed' ? (
              <div className="alert alert-warn"><AlertTriangle size={16} strokeWidth={2} style={{ flexShrink: 0 }} /> Payment failed. You can try again.</div>
            ) : (
              <form onSubmit={submitPay} className="flex gap-2 items-center">
                <input className="form-control" placeholder="MTN MoMo number e.g. 0977123456" required value={phone} onChange={e => setPhone(e.target.value)} style={{ maxWidth: 260 }} />
                <button type="submit" className="btn btn-primary">Pay via MTN MoMo</button>
              </form>
            )}
          </div>
        </div>
      )}

      <div className="card mb-4">
        <div className="card-header"><span className="card-title">Invoices</span></div>
        <div className="table-wrap">
          <table>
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
          <table>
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
    </div>
  )
}
