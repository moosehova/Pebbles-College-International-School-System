import { useState, useEffect } from 'react'
import { Plus, Landmark } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const typeBadge = { asset: 'badge-blue', liability: 'badge-red', equity: 'badge-purple', income: 'badge-green', expense: 'badge-amber' }

export default function ChartOfAccounts() {
  const [accounts, setAccounts] = useState([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ code: '', name: '', account_type: 'asset' })
  const [selected, setSelected] = useState(null)
  const [ledger, setLedger] = useState(null)

  const load = () => {
    api.get('/accounts/accounts').then(r => setAccounts(r.data)).catch(() => setAccounts([])).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])

  const handleSeed = async () => {
    try {
      const res = await api.post('/accounts/accounts/seed-defaults')
      toast.success(`${res.data.inserted} default accounts added`)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to seed accounts') }
  }

  const handleAdd = async (e) => {
    e.preventDefault()
    try {
      await api.post('/accounts/accounts', form)
      toast.success('Account added')
      setForm({ code: '', name: '', account_type: 'asset' })
      setShowForm(false)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to add account') }
  }

  const openLedger = async (account) => {
    setSelected(account)
    try {
      const res = await api.get(`/accounts/accounts/${account.id}/ledger`)
      setLedger(res.data)
    } catch { toast.error('Failed to load ledger') }
  }

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div><h1 className="page-title">Chart of Accounts</h1><p className="page-subtitle">General ledger accounts</p></div>
        <div className="flex gap-2">
          <button className="btn btn-secondary" onClick={handleSeed}>Load standard accounts</button>
          <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}><Plus size={15} strokeWidth={2} /> Add account</button>
        </div>
      </div>

      {showForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">New Account</span></div>
          <div className="card-body">
            <form onSubmit={handleAdd}>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Code *</label><input className="form-control" placeholder="e.g. 5500" required value={form.code} onChange={e => setForm({ ...form, code: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Name *</label><input className="form-control" placeholder="e.g. Internet & Telephone" required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></div>
              </div>
              <div className="form-group" style={{ maxWidth: 220 }}>
                <label className="form-label">Type *</label>
                <select className="form-control" value={form.account_type} onChange={e => setForm({ ...form, account_type: e.target.value })}>
                  <option value="asset">Asset</option><option value="liability">Liability</option><option value="equity">Equity</option><option value="income">Income</option><option value="expense">Expense</option>
                </select>
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Add account</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="grid-2">
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Accounts</span></div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Code</th><th>Name</th><th>Type</th></tr></thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={3} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</td></tr>
                ) : accounts.length === 0 ? (
                  <tr><td colSpan={3} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No accounts yet — load the standard chart or add your own</td></tr>
                ) : accounts.map(a => (
                  <tr key={a.id} onClick={() => openLedger(a)} style={{ cursor: 'pointer', background: selected?.id === a.id ? '#F8FAFC' : undefined }}>
                    <td style={{ fontFamily: 'monospace', fontSize: 12, color: '#1C4ED8' }}>{a.code}</td>
                    <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{a.name}</td>
                    <td><span className={`badge ${typeBadge[a.account_type]}`} style={{ textTransform: 'capitalize' }}>{a.account_type}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card mb-4">
          <div className="card-header"><span className="card-title">{selected ? `Ledger — ${selected.name}` : 'Ledger'}</span></div>
          <div className="card-body">
            {!selected ? (
              <div className="empty"><div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}><Landmark size={28} strokeWidth={1.5} /></div><p className="text-muted text-sm">Select an account to view its transactions</p></div>
            ) : !ledger ? (
              <p className="text-muted text-sm">Loading...</p>
            ) : ledger.lines.length === 0 ? (
              <p className="text-muted text-sm">No transactions posted to this account yet</p>
            ) : (
              <div className="table-wrap">
                <table style={{ minWidth: 440 }}>
                  <thead><tr><th>Date</th><th>Description</th><th>Debit</th><th>Credit</th><th>Balance</th></tr></thead>
                  <tbody>
                    {ledger.lines.map(l => (
                      <tr key={l.id}>
                        <td style={{ fontSize: 12 }}>{new Date(l.entry_date).toLocaleDateString()}</td>
                        <td style={{ fontSize: 12 }}>{l.description || l.entry_description}</td>
                        <td>{parseFloat(l.debit) > 0 ? `K ${parseFloat(l.debit).toLocaleString()}` : '—'}</td>
                        <td>{parseFloat(l.credit) > 0 ? `K ${parseFloat(l.credit).toLocaleString()}` : '—'}</td>
                        <td style={{ fontWeight: 700 }}>K {l.running_balance.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr style={{ background: '#F8FAFC' }}>
                      <td colSpan={4} style={{ fontWeight: 700, padding: '10px 14px' }}>Balance</td>
                      <td style={{ fontWeight: 700 }}>K {ledger.balance.toLocaleString()}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
