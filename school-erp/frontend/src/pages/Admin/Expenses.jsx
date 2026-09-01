import { useState, useEffect } from 'react'
import { Plus, Trash2, Paperclip } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

export default function Expenses() {
  const [categories, setCategories] = useState([])
  const [expenses, setExpenses] = useState([])
  const [showCatForm, setShowCatForm] = useState(false)
  const [catName, setCatName] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ category_id: '', description: '', amount: '', expense_date: new Date().toISOString().split('T')[0], payment_method: 'Cash' })
  const [receiptFile, setReceiptFile] = useState(null)

  const load = () => {
    api.get('/accounts/expense-categories').then(r => setCategories(r.data)).catch(() => setCategories([]))
    api.get('/accounts/expenses').then(r => setExpenses(r.data)).catch(() => setExpenses([]))
  }
  useEffect(() => { load() }, [])

  const handleAddCategory = async (e) => {
    e.preventDefault()
    try {
      await api.post('/accounts/expense-categories', { name: catName })
      toast.success('Category added')
      setCatName(''); setShowCatForm(false)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to add category') }
  }

  const handleAddExpense = async (e) => {
    e.preventDefault()
    try {
      let receipt_url = null
      if (receiptFile) {
        const fd = new FormData()
        fd.append('receipt', receiptFile)
        const up = await api.post('/accounts/expenses/upload-receipt', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
        receipt_url = up.data.url
      }
      await api.post('/accounts/expenses', { ...form, receipt_url })
      toast.success('Expense recorded')
      setForm({ category_id: '', description: '', amount: '', expense_date: new Date().toISOString().split('T')[0], payment_method: 'Cash' })
      setReceiptFile(null)
      setShowForm(false)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to record expense') }
  }

  const handleDelete = async (id) => {
    try { await api.delete(`/accounts/expenses/${id}`); toast.success('Expense removed'); load() }
    catch { toast.error('Failed to remove expense') }
  }

  const total = expenses.reduce((s, e) => s + parseFloat(e.amount), 0)

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div><h1 className="page-title">Expenses</h1><p className="page-subtitle">Operational spending</p></div>
        <div className="flex gap-2">
          <button className="btn btn-secondary" onClick={() => setShowCatForm(!showCatForm)}><Plus size={15} strokeWidth={2} /> Category</button>
          <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}><Plus size={15} strokeWidth={2} /> Record expense</button>
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat-card"><div className="stat-label">Total Expenses</div><div className="stat-value">K {total.toLocaleString()}</div></div>
        <div className="stat-card"><div className="stat-label">Categories</div><div className="stat-value">{categories.length}</div></div>
        <div className="stat-card"><div className="stat-label">Entries</div><div className="stat-value">{expenses.length}</div></div>
      </div>

      {showCatForm && (
        <div className="card mb-4">
          <div className="card-body">
            <form onSubmit={handleAddCategory} className="flex gap-2">
              <input className="form-control" placeholder="e.g. Utilities" required value={catName} onChange={e => setCatName(e.target.value)} style={{ maxWidth: 260 }} />
              <button type="submit" className="btn btn-primary btn-sm">Add category</button>
            </form>
          </div>
        </div>
      )}

      {showForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Record Expense</span></div>
          <div className="card-body">
            <form onSubmit={handleAddExpense}>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Description *</label><input className="form-control" required value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Amount (ZMW) *</label><input className="form-control" type="number" step="0.01" required value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Category</label>
                  <select className="form-control" value={form.category_id} onChange={e => setForm({ ...form, category_id: e.target.value })}>
                    <option value="">Uncategorized</option>
                    {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                <div className="form-group"><label className="form-label">Date</label><input className="form-control" type="date" value={form.expense_date} onChange={e => setForm({ ...form, expense_date: e.target.value })} /></div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Payment Method</label>
                  <select className="form-control" value={form.payment_method} onChange={e => setForm({ ...form, payment_method: e.target.value })}>
                    <option>Cash</option><option>Bank Transfer</option><option>Lenco</option><option>Cheque</option>
                  </select>
                </div>
                <div className="form-group"><label className="form-label">Receipt (optional)</label><input className="form-control" type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={e => setReceiptFile(e.target.files[0])} /></div>
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Record expense</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-header"><span className="card-title">Recent Expenses</span></div>
        <div className="table-wrap">
          <table style={{ minWidth: 480 }}>
            <thead><tr><th>Date</th><th>Description</th><th>Category</th><th>Amount</th><th>Method</th><th></th></tr></thead>
            <tbody>
              {expenses.length === 0 ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No expenses recorded yet</td></tr>
              ) : expenses.map(e => (
                <tr key={e.id}>
                  <td style={{ fontSize: 12 }}>{new Date(e.expense_date).toLocaleDateString()}</td>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>
                    {e.description}
                    {e.receipt_url && <a href={e.receipt_url} target="_blank" rel="noreferrer" style={{ marginLeft: 6, color: 'var(--muted)' }}><Paperclip size={12} strokeWidth={2} /></a>}
                  </td>
                  <td>{e.category_name ? <span className="badge badge-blue">{e.category_name}</span> : '—'}</td>
                  <td style={{ fontWeight: 700 }}>K {parseFloat(e.amount).toLocaleString()}</td>
                  <td style={{ fontSize: 12 }}>{e.payment_method || '—'}</td>
                  <td><button className="btn btn-ghost btn-sm" onClick={() => handleDelete(e.id)}><Trash2 size={13} strokeWidth={2} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
