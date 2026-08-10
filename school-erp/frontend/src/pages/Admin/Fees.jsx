import { useState, useEffect } from 'react'
import { Download, Eye } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { usePdfPreview } from '../../context/PdfPreviewContext'

export default function Fees() {
  const { previewPdf } = usePdfPreview()
  const [summary, setSummary] = useState(null)
  const [payments, setPayments] = useState([])
  const [form, setForm] = useState({ student_id: '', invoice_id: '', amount: '', payment_method: 'MTN Mobile Money', reference_number: '' })

  const load = () => {
    api.get('/fees/summary').catch(() => setSummary({ total_billed: 1200000, total_collected: 842000, total_outstanding: 358000, unpaid_count: 31, partial_count: 16, paid_count: 201 })).then(r => r?.data && setSummary(r.data))
    api.get('/fees/payments').catch(() => setPayments([
      { id: '1', payment_date: '2026-06-24', student_name: 'Esther Kamwendo', student_number: 'STU-2026-001', fee_type: 'Tuition Fee', amount: 3650, payment_method: 'MTN Mobile Money', reference_number: 'MTN-2026-001' },
      { id: '2', payment_date: '2026-06-23', student_name: 'Bwalya Lungu', student_number: 'STU-2026-004', fee_type: 'Tuition Fee', amount: 4250, payment_method: 'Bank Transfer', reference_number: 'ZNB-4521' },
      { id: '3', payment_date: '2026-06-22', student_name: 'Chanda Mulenga', student_number: 'STU-2026-005', fee_type: 'Tuition Fee', amount: 2000, payment_method: 'Cash', reference_number: 'CASH-0045' },
    ])).then(r => r?.data && setPayments(r.data))
  }

  useEffect(() => { load() }, [])

  const handlePayment = async (e) => {
    e.preventDefault()
    try {
      await api.post('/fees/payment', form)
      toast.success('Payment recorded successfully')
      setForm({ student_id: '', invoice_id: '', amount: '', payment_method: 'MTN Mobile Money', reference_number: '' })
      load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to record payment')
    }
  }

  const fmtK = n => `K ${parseFloat(n || 0).toLocaleString()}`

  const downloadBlob = async (url, filename) => {
    try {
      const res = await api.get(url, { responseType: 'blob' })
      const blobUrl = window.URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.URL.revokeObjectURL(blobUrl)
    } catch {
      toast.error('Download failed')
    }
  }

  const handleExportCsv = () => downloadBlob('/fees/payments/export.csv', `fee-payments-${new Date().toISOString().split('T')[0]}.csv`)
  const handleReceipt = (p) => previewPdf(`/fees/payments/${p.id}/receipt.pdf`, `receipt-${p.reference_number || p.id}.pdf`)

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Fee Management</h1>
        <p className="page-subtitle">Term 2, 2026 — Collection & tracking</p>
      </div>

      <div className="stat-grid">
        <div className="stat-card"><div className="stat-label">Total Billed</div><div className="stat-value">{fmtK(summary?.total_billed)}</div></div>
        <div className="stat-card"><div className="stat-label">Collected</div><div className="stat-value" style={{ color: 'var(--green)' }}>{fmtK(summary?.total_collected)}</div></div>
        <div className="stat-card"><div className="stat-label">Outstanding</div><div className="stat-value" style={{ color: 'var(--red)' }}>{fmtK(summary?.total_outstanding)}</div></div>
        <div className="stat-card"><div className="stat-label">Unpaid Students</div><div className="stat-value" style={{ color: 'var(--amber)' }}>{summary?.unpaid_count || 0}</div></div>
      </div>

      <div className="grid-2">
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Record Payment</span></div>
          <div className="card-body">
            <form onSubmit={handlePayment}>
              <div className="form-group"><label className="form-label">Student Name / ID</label><input className="form-control" placeholder="Search student..." value={form.student_id} onChange={e => setForm({...form, student_id: e.target.value})} /></div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Fee Type</label>
                  <select className="form-control" value={form.fee_type} onChange={e => setForm({...form, fee_type: e.target.value})}>
                    <option>Tuition Fee</option><option>Activity Fee</option><option>Boarding Fee</option><option>Transport Fee</option><option>Exam Fee</option>
                  </select>
                </div>
                <div className="form-group"><label className="form-label">Amount (ZMW)</label><input className="form-control" type="number" placeholder="0.00" required value={form.amount} onChange={e => setForm({...form, amount: e.target.value})} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Payment Method</label>
                  <select className="form-control" value={form.payment_method} onChange={e => setForm({...form, payment_method: e.target.value})}>
                    <option>MTN Mobile Money</option><option>Airtel Money</option><option>Bank Transfer</option><option>Cash</option><option>Cheque</option>
                  </select>
                </div>
                <div className="form-group"><label className="form-label">Reference / Receipt No.</label><input className="form-control" placeholder="Transaction ref..." value={form.reference_number} onChange={e => setForm({...form, reference_number: e.target.value})} /></div>
              </div>
              <button type="submit" className="btn btn-primary w-full" style={{ justifyContent: 'center' }}>Record payment & print receipt</button>
            </form>
          </div>
        </div>

        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Fee Structure — Term 2</span></div>
          <div className="card-body" style={{ padding: 0 }}>
            <table>
              <thead><tr><th>Grade Level</th><th>Tuition</th><th>Activity</th><th>Total/Term</th></tr></thead>
              <tbody>
                {[['Grades 7–9','K 3,200','K 450','K 3,650'],['Grades 10–11','K 3,800','K 450','K 4,250'],['Grade 12','K 4,500','K 500','K 5,000'],['Boarding (add)','K 2,800','—','K 2,800']].map(([g,t,a,tot]) => (
                  <tr key={g}><td>{g}</td><td>{t}</td><td>{a}</td><td style={{ fontWeight: 700, color: 'var(--ink)' }}>{tot}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <span className="card-title">Recent Payments</span>
          <button className="btn btn-ghost btn-sm" onClick={handleExportCsv}><Download size={13} strokeWidth={2} /> Export CSV</button>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Date</th><th>Student</th><th>ID</th><th>Fee Type</th><th>Amount</th><th>Method</th><th>Reference</th><th>Receipt</th></tr></thead>
            <tbody>
              {payments.map(p => (
                <tr key={p.id}>
                  <td style={{ fontSize: 12 }}>{new Date(p.payment_date).toLocaleDateString()}</td>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{p.student_name}</td>
                  <td style={{ fontFamily: 'monospace', fontSize: 11, color: '#1C4ED8' }}>{p.student_number}</td>
                  <td>{p.fee_type}</td>
                  <td style={{ fontWeight: 700, color: 'var(--ink)' }}>K {parseFloat(p.amount).toLocaleString()}</td>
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
