import { useState, useEffect } from 'react'
import { Download, Eye, Send, FileText, Users, Pencil, X, Building2, Check } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { usePdfPreview } from '../../context/PdfPreviewContext'

export default function Fees() {
  const { previewPdf } = usePdfPreview()
  const [summary, setSummary] = useState(null)
  const [payments, setPayments] = useState([])
  const [structures, setStructures] = useState([])
  const [zraEnabled, setZraEnabled] = useState(false)
  const [gradeLevels, setGradeLevels] = useState([])
  const [showStructureForm, setShowStructureForm] = useState(false)
  const [structureForm, setStructureForm] = useState({ grade_level_id: '', fee_type: 'Tuition Fee', amount: '', is_mandatory: true })
  const [form, setForm] = useState({ student_id: '', invoice_id: '', amount: '', payment_method: 'Lenco', reference_number: '' })
  const [allStudents, setAllStudents] = useState([])
  const [studentInvoices, setStudentInvoices] = useState([])
  const [studentSearch, setStudentSearch] = useState('')
  const [showStudentList, setShowStudentList] = useState(false)
  const [notifying, setNotifying] = useState(false)
  const [invoices, setInvoices] = useState([])
  const [invoiceFilter, setInvoiceFilter] = useState('unpaid,partial')
  const [editingInvoice, setEditingInvoice] = useState(null)
  const [editForm, setEditForm] = useState({})
  const [schoolSettings, setSchoolSettings] = useState(null)
  const [showSettings, setShowSettings] = useState(false)
  const [settingsForm, setSettingsForm] = useState({})
  const [savingSettings, setSavingSettings] = useState(false)
  const [terms, setTerms] = useState([])
  const [showInvoiceForm, setShowInvoiceForm] = useState(false)
  const [invoiceMode, setInvoiceMode] = useState('single') // 'single' | 'bulk'
  const [invoiceForm, setInvoiceForm] = useState({ student_id: '', grade_level_id: '', term_id: '', fee_type: 'Tuition Fee', amount: '', due_date: '' })
  const [invoiceStudentSearch, setInvoiceStudentSearch] = useState('')
  const [showInvoiceStudentList, setShowInvoiceStudentList] = useState(false)
  const [generating, setGenerating] = useState(false)

  const load = () => {
    api.get('/fees/summary').catch(() => setSummary({ total_billed: 0, total_collected: 0, total_outstanding: 0, unpaid_count: 0, partial_count: 0, paid_count: 0 })).then(r => r?.data && setSummary(r.data))
    api.get('/fees/payments').catch(() => setPayments([])).then(r => r?.data && setPayments(r.data))
    api.get('/fees/structures').catch(() => setStructures([])).then(r => r?.data && setStructures(r.data))
    api.get('/classes/grade-levels').catch(() => setGradeLevels([])).then(r => r?.data && setGradeLevels(r.data))
    api.get('/zra/status').catch(() => null).then(r => setZraEnabled(!!r?.data?.initialized))
    api.get('/students?limit=500&status=active').catch(() => null).then(r => r?.data?.students && setAllStudents(r.data.students))
    api.get('/classes/terms').catch(() => null).then(r => r?.data && setTerms(r.data))
    api.get(`/fees/invoices?status=${invoiceFilter}`).catch(() => null).then(r => r?.data && setInvoices(r.data))
    api.get('/settings').catch(() => null).then(r => { if (r?.data) { setSchoolSettings(r.data); setSettingsForm(r.data) } })
  }

  const handleGenerateInvoice = async (e) => {
    e.preventDefault()
    setGenerating(true)
    try {
      if (invoiceMode === 'single') {
        await api.post('/fees/invoice', {
          student_id: invoiceForm.student_id,
          term_id: invoiceForm.term_id || null,
          fee_type: invoiceForm.fee_type,
          amount_due: invoiceForm.amount,
          due_date: invoiceForm.due_date || null,
        })
        toast.success('Invoice created')
      } else {
        const r = await api.post('/fees/bulk-generate', {
          grade_level_id: invoiceForm.grade_level_id || null,
          term_id: invoiceForm.term_id || null,
          fee_type: invoiceForm.fee_type,
          amount_due: invoiceForm.amount,
          due_date: invoiceForm.due_date || null,
        })
        toast.success(r.data.message)
      }
      setShowInvoiceForm(false)
      setInvoiceForm({ student_id: '', grade_level_id: '', term_id: '', fee_type: 'Tuition Fee', amount: '', due_date: '' })
      setInvoiceStudentSearch('')
      load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to generate invoice')
    } finally {
      setGenerating(false)
    }
  }

  useEffect(() => {
    api.get(`/fees/invoices?status=${invoiceFilter}`).catch(() => null).then(r => r?.data && setInvoices(r.data))
  }, [invoiceFilter])

  const handleEditInvoice = (inv) => {
    setEditingInvoice(inv.id)
    setEditForm({ fee_type: inv.fee_type, amount_due: inv.amount_due, due_date: inv.due_date ? inv.due_date.slice(0, 10) : '', term_id: inv.term_id || '' })
  }

  const handleSaveInvoice = async (invId) => {
    try {
      await api.put(`/fees/invoice/${invId}`, editForm)
      toast.success('Invoice updated')
      setEditingInvoice(null)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to update invoice') }
  }

  const handleViewInvoicePdf = (inv) => {
    previewPdf(`/fees/invoice/${inv.id}/pdf`, `invoice-${inv.student_number || inv.id}.pdf`)
  }

  const handleSendInvoice = async (inv) => {
    try {
      const r = await api.post(`/fees/invoice/${inv.id}/notify`)
      const { results } = r.data
      const emailOk = results.email.filter(e => e.status === 'sent').length
      const waOk = results.whatsapp.filter(e => e.status === 'sent').length
      if (emailOk || waOk) toast.success(`Sent — ${emailOk} email${emailOk !== 1 ? 's' : ''}, ${waOk} WhatsApp${waOk !== 1 ? 's' : ''}`)
      else toast.error('Nothing sent — parent may have no email or phone on file')
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to send') }
  }

  const handleSaveSettings = async (e) => {
    e.preventDefault()
    setSavingSettings(true)
    try {
      const r = await api.put('/settings', settingsForm)
      setSchoolSettings(r.data)
      toast.success('Payment settings saved')
      setShowSettings(false)
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to save settings') }
    finally { setSavingSettings(false) }
  }

  // Quick-select an invoice from the invoices list into the payment form
  const selectInvoiceForPayment = async (inv) => {
    const student = allStudents.find(s => s.id === inv.student_id)
    setStudentSearch(student ? `${student.first_name} ${student.last_name}` : `${inv.first_name} ${inv.last_name}`)
    setForm(f => ({ ...f, student_id: inv.student_id, invoice_id: inv.id, amount: parseFloat(inv.balance).toFixed(2) }))
    try {
      const r = await api.get(`/fees/student/${inv.student_id}`)
      setStudentInvoices((r.data.invoices || []).filter(i => i.status !== 'paid'))
    } catch { /* ignore */ }
    // Scroll to payment form
    document.getElementById('payment-form-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const handleStudentChange = async (studentId) => {
    setForm(f => ({ ...f, student_id: studentId, invoice_id: '', amount: '' }))
    setStudentInvoices([])
    if (!studentId) return
    try {
      const r = await api.get(`/fees/student/${studentId}`)
      const open = (r.data.invoices || []).filter(i => i.status !== 'paid')
      setStudentInvoices(open)
      if (open.length === 1) {
        const bal = parseFloat(open[0].amount_due) - parseFloat(open[0].amount_paid)
        setForm(f => ({ ...f, invoice_id: open[0].id, amount: bal > 0 ? bal.toFixed(2) : '' }))
      }
    } catch { /* ignore */ }
  }

  const handleInvoiceChange = (invoiceId) => {
    const inv = studentInvoices.find(i => i.id === invoiceId)
    if (!inv) { setForm(f => ({ ...f, invoice_id: '', amount: '' })); return }
    const bal = parseFloat(inv.amount_due) - parseFloat(inv.amount_paid)
    setForm(f => ({ ...f, invoice_id: invoiceId, amount: bal > 0 ? bal.toFixed(2) : '' }))
  }

  useEffect(() => { load() }, [])

  const handleAddStructure = async (e) => {
    e.preventDefault()
    try {
      await api.post('/fees/structures', structureForm)
      toast.success('Fee structure added')
      setShowStructureForm(false)
      setStructureForm({ grade_level_id: '', fee_type: 'Tuition Fee', amount: '', is_mandatory: true })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to add fee structure') }
  }

  const handlePayment = async (e) => {
    e.preventDefault()
    try {
      await api.post('/fees/payment', form)
      toast.success('Payment recorded successfully')
      setForm({ student_id: '', invoice_id: '', amount: '', payment_method: 'Lenco', reference_number: '' })
      setStudentInvoices([])
      setStudentSearch('')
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

  const handleNotifyParent = async () => {
    if (!form.invoice_id) return
    setNotifying(true)
    try {
      const r = await api.post(`/fees/invoice/${form.invoice_id}/notify`)
      const { results } = r.data
      const emailOk = results.email.filter(e => e.status === 'sent').length
      const waOk = results.whatsapp.filter(e => e.status === 'sent').length
      const waFail = results.whatsapp.filter(e => e.status === 'failed').length
      if (emailOk || waOk) {
        toast.success(`Sent — ${emailOk} email${emailOk !== 1 ? 's' : ''}, ${waOk} WhatsApp${waOk !== 1 ? 's' : ''}`)
      }
      if (waFail) toast.error(`WhatsApp failed for ${waFail} recipient(s) — check phone numbers or WhatsApp config`)
      if (!emailOk && !waOk) toast.error('Nothing sent — parent may have no email or phone on file')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to send notification')
    } finally {
      setNotifying(false)
    }
  }

  const handleZraResync = async (p) => {
    try {
      await api.post(`/fees/payments/${p.id}/zra-resync`)
      toast.success('ZRA resync attempted')
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'ZRA resync failed') }
  }

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Fee Management</h1>
        <p className="page-subtitle">Term 2, 2026 — Collection & tracking</p>
      </div>

      {/* Generate invoices */}
      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Generate Invoices</span>
          <button className="btn btn-primary btn-sm" onClick={() => setShowInvoiceForm(!showInvoiceForm)}>
            <FileText size={14} strokeWidth={2} /> {showInvoiceForm ? 'Cancel' : 'New Invoice'}
          </button>
        </div>
        {showInvoiceForm && (
          <div className="card-body">
            {/* Mode toggle */}
            <div className="flex gap-2 mb-4">
              <button
                type="button"
                className={`btn btn-sm ${invoiceMode === 'single' ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setInvoiceMode('single')}
              >
                <FileText size={13} strokeWidth={2} /> Single student
              </button>
              <button
                type="button"
                className={`btn btn-sm ${invoiceMode === 'bulk' ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setInvoiceMode('bulk')}
              >
                <Users size={13} strokeWidth={2} /> Bulk by grade
              </button>
            </div>

            <form onSubmit={handleGenerateInvoice}>
              {invoiceMode === 'single' ? (
                <div className="form-group" style={{ position: 'relative' }}>
                  <label className="form-label">Student *</label>
                  <input
                    className="form-control"
                    placeholder="Search by name or student number…"
                    autoComplete="off"
                    value={invoiceStudentSearch}
                    onFocus={() => setShowInvoiceStudentList(true)}
                    onBlur={() => setTimeout(() => setShowInvoiceStudentList(false), 150)}
                    onChange={e => { setInvoiceStudentSearch(e.target.value); setShowInvoiceStudentList(true); if (!e.target.value) setInvoiceForm(f => ({ ...f, student_id: '' })) }}
                  />
                  <input type="hidden" required={invoiceMode === 'single'} value={invoiceForm.student_id} />
                  {showInvoiceStudentList && (
                    <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 200, background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 6, boxShadow: '0 4px 16px rgba(0,0,0,.12)', maxHeight: 200, overflowY: 'auto', marginTop: 2 }}>
                      {allStudents.filter(s => !invoiceStudentSearch || `${s.first_name} ${s.last_name} ${s.student_number}`.toLowerCase().includes(invoiceStudentSearch.toLowerCase())).slice(0, 50).map(s => (
                        <div key={s.id} onMouseDown={() => { setInvoiceStudentSearch(`${s.first_name} ${s.last_name}`); setShowInvoiceStudentList(false); setInvoiceForm(f => ({ ...f, student_id: s.id })) }}
                          style={{ padding: '8px 12px', cursor: 'pointer', fontSize: 13, borderBottom: '1px solid var(--border)' }}
                          onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
                          onMouseLeave={e => e.currentTarget.style.background = 'var(--card)'}
                        >
                          <span style={{ fontWeight: 600, color: 'var(--ink)' }}>{s.first_name} {s.last_name}</span>
                          <span style={{ marginLeft: 8, fontSize: 11, color: 'var(--muted)', fontFamily: 'monospace' }}>{s.student_number}</span>
                          {s.class_name && <span style={{ marginLeft: 6, fontSize: 11, color: 'var(--muted)' }}>· {s.class_name}</span>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="form-group">
                  <label className="form-label">Grade Level <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(leave blank for all grades)</span></label>
                  <select className="form-control" value={invoiceForm.grade_level_id} onChange={e => setInvoiceForm(f => ({ ...f, grade_level_id: e.target.value }))}>
                    <option value="">All enrolled students</option>
                    {gradeLevels.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                  </select>
                </div>
              )}

              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Fee Type *</label>
                  <select className="form-control" required value={invoiceForm.fee_type} onChange={e => setInvoiceForm(f => ({ ...f, fee_type: e.target.value }))}>
                    <option>Tuition Fee</option><option>Activity Fee</option><option>Boarding Fee</option><option>Transport Fee</option><option>Exam Fee</option>
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Amount (ZMW) *</label>
                  <input className="form-control" type="number" min="0" step="0.01" required placeholder="0.00" value={invoiceForm.amount} onChange={e => setInvoiceForm(f => ({ ...f, amount: e.target.value }))} />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Term <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(optional)</span></label>
                  <select className="form-control" value={invoiceForm.term_id} onChange={e => setInvoiceForm(f => ({ ...f, term_id: e.target.value }))}>
                    <option value="">No term</option>
                    {terms.map(t => <option key={t.id} value={t.id}>{t.year_name} · {t.name}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Due Date <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(optional)</span></label>
                  <input className="form-control" type="date" value={invoiceForm.due_date} onChange={e => setInvoiceForm(f => ({ ...f, due_date: e.target.value }))} />
                </div>
              </div>

              {invoiceMode === 'bulk' && (
                <div style={{ padding: '10px 14px', background: 'var(--blue-l)', borderRadius: 8, fontSize: 13, color: 'var(--blue)', marginBottom: 12 }}>
                  This will create <strong>{invoiceForm.grade_level_id ? gradeLevels.find(g => g.id === invoiceForm.grade_level_id)?.name : 'all grades'}</strong> — one invoice per student. Students who already have a <em>{invoiceForm.fee_type}</em> invoice for the selected term will be skipped automatically.
                </div>
              )}

              <button type="submit" className="btn btn-primary" disabled={generating}>
                {generating ? 'Generating…' : invoiceMode === 'single' ? 'Create invoice' : 'Generate invoices'}
              </button>
            </form>
          </div>
        )}
      </div>

      <div className="stat-grid">
        <div className="stat-card"><div className="stat-label">Total Billed</div><div className="stat-value">{fmtK(summary?.total_billed)}</div></div>
        <div className="stat-card"><div className="stat-label">Collected</div><div className="stat-value" style={{ color: 'var(--green)' }}>{fmtK(summary?.total_collected)}</div></div>
        <div className="stat-card"><div className="stat-label">Outstanding</div><div className="stat-value" style={{ color: 'var(--red)' }}>{fmtK(summary?.total_outstanding)}</div></div>
        <div className="stat-card"><div className="stat-label">Unpaid Students</div><div className="stat-value" style={{ color: 'var(--amber)' }}>{summary?.unpaid_count || 0}</div></div>
      </div>

      {/* Outstanding invoices */}
      <div className="card mb-4">
        <div className="card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
          <span className="card-title">Invoices</span>
          <div className="flex gap-2" style={{ marginLeft: 'auto', flexWrap: 'wrap' }}>
            {[['unpaid,partial', 'Outstanding'], ['paid', 'Paid'], ['unpaid,partial,paid', 'All']].map(([val, label]) => (
              <button key={val} className={`btn btn-sm ${invoiceFilter === val ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setInvoiceFilter(val)}>{label}</button>
            ))}
            <button className="btn btn-ghost btn-sm" onClick={() => setShowSettings(!showSettings)} title="Payment settings">
              <Building2 size={13} strokeWidth={2} /> Bank details
            </button>
          </div>
        </div>

        {/* Payment / bank details settings */}
        {showSettings && (
          <div className="card-body" style={{ borderBottom: '1px solid var(--border)', background: 'var(--bg)' }}>
            <form onSubmit={handleSaveSettings}>
              <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--ink)', marginBottom: 12 }}>Payment & Bank Details</div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Bank Name</label><input className="form-control" placeholder="e.g. Zanaco" value={settingsForm.bank_name || ''} onChange={e => setSettingsForm(f => ({ ...f, bank_name: e.target.value }))} /></div>
                <div className="form-group"><label className="form-label">Account Number</label><input className="form-control" placeholder="e.g. 1234567890" value={settingsForm.bank_account || ''} onChange={e => setSettingsForm(f => ({ ...f, bank_account: e.target.value }))} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Branch</label><input className="form-control" placeholder="e.g. Cairo Road" value={settingsForm.bank_branch || ''} onChange={e => setSettingsForm(f => ({ ...f, bank_branch: e.target.value }))} /></div>
                <div className="form-group"><label className="form-label">SWIFT / Sort Code</label><input className="form-control" placeholder="Optional" value={settingsForm.swift_code || ''} onChange={e => setSettingsForm(f => ({ ...f, swift_code: e.target.value }))} /></div>
              </div>
              <div className="form-group"><label className="form-label">Mobile Money <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(e.g. Airtel Money: 0977 000 000)</span></label><input className="form-control" placeholder="Optional" value={settingsForm.mobile_money || ''} onChange={e => setSettingsForm(f => ({ ...f, mobile_money: e.target.value }))} /></div>
              <div className="form-group"><label className="form-label">Additional Payment Instructions</label><textarea className="form-control" rows={2} placeholder="e.g. Please include the student ID in your payment reference." value={settingsForm.payment_instructions || ''} onChange={e => setSettingsForm(f => ({ ...f, payment_instructions: e.target.value }))} style={{ resize: 'vertical' }} /></div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary btn-sm" disabled={savingSettings}><Check size={13} strokeWidth={2.5} /> {savingSettings ? 'Saving…' : 'Save'}</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowSettings(false)}>Cancel</button>
              </div>
            </form>
          </div>
        )}

        <div className="table-wrap">
          <table style={{ minWidth: 700 }}>
            <thead><tr><th>Student</th><th>ID</th><th>Class</th><th>Fee Type</th><th>Due</th><th>Paid</th><th>Balance</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {invoices.length === 0 ? (
                <tr><td colSpan={9} style={{ textAlign: 'center', padding: 24, color: 'var(--muted)' }}>No invoices</td></tr>
              ) : invoices.map(inv => editingInvoice === inv.id ? (
                <tr key={inv.id} style={{ background: 'var(--blue-l)' }}>
                  <td colSpan={3} style={{ fontWeight: 600, color: 'var(--ink)', fontSize: 13 }}>{inv.first_name} {inv.last_name} <span style={{ fontFamily: 'monospace', fontSize: 11, color: '#1C4ED8' }}>{inv.student_number}</span></td>
                  <td>
                    <select className="form-control" style={{ fontSize: 12, padding: '4px 8px' }} value={editForm.fee_type} onChange={e => setEditForm(f => ({ ...f, fee_type: e.target.value }))}>
                      <option>Tuition Fee</option><option>Activity Fee</option><option>Boarding Fee</option><option>Transport Fee</option><option>Exam Fee</option>
                    </select>
                  </td>
                  <td><input className="form-control" type="number" style={{ fontSize: 12, padding: '4px 8px', width: 110 }} value={editForm.amount_due} onChange={e => setEditForm(f => ({ ...f, amount_due: e.target.value }))} /></td>
                  <td colSpan={2}><input className="form-control" type="date" style={{ fontSize: 12, padding: '4px 8px' }} value={editForm.due_date} onChange={e => setEditForm(f => ({ ...f, due_date: e.target.value }))} /></td>
                  <td colSpan={2} className="flex gap-1">
                    <button className="btn btn-primary btn-sm" onClick={() => handleSaveInvoice(inv.id)}><Check size={13} strokeWidth={2.5} /></button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setEditingInvoice(null)}><X size={13} strokeWidth={2} /></button>
                  </td>
                </tr>
              ) : (
                <tr key={inv.id}>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{inv.first_name} {inv.last_name}</td>
                  <td style={{ fontFamily: 'monospace', fontSize: 11, color: '#1C4ED8' }}>{inv.student_number}</td>
                  <td style={{ fontSize: 12, color: 'var(--muted)' }}>{inv.class_name || '—'}</td>
                  <td>{inv.fee_type}</td>
                  <td style={{ fontWeight: 700 }}>K {parseFloat(inv.amount_due).toLocaleString()}</td>
                  <td style={{ color: 'var(--green)' }}>K {parseFloat(inv.amount_paid).toLocaleString()}</td>
                  <td style={{ fontWeight: 700, color: parseFloat(inv.balance) > 0 ? 'var(--red)' : 'var(--green)' }}>K {parseFloat(inv.balance).toLocaleString()}</td>
                  <td><span className={`badge ${inv.status === 'paid' ? 'badge-green' : inv.status === 'partial' ? 'badge-amber' : 'badge-red'}`}>{inv.status}</span></td>
                  <td>
                    <div className="flex gap-1">
                      <button className="btn btn-ghost btn-sm" title="Edit invoice" onClick={() => handleEditInvoice(inv)}><Pencil size={12} strokeWidth={2} /></button>
                      <button className="btn btn-ghost btn-sm" title="View PDF" onClick={() => handleViewInvoicePdf(inv)}><Eye size={12} strokeWidth={2} /></button>
                      <button className="btn btn-ghost btn-sm" title="Send to parent" onClick={() => handleSendInvoice(inv)}><Send size={12} strokeWidth={2} /></button>
                      {inv.status !== 'paid' && (
                        <button className="btn btn-ghost btn-sm" onClick={() => selectInvoiceForPayment(inv)}>Pay</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid-2">
        <div className="card mb-4" id="payment-form-card">
          <div className="card-header"><span className="card-title">Record Payment</span></div>
          <div className="card-body">
            <form onSubmit={handlePayment}>
              <div className="form-group" style={{ position: 'relative' }}>
                <label className="form-label">Student</label>
                <input
                  className="form-control"
                  placeholder="Search by name or student number…"
                  autoComplete="off"
                  value={studentSearch}
                  onFocus={() => setShowStudentList(true)}
                  onBlur={() => setTimeout(() => setShowStudentList(false), 150)}
                  onChange={e => {
                    setStudentSearch(e.target.value)
                    setShowStudentList(true)
                    if (!e.target.value) handleStudentChange('')
                  }}
                />
                {/* hidden input keeps form validation working */}
                <input type="hidden" required value={form.student_id} />
                {showStudentList && (
                  <div style={{
                    position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 200,
                    background: 'var(--card)', border: '1px solid var(--border)',
                    borderRadius: 6, boxShadow: '0 4px 16px rgba(0,0,0,.12)',
                    maxHeight: 220, overflowY: 'auto', marginTop: 2,
                  }}>
                    {allStudents
                      .filter(s => !studentSearch || `${s.first_name} ${s.last_name} ${s.student_number}`.toLowerCase().includes(studentSearch.toLowerCase()))
                      .slice(0, 60)
                      .map(s => (
                        <div
                          key={s.id}
                          onMouseDown={() => {
                            setStudentSearch(`${s.first_name} ${s.last_name}`)
                            setShowStudentList(false)
                            handleStudentChange(s.id)
                          }}
                          style={{
                            padding: '8px 12px', cursor: 'pointer', fontSize: 13,
                            borderBottom: '1px solid var(--border)',
                            background: form.student_id === s.id ? '#EFF6FF' : 'var(--card)',
                          }}
                          onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
                          onMouseLeave={e => e.currentTarget.style.background = form.student_id === s.id ? '#EFF6FF' : 'var(--card)'}
                        >
                          <span style={{ fontWeight: 600, color: 'var(--ink)' }}>{s.first_name} {s.last_name}</span>
                          <span style={{ marginLeft: 8, fontSize: 11, color: 'var(--muted)', fontFamily: 'monospace' }}>{s.student_number}</span>
                        </div>
                      ))
                    }
                    {allStudents.filter(s => !studentSearch || `${s.first_name} ${s.last_name} ${s.student_number}`.toLowerCase().includes(studentSearch.toLowerCase())).length === 0 && (
                      <div style={{ padding: '10px 12px', fontSize: 13, color: 'var(--muted)', background: 'var(--card)' }}>No students found</div>
                    )}
                  </div>
                )}
              </div>
              {form.student_id && (
                <div className="form-group">
                  <label className="form-label">Invoice</label>
                  <select className="form-control" required value={form.invoice_id} onChange={e => handleInvoiceChange(e.target.value)}>
                    <option value="">— select invoice —</option>
                    {studentInvoices.map(i => {
                      const bal = parseFloat(i.amount_due) - parseFloat(i.amount_paid)
                      return <option key={i.id} value={i.id}>{i.fee_type} — {i.term_name || 'No term'} (Balance: K {bal.toLocaleString()})</option>
                    })}
                  </select>
                  {studentInvoices.length === 0 && <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>No open invoices for this student.</p>}
                </div>
              )}
              <div className="form-row">
                <div className="form-group"><label className="form-label">Amount (ZMW)</label><input className="form-control" type="number" placeholder="0.00" required value={form.amount} onChange={e => setForm({...form, amount: e.target.value})} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Payment Method</label>
                  <select className="form-control" value={form.payment_method} onChange={e => setForm({...form, payment_method: e.target.value})}>
                    <option>Lenco</option><option>Bank Transfer</option><option>Cash</option><option>Cheque</option>
                  </select>
                </div>
                <div className="form-group"><label className="form-label">Reference / Receipt No.</label><input className="form-control" placeholder="Transaction ref..." value={form.reference_number} onChange={e => setForm({...form, reference_number: e.target.value})} /></div>
              </div>
              {form.invoice_id && (
                <button
                  type="button"
                  className="btn btn-secondary w-full"
                  style={{ justifyContent: 'center', marginBottom: 8 }}
                  onClick={handleNotifyParent}
                  disabled={notifying}
                >
                  <Send size={14} strokeWidth={2} />
                  {notifying ? 'Sending…' : 'Send Invoice Reminder (Email + WhatsApp)'}
                </button>
              )}
              <button type="submit" className="btn btn-primary w-full" style={{ justifyContent: 'center' }}>Record payment & print receipt</button>
            </form>
          </div>
        </div>

        <div className="card mb-4">
          <div className="card-header">
            <span className="card-title">Fee Structure</span>
            <button className="btn btn-ghost btn-sm" onClick={() => setShowStructureForm(!showStructureForm)}>{showStructureForm ? 'Cancel' : '+ Add'}</button>
          </div>
          {showStructureForm && (
            <div className="card-body" style={{ borderBottom: '1px solid var(--border)' }}>
              <form onSubmit={handleAddStructure}>
                <div className="form-row">
                  <div className="form-group"><label className="form-label">Grade Level *</label>
                    <select className="form-control" required value={structureForm.grade_level_id} onChange={e => setStructureForm({ ...structureForm, grade_level_id: e.target.value })}>
                      <option value="">Select grade level</option>
                      {gradeLevels.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </select>
                  </div>
                  <div className="form-group"><label className="form-label">Fee Type *</label>
                    <select className="form-control" value={structureForm.fee_type} onChange={e => setStructureForm({ ...structureForm, fee_type: e.target.value })}>
                      <option>Tuition Fee</option><option>Activity Fee</option><option>Boarding Fee</option><option>Transport Fee</option><option>Exam Fee</option>
                    </select>
                  </div>
                </div>
                <div className="form-group" style={{ maxWidth: 160 }}><label className="form-label">Amount (ZMW) *</label><input className="form-control" type="number" required value={structureForm.amount} onChange={e => setStructureForm({ ...structureForm, amount: e.target.value })} /></div>
                <button type="submit" className="btn btn-primary btn-sm">Add fee structure</button>
              </form>
            </div>
          )}
          <div className="card-body" style={{ padding: 0 }}>
            <div className="table-wrap">
            <table>
              <thead><tr><th>Grade Level</th><th>Fee Type</th><th>Amount</th></tr></thead>
              <tbody>
                {structures.length === 0 ? (
                  <tr><td colSpan={3} style={{ textAlign: 'center', padding: 24, color: 'var(--muted)' }}>No fee structure set up yet</td></tr>
                ) : structures.map(s => (
                  <tr key={s.id}><td>{s.grade_name || 'All grades'}</td><td>{s.fee_type}</td><td style={{ fontWeight: 700, color: 'var(--ink)' }}>K {parseFloat(s.amount).toLocaleString()}</td></tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <span className="card-title">Recent Payments</span>
          <button className="btn btn-ghost btn-sm" onClick={handleExportCsv}><Download size={13} strokeWidth={2} /> Export CSV</button>
        </div>
        <div className="table-wrap">
          <table style={{ minWidth: 720 }}>
            <thead><tr><th>Date</th><th>Student</th><th>ID</th><th>Fee Type</th><th>Amount</th><th>Method</th><th>Reference</th>{zraEnabled && <th>ZRA</th>}<th>Receipt</th></tr></thead>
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
                  {zraEnabled && (
                    <td>
                      {p.zra_synced_at ? (
                        <span className="badge badge-green">Synced</span>
                      ) : (
                        <button className="btn btn-ghost btn-sm" title={p.zra_sync_error || 'Not yet synced'} onClick={() => handleZraResync(p)}>Resync</button>
                      )}
                    </td>
                  )}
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
