import { useState, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Download, Eye, Send, FileText, Users, Pencil, X, Building2, Check, Plus, Trash2, UsersRound, AlertCircle } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { usePdfPreview } from '../../context/PdfPreviewContext'
import { useConfirm } from '../../context/ConfirmContext'

export default function Fees() {
  const [searchParams] = useSearchParams()
  const { previewPdf } = usePdfPreview()
  const confirm = useConfirm()
  const [summary, setSummary] = useState(null)
  const [summaryError, setSummaryError] = useState(false)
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
  const [invoiceSearch, setInvoiceSearch] = useState('')
  const [terms, setTerms] = useState([])
  const [showInvoiceForm, setShowInvoiceForm] = useState(false)
  const [invoiceMode, setInvoiceMode] = useState('single') // 'single' | 'bulk'
  // Fee structure editing
  const [editStructure, setEditStructure] = useState(null)
  const [editStructureForm, setEditStructureForm] = useState({ fee_type: '', amount: '' })
  const FEE_CATEGORIES = ['School Fees', 'Bus Fare', 'Lunch', 'School Trips', 'Uniforms', 'Assessment', 'Registration', 'PTA']
  const EMPTY_ITEMS = FEE_CATEGORIES.map(description => ({ description, amount: '' }))
  const [invoiceForm, setInvoiceForm] = useState({ student_id: '', grade_level_id: '', term_id: '', due_date: '', items: EMPTY_ITEMS })
  const [sendingReminders, setSendingReminders] = useState(false)
  const [invoiceStudentSearch, setInvoiceStudentSearch] = useState('')
  const [showInvoiceStudentList, setShowInvoiceStudentList] = useState(false)
  const [generating, setGenerating] = useState(false)
  // Family invoice
  const [showFamilyForm, setShowFamilyForm] = useState(false)
  const [familySearch, setFamilySearch] = useState('')
  const [familyParents, setFamilyParents] = useState([])
  const [familySearching, setFamilySearching] = useState(false)
  const [showFamilyParentList, setShowFamilyParentList] = useState(false)
  const [selectedParent, setSelectedParent] = useState(null)

  // Edit invoice modal
  const [editModalInv, setEditModalInv] = useState(null)
  const [editModalItems, setEditModalItems] = useState([])
  const [editModalDueDate, setEditModalDueDate] = useState('')
  const [editModalTermId, setEditModalTermId] = useState('')
  const [loadingEditItems, setLoadingEditItems] = useState(false)
  const [savingEditModal, setSavingEditModal] = useState(false)

  const load = () => {
    setSummaryError(false)
    api.get('/fees/summary')
      .then(r => { setSummary(r.data); setSummaryError(false) })
      .catch(() => { setSummaryError(true) })
    api.get('/fees/payments').catch(() => setPayments([])).then(r => r?.data && setPayments(r.data))
    api.get('/fees/structures').catch(() => setStructures([])).then(r => r?.data && setStructures(r.data))
    api.get('/classes/grade-levels').catch(() => setGradeLevels([])).then(r => r?.data && setGradeLevels(r.data))
    api.get('/zra/status').catch(() => null).then(r => setZraEnabled(!!r?.data?.initialized))
    api.get('/students?limit=500&status=active').catch(() => null).then(r => r?.data?.students && setAllStudents(r.data.students))
    api.get('/classes/terms').catch(() => null).then(r => r?.data && setTerms(r.data))
    api.get(`/fees/invoices?status=${invoiceFilter}`).catch(() => null).then(r => r?.data && setInvoices(r.data))
  }

  const handleGenerateInvoice = async (e) => {
    e.preventDefault()
    setGenerating(true)
    try {
      const items = invoiceForm.items.filter(i => i.description.trim() && parseFloat(i.amount) > 0)
      if (items.length === 0) { toast.error('Add at least one line item with a description and amount'); setGenerating(false); return }
      if (invoiceMode === 'single') {
        await api.post('/fees/invoice', {
          student_id: invoiceForm.student_id,
          term_id: invoiceForm.term_id || null,
          due_date: invoiceForm.due_date || null,
          items,
        })
        toast.success('Invoice created')
      } else {
        const firstItem = items[0]
        const r = await api.post('/fees/bulk-generate', {
          grade_level_id: invoiceForm.grade_level_id || null,
          term_id: invoiceForm.term_id || null,
          fee_type: firstItem.description,
          amount_due: items.reduce((s, i) => s + parseFloat(i.amount), 0),
          due_date: invoiceForm.due_date || null,
        })
        toast.success(r.data.message)
      }
      setShowInvoiceForm(false)
      setInvoiceForm({ student_id: '', grade_level_id: '', term_id: '', due_date: '', items: EMPTY_ITEMS })
      setInvoiceStudentSearch('')
      load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to generate invoice')
    } finally {
      setGenerating(false)
    }
  }

  // Line item helpers for invoice creation form
  const updateInvoiceItem = (idx, field, val) => setInvoiceForm(f => {
    const items = f.items.map((it, i) => i === idx ? { ...it, [field]: val } : it)
    return { ...f, items }
  })
  const addInvoiceItem = () => setInvoiceForm(f => ({ ...f, items: [...f.items, { description: '', amount: '' }] }))
  const removeInvoiceItem = (idx) => setInvoiceForm(f => ({ ...f, items: f.items.filter((_, i) => i !== idx) }))
  const invoiceTotal = invoiceForm.items.reduce((s, i) => s + (parseFloat(i.amount) || 0), 0)

  // Edit invoice modal handlers
  const openEditModal = async (inv) => {
    setEditModalInv(inv)
    setEditModalDueDate(inv.due_date ? inv.due_date.slice(0, 10) : '')
    setEditModalTermId(inv.term_id || '')
    setLoadingEditItems(true)
    try {
      const r = await api.get(`/fees/invoice/${inv.id}/items`)
      setEditModalItems(r.data.length > 0 ? r.data.map(i => ({ description: i.description, amount: String(i.amount) })) : [{ description: inv.fee_type, amount: String(inv.amount_due) }])
    } catch { setEditModalItems([{ description: inv.fee_type, amount: String(inv.amount_due) }]) }
    finally { setLoadingEditItems(false) }
  }
  const updateEditItem = (idx, field, val) => setEditModalItems(items => items.map((it, i) => i === idx ? { ...it, [field]: val } : it))
  const addEditItem = () => setEditModalItems(items => [...items, { description: '', amount: '' }])
  const removeEditItem = (idx) => setEditModalItems(items => items.filter((_, i) => i !== idx))
  const editTotal = editModalItems.reduce((s, i) => s + (parseFloat(i.amount) || 0), 0)

  const handleSaveEditModal = async () => {
    const items = editModalItems.filter(i => i.description.trim() && parseFloat(i.amount) > 0)
    if (items.length === 0) { toast.error('Add at least one line item'); return }
    setSavingEditModal(true)
    try {
      await api.put(`/fees/invoice/${editModalInv.id}`, { items, due_date: editModalDueDate || null, term_id: editModalTermId || null })
      toast.success('Invoice updated')
      setEditModalInv(null)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to update invoice') }
    finally { setSavingEditModal(false) }
  }

  useEffect(() => {
    api.get(`/fees/invoices?status=${invoiceFilter}`).catch(() => null).then(r => r?.data && setInvoices(r.data))
  }, [invoiceFilter])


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

  // Auto-scroll to payment form when navigated here via Quick Action (?action=payment)
  useEffect(() => {
    if (searchParams.get('action') === 'payment') {
      setTimeout(() => document.getElementById('payment-form-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300)
    }
  }, [searchParams])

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

  const handleDeleteInvoice = async (inv) => {
    const ok = await confirm({
      title: 'Delete invoice?',
      message: `Delete the ${inv.fee_type} invoice for ${inv.first_name} ${inv.last_name}? This cannot be undone. Only invoices with no payments can be deleted.`,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await api.delete(`/fees/invoice/${inv.id}`)
      toast.success('Invoice deleted')
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to delete invoice') }
  }

  const handleDeletePayment = async (p) => {
    const ok = await confirm({
      title: 'Reverse payment?',
      message: `Reverse the K ${parseFloat(p.amount).toLocaleString()} payment by ${p.student_name} (${p.reference_number || 'no ref'})? This will reduce the invoice balance by that amount.`,
      confirmLabel: 'Reverse',
      danger: true,
    })
    if (!ok) return
    try {
      await api.delete(`/fees/payments/${p.id}`)
      toast.success('Payment reversed')
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to reverse payment') }
  }

  const searchFamilyParents = async (q) => {
    setFamilySearch(q)
    setSelectedParent(null)
    if (!q.trim()) { setFamilyParents([]); return }
    setFamilySearching(true)
    try {
      const r = await api.get('/fees/parents/search', { params: { q } })
      setFamilyParents(r.data)
      setShowFamilyParentList(true)
    } catch { setFamilyParents([]) }
    finally { setFamilySearching(false) }
  }

  const handleFamilyPdf = () => {
    if (!selectedParent) return
    previewPdf(`/fees/family/${selectedParent.id}/pdf`, `family-statement-${selectedParent.last_name}.pdf`)
  }

  const openEditStructure = (s) => {
    setEditStructure(s)
    setEditStructureForm({ fee_type: s.fee_type, amount: String(parseFloat(s.amount)) })
  }

  const handleSaveStructure = async () => {
    if (!editStructureForm.fee_type || !editStructureForm.amount) { toast.error('Fee type and amount are required'); return }
    try {
      await api.put(`/fees/structures/${editStructure.id}`, editStructureForm)
      toast.success('Fee structure updated')
      setEditStructure(null)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to update') }
  }

  const handleBulkRemind = async () => {
    const ok = await confirm({
      title: 'Send reminders to all?',
      message: 'This will email every parent with an outstanding invoice. The email shows all their child\'s unpaid fees in one message.',
      confirmLabel: 'Send reminders',
    })
    if (!ok) return
    setSendingReminders(true)
    try {
      const r = await api.post('/fees/bulk-remind')
      if (r.data.sent === 0) toast.success(`No reminders sent — ${r.data.skipped} students had no parent email on file.`)
      else toast.success(`Reminders sent to ${r.data.sent} parent${r.data.sent !== 1 ? 's' : ''} across ${r.data.students} student${r.data.students !== 1 ? 's' : ''}${r.data.failed > 0 ? ` (${r.data.failed} failed)` : ''}.`)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to send reminders')
    } finally {
      setSendingReminders(false)
    }
  }

  const handleDeleteStructure = async (s) => {
    const ok = await confirm({
      title: 'Delete fee structure?',
      message: `Remove ${s.fee_type} from ${s.grade_name || 'All grades'}? This does not affect existing invoices.`,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await api.delete(`/fees/structures/${s.id}`)
      toast.success('Fee structure removed')
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to delete') }
  }

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Fee Management</h1>
        <p className="page-subtitle">
          {terms.find(t => t.is_active || t.is_current)?.name
            ? `${terms.find(t => t.is_active || t.is_current).name} — Collection & tracking`
            : 'Collection & tracking'}
        </p>
      </div>

      {/* Generate invoices */}
      <div className="card mb-4">
        <div className="card-header">
          <span className="card-title">Generate Invoices</span>
          <div className="flex gap-2">
            <button
              className="btn btn-ghost btn-sm"
              onClick={handleBulkRemind}
              disabled={sendingReminders}
              title="Email all parents with outstanding balances"
            >
              <Send size={14} strokeWidth={2} /> {sendingReminders ? 'Sending…' : 'Send Reminders'}
            </button>
            <button
              className={`btn btn-sm ${showFamilyForm ? 'btn-secondary' : 'btn-ghost'}`}
              onClick={() => { setShowFamilyForm(!showFamilyForm); setShowInvoiceForm(false) }}
            >
              <UsersRound size={14} strokeWidth={2} /> Family Statement
            </button>
            <button className="btn btn-primary btn-sm" onClick={() => { setShowInvoiceForm(!showInvoiceForm); setShowFamilyForm(false) }}>
              <FileText size={14} strokeWidth={2} /> {showInvoiceForm ? 'Cancel' : 'New Invoice'}
            </button>
          </div>
        </div>

        {showFamilyForm && (
          <div className="card-body" style={{ borderTop: '1px solid var(--border)' }}>
            <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 14 }}>
              Search for a parent to generate a combined outstanding fee statement for all their children.
            </p>
            <div className="form-group" style={{ position: 'relative', maxWidth: 420 }}>
              <label className="form-label">Parent Name</label>
              <input
                className="form-control"
                placeholder="Type parent's name…"
                autoComplete="off"
                value={familySearch}
                onFocus={() => familyParents.length > 0 && setShowFamilyParentList(true)}
                onBlur={() => setTimeout(() => setShowFamilyParentList(false), 150)}
                onChange={e => searchFamilyParents(e.target.value)}
              />
              {familySearching && (
                <span style={{ position: 'absolute', right: 12, top: 34, fontSize: 11, color: 'var(--muted)' }}>Searching…</span>
              )}
              {showFamilyParentList && familyParents.length > 0 && (
                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 200, background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 6, boxShadow: '0 4px 16px rgba(0,0,0,.12)', maxHeight: 220, overflowY: 'auto', marginTop: 2 }}>
                  {familyParents.map(p => (
                    <div
                      key={p.id}
                      onMouseDown={() => { setSelectedParent(p); setFamilySearch(`${p.first_name} ${p.last_name}`); setShowFamilyParentList(false) }}
                      style={{ padding: '9px 14px', cursor: 'pointer', fontSize: 13, borderBottom: '1px solid var(--border)' }}
                      onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
                      onMouseLeave={e => e.currentTarget.style.background = 'var(--card)'}
                    >
                      <span style={{ fontWeight: 600, color: 'var(--ink)' }}>{p.first_name} {p.last_name}</span>
                      <span style={{ marginLeft: 10, fontSize: 11, color: 'var(--muted)' }}>{p.child_count} child{p.child_count !== '1' ? 'ren' : ''}</span>
                      {p.email && <span style={{ marginLeft: 6, fontSize: 11, color: 'var(--muted)' }}>· {p.email}</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
            {selectedParent && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12 }}>
                <div style={{ padding: '8px 14px', background: 'var(--blue-l)', borderRadius: 8, fontSize: 13, color: 'var(--blue)' }}>
                  <strong>{selectedParent.first_name} {selectedParent.last_name}</strong>
                  {' — '}{selectedParent.child_count} child{selectedParent.child_count !== '1' ? 'ren' : ''}
                  {selectedParent.email ? ` · ${selectedParent.email}` : ''}
                </div>
                <button className="btn btn-primary btn-sm" onClick={handleFamilyPdf}>
                  <Eye size={13} strokeWidth={2} /> Preview Statement
                </button>
              </div>
            )}
          </div>
        )}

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

              {/* Line items */}
              <div className="form-group">
                <label className="form-label">Line Items <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(fill in applicable amounts — leave blank to skip)</span></label>
                <datalist id="fee-categories">
                  {FEE_CATEGORIES.map(c => <option key={c} value={c} />)}
                </datalist>
                {invoiceForm.items.map((item, idx) => (
                  <div key={idx} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                    <input
                      className="form-control"
                      list="fee-categories"
                      placeholder="Fee category"
                      value={item.description}
                      onChange={e => updateInvoiceItem(idx, 'description', e.target.value)}
                      style={{ flex: 3 }}
                    />
                    <input
                      className="form-control"
                      type="number"
                      min="0"
                      step="0.01"
                      required
                      placeholder="0.00"
                      value={item.amount}
                      onChange={e => updateInvoiceItem(idx, 'amount', e.target.value)}
                      style={{ flex: 1, minWidth: 90 }}
                    />
                    {invoiceForm.items.length > 1 && (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeInvoiceItem(idx)} style={{ padding: '4px 6px' }}>
                        <Trash2 size={13} strokeWidth={2} />
                      </button>
                    )}
                  </div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={addInvoiceItem}>
                    <Plus size={13} strokeWidth={2.5} /> Add item
                  </button>
                  {invoiceTotal > 0 && (
                    <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)' }}>
                      Total: K {invoiceTotal.toLocaleString()}
                    </span>
                  )}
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
                  This will create invoices for <strong>{invoiceForm.grade_level_id ? gradeLevels.find(g => g.id === invoiceForm.grade_level_id)?.name : 'all grades'}</strong> — one per student with the line items above. Students who already have a matching invoice for the selected term will be skipped automatically.
                </div>
              )}

              <button type="submit" className="btn btn-primary" disabled={generating}>
                {generating ? 'Generating…' : invoiceMode === 'single' ? 'Create invoice' : 'Generate invoices'}
              </button>
            </form>
          </div>
        )}
      </div>

      {summaryError ? (
        <div role="alert" className="state-error mb-4">
          <AlertCircle size={16} aria-hidden="true" />
          <span className="state-error-msg">Couldn't load fee summary.</span>
          <button onClick={load} className="btn btn-ghost btn-sm">Try again</button>
        </div>
      ) : (
        <div className="stat-grid">
          <div className="stat-card"><div className="stat-label">Total Billed</div><div className="stat-value">{fmtK(summary?.total_billed)}</div></div>
          <div className="stat-card"><div className="stat-label">Collected</div><div className="stat-value" style={{ color: 'var(--green)' }}>{fmtK(summary?.total_collected)}</div></div>
          <div className="stat-card"><div className="stat-label">Outstanding</div><div className="stat-value" style={{ color: 'var(--red)' }}>{fmtK(summary?.total_outstanding)}</div></div>
          <div className="stat-card"><div className="stat-label">Unpaid Students</div><div className="stat-value" style={{ color: 'var(--amber)' }}>{summary?.unpaid_count || 0}</div></div>
        </div>
      )}

      {/* Outstanding invoices */}
      <div className="card mb-4">
        <div className="card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
          <span className="card-title">Invoices</span>
          <input
            className="form-control"
            placeholder="Search student…"
            value={invoiceSearch}
            onChange={e => setInvoiceSearch(e.target.value)}
            style={{ width: 200, marginLeft: 8 }}
          />
          <div className="flex gap-2" style={{ marginLeft: 'auto', flexWrap: 'wrap' }}>
            {[['unpaid,partial', 'Outstanding'], ['paid', 'Paid'], ['unpaid,partial,paid', 'All']].map(([val, label]) => (
              <button key={val} className={`btn btn-sm ${invoiceFilter === val ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setInvoiceFilter(val)}>{label}</button>
            ))}
            <a href="/admin/settings/school" className="btn btn-ghost btn-sm" title="Edit bank details in School Settings">
              <Building2 size={13} strokeWidth={2} /> Bank details
            </a>
          </div>
        </div>

        <div className="table-wrap">
          <table style={{ minWidth: 700 }}>
            <thead><tr><th>Student</th><th>ID</th><th>Class</th><th>Fee Type</th><th>Due</th><th>Paid</th><th>Balance</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {(() => {
                const q = invoiceSearch.toLowerCase()
                const filtered = q ? invoices.filter(inv => `${inv.first_name} ${inv.last_name} ${inv.student_number}`.toLowerCase().includes(q)) : invoices
                if (filtered.length === 0) return <tr><td colSpan={9} style={{ textAlign: 'center', padding: 24, color: 'var(--muted)' }}>No invoices{invoiceSearch ? ' matching your search' : ''}</td></tr>
                return filtered.map(inv => (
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
                      <button className="btn btn-ghost btn-sm" title="Edit invoice" onClick={() => openEditModal(inv)}><Pencil size={12} strokeWidth={2} /></button>
                      <button className="btn btn-ghost btn-sm" title="View PDF" onClick={() => handleViewInvoicePdf(inv)}><Eye size={12} strokeWidth={2} /></button>
                      <button className="btn btn-ghost btn-sm" title="Send to parent" onClick={() => handleSendInvoice(inv)}><Send size={12} strokeWidth={2} /></button>
                      {inv.status !== 'paid' && (
                        <button className="btn btn-ghost btn-sm" onClick={() => selectInvoiceForPayment(inv)}>Pay</button>
                      )}
                      {inv.status === 'unpaid' && (
                        <button className="btn btn-ghost btn-sm" title="Delete invoice" onClick={() => handleDeleteInvoice(inv)} style={{ color: 'var(--red)' }}><Trash2 size={12} strokeWidth={2} /></button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
              })()}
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
              <thead><tr><th>Grade Level</th><th>Fee Type</th><th>Amount</th><th></th></tr></thead>
              <tbody>
                {structures.length === 0 ? (
                  <tr><td colSpan={4} style={{ textAlign: 'center', padding: 24, color: 'var(--muted)' }}>No fee structure set up yet</td></tr>
                ) : structures.map(s => (
                  <tr key={s.id}>
                    <td>{s.grade_name || 'All grades'}</td>
                    <td>
                      {editStructure?.id === s.id ? (
                        <input className="form-control" style={{ padding: '2px 6px', fontSize: 12, height: 28 }} value={editStructureForm.fee_type} onChange={e => setEditStructureForm(f => ({ ...f, fee_type: e.target.value }))} />
                      ) : s.fee_type}
                    </td>
                    <td style={{ fontWeight: 700, color: 'var(--ink)' }}>
                      {editStructure?.id === s.id ? (
                        <input className="form-control" type="number" style={{ padding: '2px 6px', fontSize: 12, height: 28, width: 100 }} value={editStructureForm.amount} onChange={e => setEditStructureForm(f => ({ ...f, amount: e.target.value }))} />
                      ) : `K ${parseFloat(s.amount).toLocaleString()}`}
                    </td>
                    <td>
                      {editStructure?.id === s.id ? (
                        <div className="flex gap-1">
                          <button className="btn btn-primary btn-sm" style={{ padding: '2px 8px', fontSize: 11 }} onClick={handleSaveStructure}><Check size={11} strokeWidth={2.5} /> Save</button>
                          <button className="btn btn-ghost btn-sm" style={{ padding: '2px 8px', fontSize: 11 }} onClick={() => setEditStructure(null)}>Cancel</button>
                        </div>
                      ) : (
                        <div className="flex gap-1">
                          <button className="btn btn-ghost btn-sm" title="Edit" onClick={() => openEditStructure(s)}><Pencil size={12} strokeWidth={2} /></button>
                          <button className="btn btn-ghost btn-sm" title="Delete" onClick={() => handleDeleteStructure(s)} style={{ color: 'var(--red)' }}><Trash2 size={12} strokeWidth={2} /></button>
                        </div>
                      )}
                    </td>
                  </tr>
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
                  <td>
                    <div className="flex gap-1">
                      <button className="btn btn-ghost btn-sm" onClick={() => handleReceipt(p)}><Eye size={13} strokeWidth={2} /> Preview</button>
                      <button className="btn btn-ghost btn-sm" title="Reverse payment" onClick={() => handleDeletePayment(p)} style={{ color: 'var(--red)' }}><Trash2 size={13} strokeWidth={2} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Edit invoice modal ───────────────────────────────── */}
      {editModalInv && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,.4)' }}
          onClick={e => { if (e.target === e.currentTarget) setEditModalInv(null) }}>
          <div style={{ background: 'var(--card)', borderRadius: 12, padding: 28, width: '100%', maxWidth: 520, boxShadow: '0 20px 60px rgba(0,0,0,.25)', maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink)' }}>Edit Invoice</div>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>{editModalInv.first_name} {editModalInv.last_name} · {editModalInv.student_number}</div>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => setEditModalInv(null)}><X size={16} strokeWidth={2} /></button>
            </div>

            {loadingEditItems ? (
              <div style={{ textAlign: 'center', padding: 24, color: 'var(--muted)' }}>Loading…</div>
            ) : (
              <>
                <div className="form-group">
                  <label className="form-label">Line Items</label>
                  {editModalItems.map((item, idx) => (
                    <div key={idx} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                      <input
                        className="form-control"
                        placeholder="Description (e.g. Tuition Fee, Transport, Lunch)"
                        value={item.description}
                        onChange={e => updateEditItem(idx, 'description', e.target.value)}
                        style={{ flex: 3 }}
                      />
                      <input
                        className="form-control"
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="0.00"
                        value={item.amount}
                        onChange={e => updateEditItem(idx, 'amount', e.target.value)}
                        style={{ flex: 1, minWidth: 90 }}
                      />
                      {editModalItems.length > 1 && (
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeEditItem(idx)} style={{ padding: '4px 6px' }}>
                          <Trash2 size={13} strokeWidth={2} />
                        </button>
                      )}
                    </div>
                  ))}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={addEditItem}>
                      <Plus size={13} strokeWidth={2.5} /> Add item
                    </button>
                    {editTotal > 0 && (
                      <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)' }}>
                        Total: K {editTotal.toLocaleString()}
                      </span>
                    )}
                  </div>
                </div>

                <div className="form-row" style={{ marginTop: 12 }}>
                  <div className="form-group">
                    <label className="form-label">Term</label>
                    <select className="form-control" value={editModalTermId} onChange={e => setEditModalTermId(e.target.value)}>
                      <option value="">No term</option>
                      {terms.map(t => <option key={t.id} value={t.id}>{t.year_name} · {t.name}</option>)}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Due Date</label>
                    <input className="form-control" type="date" value={editModalDueDate} onChange={e => setEditModalDueDate(e.target.value)} />
                  </div>
                </div>

                <div className="flex gap-2" style={{ marginTop: 16 }}>
                  <button className="btn btn-primary" disabled={savingEditModal} onClick={handleSaveEditModal}>
                    <Check size={14} strokeWidth={2.5} /> {savingEditModal ? 'Saving…' : 'Save changes'}
                  </button>
                  <button className="btn btn-ghost" onClick={() => setEditModalInv(null)}>Cancel</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
