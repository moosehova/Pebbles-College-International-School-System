import { useState, useEffect } from 'react'
import api from '../../utils/api'

const firstOfYear = () => `${new Date().getFullYear()}-01-01`
const today = () => new Date().toISOString().split('T')[0]

export default function IncomeExpenditure() {
  const [start, setStart] = useState(firstOfYear())
  const [end, setEnd] = useState(today())
  const [report, setReport] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    api.get('/accounts/income-expenditure', { params: { start, end } }).then(r => setReport(r.data)).catch(() => setReport(null)).finally(() => setLoading(false))
  }, [start, end])

  const fmtK = n => `K ${parseFloat(n || 0).toLocaleString()}`

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div><h1 className="page-title">Income & Expenditure</h1><p className="page-subtitle">Financial performance for a period</p></div>
        <div className="flex gap-2 items-center">
          <input className="form-control" type="date" value={start} onChange={e => setStart(e.target.value)} />
          <span className="text-muted">to</span>
          <input className="form-control" type="date" value={end} onChange={e => setEnd(e.target.value)} />
        </div>
      </div>

      {loading || !report ? (
        <div className="loading">Loading...</div>
      ) : (
        <>
          <div className="stat-grid">
            <div className="stat-card"><div className="stat-label">Total Income</div><div className="stat-value" style={{ color: 'var(--green)' }}>{fmtK(report.income.total)}</div></div>
            <div className="stat-card"><div className="stat-label">Total Expenditure</div><div className="stat-value" style={{ color: 'var(--red)' }}>{fmtK(report.expenditure.total)}</div></div>
            <div className="stat-card"><div className="stat-label">Payroll Cost</div><div className="stat-value">{fmtK(report.expenditure.payroll)}</div></div>
            <div className="stat-card"><div className="stat-label">Net Position</div><div className="stat-value" style={{ color: report.net >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmtK(report.net)}</div></div>
          </div>

          <div className="grid-2">
            <div className="card mb-4">
              <div className="card-header"><span className="card-title">Income by Type</span></div>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Fee Type</th><th>Amount</th></tr></thead>
                  <tbody>
                    {report.income.by_type.length === 0 ? (
                      <tr><td colSpan={2} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No income in this period</td></tr>
                    ) : report.income.by_type.map(r => (
                      <tr key={r.fee_type}><td style={{ fontWeight: 600 }}>{r.fee_type}</td><td style={{ fontWeight: 700, color: 'var(--green)' }}>{fmtK(r.total)}</td></tr>
                    ))}
                  </tbody>
                  <tfoot><tr style={{ background: '#F8FAFC' }}><td style={{ fontWeight: 700, padding: '10px 14px' }}>Total</td><td style={{ fontWeight: 700 }}>{fmtK(report.income.total)}</td></tr></tfoot>
                </table>
              </div>
            </div>

            <div className="card mb-4">
              <div className="card-header"><span className="card-title">Expenditure by Category</span></div>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Category</th><th>Amount</th></tr></thead>
                  <tbody>
                    {report.expenditure.by_category.length === 0 && report.expenditure.payroll === 0 ? (
                      <tr><td colSpan={2} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No expenditure in this period</td></tr>
                    ) : (
                      <>
                        {report.expenditure.by_category.map(r => (
                          <tr key={r.category}><td style={{ fontWeight: 600 }}>{r.category}</td><td style={{ fontWeight: 700, color: 'var(--red)' }}>{fmtK(r.total)}</td></tr>
                        ))}
                        {report.expenditure.payroll > 0 && (
                          <tr><td style={{ fontWeight: 600 }}>Payroll (Net Salaries)</td><td style={{ fontWeight: 700, color: 'var(--red)' }}>{fmtK(report.expenditure.payroll)}</td></tr>
                        )}
                      </>
                    )}
                  </tbody>
                  <tfoot><tr style={{ background: '#F8FAFC' }}><td style={{ fontWeight: 700, padding: '10px 14px' }}>Total</td><td style={{ fontWeight: 700 }}>{fmtK(report.expenditure.total)}</td></tr></tfoot>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
