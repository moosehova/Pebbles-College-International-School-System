import { useState, useEffect } from 'react'
import { Plus, Trash2, BookOpenCheck } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const emptyLine = () => ({ account_id: '', debit: '', credit: '', description: '' })

export default function JournalEntries() {
  const [accounts, setAccounts] = useState([])
  const [entries, setEntries] = useState([])
  const [showForm, setShowForm] = useState(false)
  const [header, setHeader] = useState({ entry_date: new Date().toISOString().split('T')[0], reference: '', description: '' })
  const [lines, setLines] = useState([emptyLine(), emptyLine()])
  const [selected, setSelected] = useState(null)

  const load = () => {
    api.get('/accounts/accounts').then(r => setAccounts(r.data)).catch(() => setAccounts([]))
    api.get('/accounts/journal-entries').then(r => setEntries(r.data)).catch(() => setEntries([]))
  }
  useEffect(() => { load() }, [])

  const totalDebit = lines.reduce((s, l) => s + (parseFloat(l.debit) || 0), 0)
  const totalCredit = lines.reduce((s, l) => s + (parseFloat(l.credit) || 0), 0)
  const balanced = totalDebit > 0 && Math.abs(totalDebit - totalCredit) < 0.01

  const updateLine = (i, field, value) => setLines(prev => prev.map((l, idx) => idx === i ? { ...l, [field]: value } : l))
  const addLine = () => setLines(prev => [...prev, emptyLine()])
  const removeLine = (i) => setLines(prev => prev.filter((_, idx) => idx !== i))

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!balanced) return toast.error('Debits must equal credits')
    try {
      await api.post('/accounts/journal-entries', { ...header, lines })
      toast.success('Journal entry posted')
      setHeader({ entry_date: new Date().toISOString().split('T')[0], reference: '', description: '' })
      setLines([emptyLine(), emptyLine()])
      setShowForm(false)
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to post entry') }
  }

  const openEntry = async (entry) => {
    try {
      const res = await api.get(`/accounts/journal-entries/${entry.id}`)
      setSelected(res.data)
    } catch { toast.error('Failed to load entry') }
  }

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div><h1 className="page-title">Journal Entries</h1><p className="page-subtitle">Manual double-entry bookkeeping</p></div>
        <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}><Plus size={15} strokeWidth={2} /> New entry</button>
      </div>

      {showForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">New Journal Entry</span></div>
          <div className="card-body">
            <form onSubmit={handleSubmit}>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Date</label><input className="form-control" type="date" value={header.entry_date} onChange={e => setHeader({ ...header, entry_date: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Reference</label><input className="form-control" placeholder="e.g. INV-1042" value={header.reference} onChange={e => setHeader({ ...header, reference: e.target.value })} /></div>
              </div>
              <div className="form-group"><label className="form-label">Description *</label><input className="form-control" required value={header.description} onChange={e => setHeader({ ...header, description: e.target.value })} /></div>

              <div className="table-wrap mb-4">
                <table style={{ minWidth: 480 }}>
                  <thead><tr><th>Account</th><th>Debit</th><th>Credit</th><th>Line memo</th><th></th></tr></thead>
                  <tbody>
                    {lines.map((l, i) => (
                      <tr key={i}>
                        <td style={{ minWidth: 200 }}>
                          <select className="form-control" value={l.account_id} onChange={e => updateLine(i, 'account_id', e.target.value)} required>
                            <option value="">Select account</option>
                            {accounts.map(a => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
                          </select>
                        </td>
                        <td style={{ width: 130 }}><input className="form-control" type="number" step="0.01" min={0} value={l.debit} onChange={e => updateLine(i, 'debit', e.target.value)} /></td>
                        <td style={{ width: 130 }}><input className="form-control" type="number" step="0.01" min={0} value={l.credit} onChange={e => updateLine(i, 'credit', e.target.value)} /></td>
                        <td><input className="form-control" value={l.description} onChange={e => updateLine(i, 'description', e.target.value)} /></td>
                        <td>{lines.length > 2 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeLine(i)}><Trash2 size={13} strokeWidth={2} /></button>}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr style={{ background: '#F8FAFC' }}>
                      <td style={{ fontWeight: 700, padding: '10px 14px' }}>Totals</td>
                      <td style={{ fontWeight: 700 }}>K {totalDebit.toLocaleString()}</td>
                      <td style={{ fontWeight: 700 }}>K {totalCredit.toLocaleString()}</td>
                      <td colSpan={2}>{!balanced && <span className="badge badge-red">Not balanced</span>}{balanced && <span className="badge badge-green">Balanced</span>}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <div className="flex gap-2">
                <button type="button" className="btn btn-secondary btn-sm" onClick={addLine}><Plus size={13} strokeWidth={2} /> Add line</button>
              </div>
              <div className="flex gap-2" style={{ marginTop: 16 }}>
                <button type="submit" className="btn btn-primary" disabled={!balanced}>Post entry</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="grid-2">
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Entries</span></div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Date</th><th>Reference</th><th>Description</th><th>Total</th></tr></thead>
              <tbody>
                {entries.length === 0 ? (
                  <tr><td colSpan={4} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No journal entries yet</td></tr>
                ) : entries.map(e => (
                  <tr key={e.id} onClick={() => openEntry(e)} style={{ cursor: 'pointer' }}>
                    <td style={{ fontSize: 12 }}>{new Date(e.entry_date).toLocaleDateString()}</td>
                    <td style={{ fontFamily: 'monospace', fontSize: 11 }}>{e.reference || '—'}</td>
                    <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{e.description}</td>
                    <td style={{ fontWeight: 700 }}>K {parseFloat(e.total).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Entry Detail</span></div>
          <div className="card-body">
            {!selected ? (
              <div className="empty"><div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}><BookOpenCheck size={28} strokeWidth={1.5} /></div><p className="text-muted text-sm">Select an entry to view its lines</p></div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Account</th><th>Debit</th><th>Credit</th></tr></thead>
                  <tbody>
                    {selected.lines.map(l => (
                      <tr key={l.id}>
                        <td>{l.code} — {l.account_name}</td>
                        <td>{parseFloat(l.debit) > 0 ? `K ${parseFloat(l.debit).toLocaleString()}` : '—'}</td>
                        <td>{parseFloat(l.credit) > 0 ? `K ${parseFloat(l.credit).toLocaleString()}` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
