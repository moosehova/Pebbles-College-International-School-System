import { useState, useEffect } from 'react'
import { Info, Eye, CheckCircle2, Settings2 } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { usePdfPreview } from '../../context/PdfPreviewContext'

export default function Payroll() {
  const { previewPdf } = usePdfPreview()
  const [items, setItems] = useState([])
  const [run, setRun] = useState(null)
  const [month, setMonth] = useState(new Date().getMonth() + 1)
  const [year, setYear] = useState(new Date().getFullYear())
  const [loading, setLoading] = useState(false)
  const [loadingItems, setLoadingItems] = useState(true)
  const [showRates, setShowRates] = useState(false)
  const [statConfig, setStatConfig] = useState(null)
  const [savingRates, setSavingRates] = useState(false)

  const loadStatConfig = (y) => {
    api.get('/payroll/statutory-config', { params: { year: y } }).then(r => setStatConfig(r.data)).catch(() => setStatConfig(null))
  }
  useEffect(() => { loadStatConfig(year) }, [year])

  const handleSaveRates = async (e) => {
    e.preventDefault()
    setSavingRates(true)
    try {
      const res = await api.put('/payroll/statutory-config', {
        year, napsa_rate: statConfig.napsa_rate, napsa_ceiling: statConfig.napsa_ceiling,
        paye_bands: statConfig.paye_bands, notes: statConfig.notes,
      })
      setStatConfig(res.data)
      toast.success('Statutory rates saved')
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to save rates') }
    finally { setSavingRates(false) }
  }

  const updateBand = (idx, field, value) => {
    const bands = statConfig.paye_bands.map((b, i) => i === idx ? { ...b, [field]: value === '' ? null : parseFloat(value) } : b)
    setStatConfig({ ...statConfig, paye_bands: bands })
  }

  const loadForPeriod = (m, y) => {
    setLoadingItems(true)
    api.get('/payroll').then(r => {
      const found = r.data.find(pr => pr.month === parseInt(m) && pr.year === parseInt(y))
      setRun(found || null)
      if (found) {
        return api.get(`/payroll/${found.id}/items`).then(res => setItems(res.data))
      }
      setItems([])
    }).catch(() => { setRun(null); setItems([]) }).finally(() => setLoadingItems(false))
  }

  useEffect(() => { loadForPeriod(month, year) }, [month, year])

  const totals = items.reduce((acc, i) => ({
    gross: acc.gross + parseFloat(i.gross_salary),
    napsa: acc.napsa + parseFloat(i.napsa_employee),
    paye: acc.paye + parseFloat(i.paye_tax),
    net: acc.net + parseFloat(i.net_salary),
  }), { gross: 0, napsa: 0, paye: 0, net: 0 })

  const handleGenerate = async () => {
    setLoading(true)
    try {
      const res = await api.post('/payroll/generate', { month, year })
      setRun(res.data.run)
      setItems(res.data.items)
      toast.success('Payroll generated')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to generate payroll')
    } finally { setLoading(false) }
  }

  const handleApprove = async () => {
    if (!run) return
    try {
      const res = await api.put(`/payroll/${run.id}/approve`)
      setRun(res.data)
      toast.success('Payroll approved and payslips sent')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to approve payroll')
    }
  }

  const handlePayslip = (i) => previewPdf(`/payroll/items/${i.id}/payslip.pdf`, `payslip-${i.staff_number}-${month}-${year}.pdf`)

  const fmtK = n => `K ${parseFloat(n||0).toLocaleString('en', { minimumFractionDigits: 2 })}`

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div>
          <h1 className="page-title">Payroll Management</h1>
          <p className="page-subtitle">NAPSA (5%) and PAYE calculated automatically</p>
        </div>
        <div className="flex gap-2 items-center">
          <select className="form-control" style={{ minWidth: 80 }} value={month} onChange={e => setMonth(parseInt(e.target.value))}>
            {['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].map((m,i) => <option key={m} value={i+1}>{m}</option>)}
          </select>
          <select className="form-control" style={{ minWidth: 80 }} value={year} onChange={e => setYear(parseInt(e.target.value))}>
            {[2025,2026,2027].map(y => <option key={y}>{y}</option>)}
          </select>
          <button className="btn btn-ghost" onClick={() => setShowRates(!showRates)}><Settings2 size={15} strokeWidth={2} /> Statutory Rates</button>
          <button className="btn btn-primary" onClick={handleGenerate} disabled={loading}>{loading ? 'Running...' : run ? 'Re-run Payroll' : 'Run Payroll'}</button>
        </div>
      </div>

      {showRates && statConfig && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Statutory Rates — {year}</span></div>
          <div className="card-body">
            {statConfig.isFallback && (
              <div className="alert alert-info mb-4">
                <Info size={16} strokeWidth={2} style={{ flexShrink: 0 }} />
                <span>No saved rates for {year} yet — showing built-in defaults. Save once to lock them in for this year.</span>
              </div>
            )}
            <p style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 16 }}>
              These figures drive every payslip calculation. Verify them against the current ZRA PAYE gazette and NAPSA notice before relying on them —
              {statConfig.notes ? ` ${statConfig.notes}` : ''}
            </p>
            <form onSubmit={handleSaveRates}>
              <div className="form-row">
                <div className="form-group"><label className="form-label">NAPSA Employee Rate</label>
                  <input className="form-control" type="number" step="0.0001" value={statConfig.napsa_rate}
                    onChange={e => setStatConfig({ ...statConfig, napsa_rate: e.target.value })} />
                </div>
                <div className="form-group"><label className="form-label">NAPSA Monthly Ceiling (ZMW)</label>
                  <input className="form-control" type="number" step="0.01" value={statConfig.napsa_ceiling}
                    onChange={e => setStatConfig({ ...statConfig, napsa_ceiling: e.target.value })} />
                </div>
              </div>

              <label className="form-label" style={{ marginTop: 8, display: 'block' }}>PAYE Bands (taxable income, applied progressively)</label>
              {statConfig.paye_bands.map((b, i) => (
                <div className="form-row" key={i} style={{ alignItems: 'center' }}>
                  <div className="form-group">
                    <input className="form-control" type="number" placeholder="No upper limit" value={b.upTo ?? ''}
                      onChange={e => updateBand(i, 'upTo', e.target.value)} />
                  </div>
                  <div className="form-group">
                    <input className="form-control" type="number" step="0.01" value={b.rate}
                      onChange={e => updateBand(i, 'rate', e.target.value)} />
                  </div>
                </div>
              ))}

              <button type="submit" className="btn btn-primary btn-sm" disabled={savingRates}>{savingRates ? 'Saving...' : 'Save rates'}</button>
            </form>
          </div>
        </div>
      )}

      <div className="stat-grid">
        <div className="stat-card"><div className="stat-label">Total Gross</div><div className="stat-value">{fmtK(totals.gross)}</div></div>
        <div className="stat-card"><div className="stat-label">NAPSA (Employee 5%)</div><div className="stat-value">{fmtK(totals.napsa)}</div></div>
        <div className="stat-card"><div className="stat-label">PAYE Tax</div><div className="stat-value">{fmtK(totals.paye)}</div></div>
        <div className="stat-card"><div className="stat-label">Total Net Pay</div><div className="stat-value" style={{ color: 'var(--green)' }}>{fmtK(totals.net)}</div></div>
      </div>

      {run && (
        <div className={`alert ${run.status === 'processed' ? 'alert-success' : 'alert-info'} mb-4`}>
          <Info size={16} strokeWidth={2} style={{ flexShrink: 0 }} />
          <span>
            Payroll for {['','January','February','March','April','May','June','July','August','September','October','November','December'][month]} {year} is {run.status === 'processed' ? 'approved and payslips have been sent.' : 'ready. Review and approve to send payslips.'}
          </span>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <span className="card-title">Staff Payroll — {items.length} employees</span>
          <div className="flex gap-2">
            <button className="btn btn-primary btn-sm" onClick={handleApprove} disabled={!run || run.status === 'processed'}>
              <CheckCircle2 size={13} strokeWidth={2} /> {run?.status === 'processed' ? 'Approved' : 'Approve & Send'}
            </button>
          </div>
        </div>
        <div className="table-wrap">
          <table style={{ minWidth: 780 }}>
            <thead>
              <tr><th>Staff No.</th><th>Name</th><th>Position</th><th>Basic Salary</th><th>Allowances</th><th>Gross</th><th>NAPSA (5%)</th><th>PAYE</th><th>Net Pay</th><th>Payslip</th></tr>
            </thead>
            <tbody>
              {loadingItems ? (
                <tr><td colSpan={10} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</td></tr>
              ) : items.length === 0 ? (
                <tr><td colSpan={10} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No payroll run for this period yet — click "Run Payroll" to generate one</td></tr>
              ) : items.map(i => (
                <tr key={i.id}>
                  <td style={{ fontFamily: 'monospace', fontSize: 11, color: '#1C4ED8' }}>{i.staff_number}</td>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{i.staff_name}</td>
                  <td style={{ fontSize: 12, color: 'var(--muted)' }}>{i.position}</td>
                  <td>K {parseFloat(i.basic_salary).toLocaleString()}</td>
                  <td>{parseFloat(i.allowances) > 0 ? `K ${parseFloat(i.allowances).toLocaleString()}` : '—'}</td>
                  <td style={{ fontWeight: 600 }}>K {parseFloat(i.gross_salary).toLocaleString()}</td>
                  <td style={{ color: 'var(--amber)' }}>K {parseFloat(i.napsa_employee).toLocaleString()}</td>
                  <td style={{ color: 'var(--red)' }}>K {parseFloat(i.paye_tax).toLocaleString()}</td>
                  <td style={{ fontWeight: 700, color: 'var(--green)' }}>K {parseFloat(i.net_salary).toLocaleString()}</td>
                  <td><button className="btn btn-ghost btn-sm" onClick={() => handlePayslip(i)}><Eye size={13} strokeWidth={2} /> Preview</button></td>
                </tr>
              ))}
            </tbody>
            {items.length > 0 && (
              <tfoot>
                <tr style={{ background: '#F8FAFC' }}>
                  <td colSpan={5} style={{ fontWeight: 700, color: 'var(--ink)', padding: '12px 14px' }}>TOTALS</td>
                  <td style={{ fontWeight: 700 }}>K {totals.gross.toLocaleString()}</td>
                  <td style={{ fontWeight: 700, color: 'var(--amber)' }}>K {totals.napsa.toLocaleString()}</td>
                  <td style={{ fontWeight: 700, color: 'var(--red)' }}>K {totals.paye.toLocaleString()}</td>
                  <td style={{ fontWeight: 700, color: 'var(--green)' }}>K {totals.net.toLocaleString()}</td>
                  <td></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  )
}
