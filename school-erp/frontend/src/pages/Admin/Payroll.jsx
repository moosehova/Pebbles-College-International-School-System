import { useState, useEffect, useMemo } from 'react'
import {
  Info, Eye, CheckCircle2, Settings2, FileDown, FileText, AlertTriangle,
  Save, Lock, Calculator, Wallet, ReceiptText, RotateCcw, X,
} from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { usePdfPreview } from '../../context/PdfPreviewContext'
import { usePermissions } from '../../context/PermissionsContext'
import ConfirmDialog from '../../components/Shared/ConfirmDialog'

const MONTH_NAMES = ['','January','February','March','April','May','June','July','August','September','October','November','December']
const MONTH_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
const VARIABLE_FIELDS = [
  { key: 'bonus', label: 'Bonus' },
  { key: 'overtime', label: 'Overtime' },
  { key: 'commission', label: 'Commission' },
  { key: 'leave_pay', label: 'Leave pay' },
  { key: 'fees', label: 'Employment fees' },
  { key: 'other_taxable_emoluments', label: 'Other taxable' },
  { key: 'gratuity', label: 'Gratuity paid' },
]
const amount = value => Number.parseFloat(value || 0) || 0
const isTrueFlag = value => value === true || value === 'true'

export default function Payroll() {
  const { previewPdf } = usePdfPreview()
  const { canFinance } = usePermissions()
  const canViewPayroll = canFinance('payroll.view')
  const canManagePayroll = canFinance('payroll.manage')

  const [items, setItems] = useState([])
  const [run, setRun] = useState(null)
  const [variableRows, setVariableRows] = useState([])
  const [variableDirty, setVariableDirty] = useState(false)
  const [earningsReason, setEarningsReason] = useState('')
  const [loading, setLoading] = useState(false)
  const [loadingItems, setLoadingItems] = useState(true)
  const [savingEarnings, setSavingEarnings] = useState(false)
  const [variableError, setVariableError] = useState('')
  const [month, setMonth] = useState(new Date().getMonth() + 1)
  const [year, setYear] = useState(new Date().getFullYear())
  const [showRates, setShowRates] = useState(false)
  const [statConfig, setStatConfig] = useState(null)
  const [savingRates, setSavingRates] = useState(false)
  const [exportingPdf, setExportingPdf] = useState(false)
  const [exportingCsv, setExportingCsv] = useState(false)
  const [showPaidModal, setShowPaidModal] = useState(false)
  const [showNapsaExportModal, setShowNapsaExportModal] = useState(false)
  const [napsaSummary, setNapsaSummary] = useState(null)
  const [loadingNapsaSummary, setLoadingNapsaSummary] = useState(false)
  const [exportingNapsaMode, setExportingNapsaMode] = useState('')
  const [reverseConfirm, setReverseConfirm] = useState(false)
  const [reversing, setReversing] = useState(false)

  const periodLabel = `${MONTH_NAMES[month]} ${year}`
  const periodProcessed = run?.status === 'processed'

  const loadStatConfig = async currentYear => {
    try {
      const res = await api.get('/payroll/statutory-config', { params: { year: currentYear } })
      setStatConfig(res.data)
    } catch {
      setStatConfig(null)
    }
  }

  useEffect(() => { loadStatConfig(year) }, [year])

  const loadForPeriod = async (currentMonth, currentYear) => {
    setLoadingItems(true)
    setVariableError('')
    try {
      const [runsRes, earningsRes] = await Promise.all([
        api.get('/payroll'),
        api.get('/payroll/variable-earnings', { params: { month: currentMonth, year: currentYear } }),
      ])
      const found = runsRes.data.find(pr => Number(pr.month) === Number(currentMonth) && Number(pr.year) === Number(currentYear))
      setRun(found || null)
      setVariableRows(earningsRes.data.map(row => ({
        ...row,
        bonus: String(amount(row.bonus)),
        overtime: String(amount(row.overtime)),
        commission: String(amount(row.commission)),
        leave_pay: String(amount(row.leave_pay)),
        fees: String(amount(row.fees)),
        other_taxable_emoluments: String(amount(row.other_taxable_emoluments)),
        gratuity: String(amount(row.gratuity)),
        gratuity_accrual: String(amount(row.gratuity_accrual)),
        contract_units: String(amount(row.contract_units)),
        contract_unit_rate: String(amount(row.contract_unit_rate || row.contract_default_unit_rate)),
        contract_unit_label: row.contract_unit_label || 'session',
        custom_deduction: String(amount(row.custom_deduction)),
        contract_fee_amount: String(amount(row.contract_fee_amount || row.contract_default_fee_amount)),
        contract_hours: String(amount(row.contract_hours)),
        contract_hourly_rate: String(amount(row.contract_hourly_rate || row.contract_default_hourly_rate)),
        contract_reimbursements: String(amount(row.contract_reimbursements)),
        stipend_amount: String(amount(row.stipend_amount || row.contract_default_fee_amount)),
        contract_type: row.contract_type || 'PERMANENT',
        salary_structure_code: row.salary_structure_code || 'STANDARD_EMPLOYEE',
        fee_basis: row.fee_basis || 'FLAT',
        wht_rate: amount(row.wht_rate),
        wht_category: row.wht_category || 'NONE',
        paye_enabled: row.paye_enabled !== false,
        napsa_enabled: row.napsa_enabled !== false,
        nhima_enabled: row.nhima_enabled !== false,
        wht_tax_point_date: row.wht_tax_point_date || '',
      })))
      setVariableDirty(false)
      setEarningsReason('')
      if (found) {
        const itemsRes = await api.get(`/payroll/${found.id}/items`)
        setItems(itemsRes.data)
      } else {
        setItems([])
      }
    } catch (err) {
      setRun(null)
      setItems([])
      setVariableRows([])
      setVariableError(err.response?.data?.error || 'Unable to load this payroll period. Check the payroll database migration and your access.')
    } finally {
      setLoadingItems(false)
    }
  }

  useEffect(() => { loadForPeriod(month, year) }, [month, year])

  const variableTotals = useMemo(() => variableRows.reduce((sum, row) => {
    return sum + VARIABLE_FIELDS.reduce((rowSum, field) => rowSum + amount(row[field.key]), 0)
  }, 0), [variableRows])
  const customDeductionTotals = useMemo(() => variableRows.reduce(
    (sum, row) => sum + amount(row.custom_deduction), 0
  ), [variableRows])

  const totals = useMemo(() => items.reduce((acc, item) => {
    const employerNapsa = amount(item.napsa_employer)
    const employerNhima = amount(item.nhima_employer)
    const employerSdl = amount(item.employer_sdl)
    const employerStatutory = amount(item.total_employer_statutory || employerNapsa + employerNhima + employerSdl)
    const gross = amount(item.gross_salary)
    return {
      gross: acc.gross + gross,
      variable: acc.variable + amount(item.variable_earnings_total),
      customDeductions: acc.customDeductions + amount(item.other_deductions),
      withholdingTax: acc.withholdingTax + amount(item.withholding_tax),
      contractors: acc.contractors + (item.contract_type === 'CONTRACTOR' ? 1 : 0),
      stipends: acc.stipends + (item.contract_type === 'STIPEND' ? 1 : 0),
      napsa: acc.napsa + amount(item.napsa_employee),
      nhima: acc.nhima + amount(item.nhima_employee),
      napsaEmployer: acc.napsaEmployer + employerNapsa,
      nhimaEmployer: acc.nhimaEmployer + employerNhima,
      paye: acc.paye + amount(item.paye_tax),
      loans: acc.loans + amount(item.loan_deduction),
      net: acc.net + amount(item.net_salary),
      employerSdl: acc.employerSdl + employerSdl,
      employerStatutory: acc.employerStatutory + employerStatutory,
      employerCost: acc.employerCost + amount(item.total_cost_to_company || gross + employerStatutory),
    }
  }, { gross: 0, variable: 0, customDeductions: 0, withholdingTax: 0, contractors: 0, stipends: 0, napsa: 0, nhima: 0, napsaEmployer: 0, nhimaEmployer: 0, paye: 0, loans: 0, net: 0, employerSdl: 0, employerStatutory: 0, employerCost: 0 }), [items])

  const insufficientCount = items.filter(item => isTrueFlag(item.insufficient_pay)).length
  const fmtK = value => `K ${amount(value).toLocaleString('en-ZM', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

  const updateVariableField = (staffId, field, value) => {
    setVariableRows(current => current.map(row =>
      row.staff_id === staffId ? { ...row, [field]: value } : row
    ))
    setVariableDirty(true)
  }

  const rowVariableTotal = row => VARIABLE_FIELDS.reduce((sum, field) => sum + amount(row[field.key]), 0)
  const rowProrationFactor = row => row.contract_type === 'CONTRACTOR' ? 1 : amount(row.factor || 1)
  const rowFixedGross = row => (
    amount(row.basic_salary) + amount(row.housing_allowance) +
    amount(row.transport_allowance) + amount(row.responsibility_allowance) +
    amount(row.lunch_allowance) + amount(row.children_bus_care_allowance)
  ) * rowProrationFactor(row)
  const rowContractFee = row => row.fee_basis === 'HOURLY'
    ? amount(row.contract_hours) * amount(row.contract_hourly_rate)
    : row.fee_basis === 'UNIT'
      ? amount(row.contract_units) * amount(row.contract_unit_rate)
      : amount(row.contract_fee_amount)
  const rowEstimatedGross = row => row.contract_type === 'CONTRACTOR'
    ? rowContractFee(row) + amount(row.contract_reimbursements)
    : row.contract_type === 'STIPEND'
      ? amount(row.stipend_amount) * rowProrationFactor(row)
      : rowFixedGross(row) + rowVariableTotal(row)
  const rowEstimatedWht = row => row.contract_type === 'CONTRACTOR'
    ? rowContractFee(row) * amount(row.wht_rate)
    : 0

  const handleSaveVariableEarnings = async () => {
    if (!canManagePayroll || periodProcessed || savingEarnings) return false
    if (!variableDirty) {
      toast('No unsaved earnings changes.')
      return true
    }
    if (earningsReason.trim().length < 5) {
      toast.error('Please enter a reason for this payroll update.')
      return false
    }

    setSavingEarnings(true)
    try {
      const payload = {
        month,
        year,
        reason: earningsReason.trim(),
        entries: variableRows.map(row => ({
          staff_id: row.staff_id,
          ...Object.fromEntries(VARIABLE_FIELDS.map(field => [field.key, amount(row[field.key])])),
          custom_deduction: amount(row.custom_deduction),
          contract_fee_amount: amount(row.contract_fee_amount),
          contract_hours: amount(row.contract_hours),
          contract_hourly_rate: amount(row.contract_hourly_rate),
          contract_units: amount(row.contract_units),
          contract_unit_rate: amount(row.contract_unit_rate),
          gratuity_accrual: amount(row.gratuity_accrual),
          contract_reimbursements: amount(row.contract_reimbursements),
          stipend_amount: amount(row.stipend_amount),
          wht_tax_point_date: row.wht_tax_point_date || '',
          notes: row.notes || '',
        })),
      }
      const res = await api.put('/payroll/variable-earnings', payload)
      setVariableDirty(false)
      setEarningsReason('')
      if (res.data.requires_recalculation) setItems([])
      toast.success(res.data.requires_recalculation
        ? 'Earnings saved. Recalculate payroll before approval.'
        : `Saved earnings for ${res.data.saved} employees.`)
      return true
    } catch (err) {
      toast.error(err.response?.data?.error || 'Unable to save variable earnings.')
      return false
    } finally {
      setSavingEarnings(false)
    }
  }

  const updateBand = (idx, field, value) => {
    const bands = statConfig.paye_bands.map((band, index) =>
      index === idx ? { ...band, [field]: value === '' ? null : parseFloat(value) } : band
    )
    setStatConfig({ ...statConfig, paye_bands: bands })
  }

  const handleSaveRates = async event => {
    event.preventDefault()
    setSavingRates(true)
    try {
      const res = await api.put('/payroll/statutory-config', {
        taxYear: year,
        napsa_rate: statConfig.napsa_rate,
        napsa_earnings_ceiling: statConfig.napsa_earnings_ceiling,
        nhima_rate: statConfig.nhima_rate,
        nhima_basis: statConfig.nhima_basis,
        sdl_rate: statConfig.sdl_rate,
        paye_bands: statConfig.paye_bands,
        effective_from: statConfig.effective_from || `${year}-01-01`,
        is_provisional: Boolean(statConfig.is_provisional),
        notes: statConfig.notes,
      })
      setStatConfig(res.data)
      toast.success('Statutory rates saved')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to save rates')
    } finally {
      setSavingRates(false)
    }
  }

  const handleGenerate = async () => {
    if (!canManagePayroll || periodProcessed || loading) return
    if (variableDirty) {
      const saved = await handleSaveVariableEarnings()
      if (!saved) return
    }
    setLoading(true)
    try {
      const res = await api.post('/payroll/generate', { month, year })
      setRun(res.data.run)
      setItems(res.data.items)
      toast.success('Payroll calculated using full gross chargeable emoluments.')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to generate payroll')
    } finally {
      setLoading(false)
    }
  }

  const handleApprove = async () => {
    if (!run || !canManagePayroll || run.status === 'processed' || variableDirty || items.length === 0) {
      if (variableDirty || items.length === 0) toast.error('Recalculate payroll after saving earnings before approval.')
      return
    }
    try {
      const res = await api.put(`/payroll/${run.id}/approve`)
      setRun(res.data)
      toast.success('Payroll approved and payslips sent')
      loadForPeriod(month, year)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to approve payroll')
    }
  }

  const handlePayslip = item => previewPdf(
    `/payroll/items/${item.id}/payslip.pdf`,
    `payslip-${item.staff_number}-${month}-${year}.pdf`
  )

  const downloadBlob = (blob, filename) => {
    const url = window.URL.createObjectURL(new Blob([blob]))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.URL.revokeObjectURL(url)
  }

  const handleRegisterPdf = async () => {
    if (!run) return
    setExportingPdf(true)
    try {
      const res = await api.get(`/payroll/${run.id}/register.pdf`, { responseType: 'blob' })
      downloadBlob(res.data, `payroll-register-${year}-${String(month).padStart(2, '0')}.pdf`)
    } catch {
      toast.error('Failed to generate register PDF')
    } finally {
      setExportingPdf(false)
    }
  }

  const handleRegisterCsv = async () => {
    if (!run) return
    setExportingCsv(true)
    try {
      const res = await api.get(`/payroll/${run.id}/register.csv`, { responseType: 'blob' })
      downloadBlob(res.data, `payroll-register-${year}-${String(month).padStart(2, '0')}.csv`)
    } catch {
      toast.error('Failed to generate register CSV')
    } finally {
      setExportingCsv(false)
    }
  }

  const handleDownloadExport = async (path, filename) => {
    if (!run || run.status !== 'processed') return
    try {
      const response = await api.get(`/payroll/${run.id}/${path}`, { responseType: 'blob' })
      downloadBlob(response.data, filename)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Unable to download this payroll export.')
    }
  }

  const handleOpenNapsaExport = async () => {
    if (!run || run.status !== 'processed') return
    setShowNapsaExportModal(true)
    setLoadingNapsaSummary(true)
    try {
      const response = await api.get(`/payroll/${run.id}/returns/napsa/summary`)
      setNapsaSummary(response.data)
    } catch (err) {
      setShowNapsaExportModal(false)
      toast.error(err.response?.data?.error || 'Unable to load NAPSA registration counts.')
    } finally {
      setLoadingNapsaSummary(false)
    }
  }

  const handleNapsaDownload = async mode => {
    if (!run || run.status !== 'processed' || exportingNapsaMode) return
    setExportingNapsaMode(mode)
    try {
      const response = await api.get(`/payroll/${run.id}/returns/napsa.csv`, { params: { mode }, responseType: 'blob' })
      const suffix = mode === 'all' ? '-internal-review' : ''
      downloadBlob(response.data, `napsa-return${suffix}-${year}-${String(month).padStart(2, '0')}.csv`)
      setShowNapsaExportModal(false)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Unable to download the NAPSA export.')
    } finally {
      setExportingNapsaMode('')
    }
  }
  const handleMarkPaymentBatchPaid = async () => {
    if (!run || !canManagePayroll || run.payment_batch_status !== 'APPROVED') return
    try {
      const response = await api.put(`/payroll/${run.id}/payment-batch/paid`)
      setRun(current => ({
        ...current,
        payment_batch_status: response.data.status,
        payment_batch_paid_at: response.data.paid_at,
      }))
      toast.success('Bank payment batch marked as paid.')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Unable to update payment batch status.')
    }
  }

  const handleReverse = async () => {
    if (!run || !canManagePayroll) return
    setReverseConfirm(false)
    setReversing(true)
    try {
      await api.post(`/payroll/${run.id}/reverse`)
      toast.success('Payroll reversed and unlocked for editing.')
      loadForPeriod(month, year)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to reverse payroll.')
    } finally {
      setReversing(false)
    }
  }

  if (!canViewPayroll) {
    return (
      <main className="payroll-page">
        <div className="alert alert-warn">Your account does not have permission to view payroll records.</div>
      </main>
    )
  }

  return (
    <main className="payroll-page">
      <header className="page-header payroll-page-header">
        <div>
          <h1 className="page-title">Payroll Management</h1>
          <p className="page-subtitle">Monthly earnings, statutory deductions and payslips</p>
        </div>
        <div className="payroll-period-controls">
          <label>
            <span>Payroll month</span>
            <select className="form-control" value={month} onChange={event => setMonth(parseInt(event.target.value, 10))}>
              {MONTH_SHORT.map((label, index) => <option key={label} value={index + 1}>{label}</option>)}
            </select>
          </label>
          <label>
            <span>Year</span>
            <select className="form-control" value={year} onChange={event => setYear(parseInt(event.target.value, 10))}>
              {[2025, 2026, 2027, 2028].map(value => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <button className="btn btn-secondary payroll-rates-button" onClick={() => setShowRates(value => !value)}>
            <Settings2 size={16} /> Rates
          </button>
          {canManagePayroll && (
            <button className="btn btn-primary payroll-run-button" onClick={handleGenerate} disabled={loading || savingEarnings || loadingItems || periodProcessed || !variableRows.length}>
              <Calculator size={16} /> {loading ? 'Calculating…' : run ? 'Recalculate payroll' : 'Calculate payroll'}
            </button>
          )}
        </div>
      </header>

      {variableError && <div className="alert alert-warn"><AlertTriangle size={16}/><span>{variableError}</span></div>}

      {showRates && statConfig && (
        <section className="card mb-4">
          <div className="card-header">
            <span className="card-title">Statutory rates · {year}</span>
            <button className="btn btn-ghost btn-sm" onClick={() => setShowRates(false)}>Close</button>
          </div>
          <div className="card-body">
            {statConfig.isFallback && (
              <div className="alert alert-info mb-4">
                <Info size={16} />
                <span>No saved rates for {year}. Review the year-specific defaults and save the approved rates for this tax year.</span>
              </div>
            )}
            {statConfig.is_provisional && (
              <div className="alert alert-warn mb-4">
                <AlertTriangle size={16} />
                <span>Provisional {year} configuration. The NAPSA earnings ceiling and NHIMA basis must be reviewed when the final statutory notices are issued.</span>
              </div>
            )}
            <div className="alert alert-info">
              PAYE is calculated on full chargeable gross emoluments. NAPSA, NHIMA and other employee deductions are not subtracted from the PAYE tax base.
            </div>
            <form onSubmit={handleSaveRates}>
              <div className="payroll-rates-grid">
                <label className="payroll-rate-field"><span>NAPSA rate</span><input className="form-control" type="number" min="0" max="1" step="0.0001" value={statConfig.napsa_rate} onChange={event => setStatConfig({ ...statConfig, napsa_rate: event.target.value })}/></label>
                <label className="payroll-rate-field"><span>NAPSA monthly earnings ceiling (K)</span><input className="form-control" type="number" min="0" step="0.01" value={statConfig.napsa_earnings_ceiling ?? 37236} onChange={event => setStatConfig({ ...statConfig, napsa_earnings_ceiling: event.target.value })}/></label>
                <label className="payroll-rate-field"><span>NHIMA rate</span><input className="form-control" type="number" min="0" max="1" step="0.0001" value={statConfig.nhima_rate ?? 0.01} onChange={event => setStatConfig({ ...statConfig, nhima_rate: event.target.value })}/></label>
                <label className="payroll-rate-field"><span>NHIMA calculation basis</span><select className="form-control" value={statConfig.nhima_basis || (year >= 2027 ? 'GROSS' : 'BASIC')} onChange={event => setStatConfig({ ...statConfig, nhima_basis: event.target.value })}><option value="BASIC">Basic salary</option><option value="GROSS">Gross emoluments</option></select></label>
                <label className="payroll-rate-field"><span>SDL employer rate</span><input className="form-control" type="number" min="0" max="1" step="0.0001" value={statConfig.sdl_rate ?? 0.005} onChange={event => setStatConfig({ ...statConfig, sdl_rate: event.target.value })}/></label>
              </div>
              <h3 className="payroll-section-label">PAYE bands · applied progressively to gross chargeable emoluments</h3>
              <div className="payroll-band-list">
                {(statConfig.paye_bands || []).map((band, index) => (
                  <div className="payroll-band-row" key={index}>
                    <label><span>Upper limit (K)</span><input className="form-control" type="number" min="0" placeholder="No upper limit" value={band.upTo ?? ''} onChange={event => updateBand(index, 'upTo', event.target.value)}/></label>
                    <label><span>Rate (%)</span><input className="form-control" type="number" min="0" max="100" step="0.01" value={amount(band.rate) * 100} onChange={event => updateBand(index, 'rate', event.target.value === '' ? '' : Number(event.target.value) / 100)}/></label>
                  </div>
                ))}
              </div>
              <label className="payroll-rate-field"><span>Notes</span><textarea className="form-control" rows={2} value={statConfig.notes || ''} onChange={event => setStatConfig({ ...statConfig, notes: event.target.value })}/></label>
              <button type="submit" className="btn btn-primary" disabled={savingRates}>{savingRates ? 'Saving rates…' : 'Save statutory rates'}</button>
            </form>
          </div>
        </section>
      )}

      <section className="payroll-summary-grid">
        <div className="stat-card"><div className="stat-label">Gross chargeable pay</div><div className="stat-value">{fmtK(totals.gross)}</div></div>
        <div className="stat-card"><div className="stat-label">Variable emoluments</div><div className="stat-value">{fmtK(totals.variable)}</div></div>
        <div className="stat-card"><div className="stat-label">NAPSA employee</div><div className="stat-value">{fmtK(totals.napsa)}</div></div>
        <div className="stat-card"><div className="stat-label">NHIMA employee</div><div className="stat-value">{fmtK(totals.nhima)}</div></div>
        <div className="stat-card"><div className="stat-label">NAPSA employer</div><div className="stat-value">{fmtK(totals.napsaEmployer)}</div></div>
        <div className="stat-card"><div className="stat-label">NHIMA employer</div><div className="stat-value">{fmtK(totals.nhimaEmployer)}</div></div>
        <div className="stat-card"><div className="stat-label">PAYE</div><div className="stat-value">{fmtK(totals.paye)}</div></div>
        <div className="stat-card"><div className="stat-label">Loan repayments</div><div className="stat-value">{fmtK(totals.loans)}</div></div>
        <div className="stat-card"><div className="stat-label">Custom deductions</div><div className="stat-value">{fmtK(totals.customDeductions)}</div></div>
        <div className="stat-card"><div className="stat-label">Contractor WHT</div><div className="stat-value">{fmtK(totals.withholdingTax)}</div></div>
        <div className="stat-card"><div className="stat-label">Contractors / stipends</div><div className="stat-value">{totals.contractors} / {totals.stipends}</div></div>
        <div className="stat-card"><div className="stat-label">SDL employer</div><div className="stat-value">{fmtK(totals.employerSdl)}</div></div>
        <div className="stat-card"><div className="stat-label">Employer statutory</div><div className="stat-value">{fmtK(totals.employerStatutory)}</div></div>
        <div className="stat-card"><div className="stat-label">Employer cost (CTC)</div><div className="stat-value">{fmtK(totals.employerCost)}</div></div>
        <div className="stat-card payroll-net-summary"><div className="stat-label">Total net pay</div><div className="stat-value">{fmtK(totals.net)}</div></div>
      </section>

      {insufficientCount > 0 && (
        <div className="alert alert-warn mb-4">
          <AlertTriangle size={16} />
          <span>{insufficientCount} employee(s) have insufficient net pay for the full loan repayment. Review before approving.</span>
        </div>
      )}

      {run && (
        <div className={`alert ${periodProcessed ? 'alert-success' : 'alert-info'} mb-4`}>
          <Info size={16} />
          <span>Payroll for {periodLabel} is {periodProcessed ? 'approved and locked.' : 'a draft. Save any earnings changes, recalculate, then approve.'}</span>
        </div>
      )}

      <section className="card payroll-earnings-panel mb-4">
        <div className="card-header payroll-panel-header">
          <div>
            <div className="card-title">Payroll earnings & deductions</div>
            <p className="payroll-card-description">Enter period-specific taxable earnings and custom deductions. Earnings are included in gross before PAYE; custom deductions reduce net pay after statutory deductions.</p>
          </div>
          <span className={`badge ${periodProcessed ? 'badge-gray' : 'badge-blue'}`}>{periodProcessed ? 'Period locked' : periodLabel}</span>
        </div>
        <div className="card-body">
          {periodProcessed && (
            <div className="alert alert-warn"><Lock size={16}/><span>This payroll period is approved. Earnings are read-only. Reverse the run before making a correction.</span></div>
          )}
          {loadingItems ? (
            <div className="loading">Loading employee earnings…</div>
          ) : variableRows.length === 0 ? (
            <div className="empty">
              <Wallet size={28}/>
              <div className="empty-title">No employees eligible for this payroll period</div>
              <p>Add active staff profiles before preparing payroll.</p>
            </div>
          ) : (
            <>
              <div className="payroll-earnings-intro">
                <div>
                  <strong>{variableRows.length} employees</strong>
                  <span> · Variable earnings: {fmtK(variableTotals)} · Custom deductions: {fmtK(customDeductionTotals)}</span>
                </div>
                {variableDirty && <span className="badge badge-amber">Unsaved changes</span>}
              </div>
              <div className="payroll-employee-earnings-grid">
                {variableRows.map(row => {
                  const fixedGross = rowFixedGross(row)
                  const variableTotal = rowVariableTotal(row)
                  const finalEndDate = [row.last_working_date, row.contract_end_date, row.contract_effective_to]
                    .filter(Boolean).map(value => String(value).slice(0, 10)).sort()[0]
                  const isFinalPeriod = Boolean(finalEndDate && finalEndDate.slice(0, 7) === `${year}-${String(month).padStart(2,'0')}`)
                  return (
                    <article className="payroll-employee-earnings-card" key={row.staff_id}>
                      <header className="payroll-employee-card-header">
                        <div>
                          <strong>{row.first_name} {row.last_name}</strong>
                          <span>{row.staff_number || 'No staff number'}{row.position ? ` · ${row.position}` : ''}</span>
                          <span className="badge badge-gray">{row.contract_type === 'CONTRACTOR' ? 'Independent contractor' : row.contract_type === 'STIPEND' ? 'Stipend' : row.contract_type === 'FIXED_TERM' ? 'Fixed-term employee' : 'Permanent employee'}</span>
                          {row.paidDays < row.periodDays && <span className="badge badge-amber">Prorated · {row.paidDays}/{row.periodDays} days</span>}
                          {isFinalPeriod && <span className="badge badge-red">Final payroll</span>}
                        </div>
                        <div className="payroll-fixed-pay">
                          <small>Fixed gross</small>
                          <strong>{fmtK(fixedGross)}</strong>
                        </div>
                      </header>
                      {isFinalPeriod && (
                        <div className="payroll-final-settlement-note">
                          Final payroll period. Review leave pay, gratuity, outstanding earnings and authorised deductions before calculating.
                        </div>
                      )}
                      <div className="payroll-earning-fields">
                        {row.contract_type === 'CONTRACTOR' ? (
                          <>
                            {row.fee_basis === 'HOURLY' ? (
                              <>
                                <label className="payroll-earning-field"><span>Contract hours</span><input className="form-control" type="number" min="0" step="0.01" value={row.contract_hours} disabled={!canManagePayroll || periodProcessed} onChange={event => updateVariableField(row.staff_id, 'contract_hours', event.target.value)} /></label>
                                <label className="payroll-earning-field"><span>Hourly rate (K)</span><div className="payroll-amount-input"><b>K</b><input type="number" min="0" step="0.01" value={row.contract_hourly_rate} disabled={!canManagePayroll || periodProcessed} onChange={event => updateVariableField(row.staff_id, 'contract_hourly_rate', event.target.value)} /></div></label>
                              </>
                            ) : row.fee_basis === 'UNIT' ? (
                              <>
                                <label className="payroll-earning-field"><span>{row.contract_unit_label || 'Unit'} quantity</span><input className="form-control" type="number" min="0" step="0.01" value={row.contract_units} disabled={!canManagePayroll || periodProcessed} onChange={event => updateVariableField(row.staff_id, 'contract_units', event.target.value)} /></label>
                                <label className="payroll-earning-field"><span>Rate per {row.contract_unit_label || 'unit'} (K)</span><div className="payroll-amount-input"><b>K</b><input type="number" min="0" step="0.01" value={row.contract_unit_rate} disabled={!canManagePayroll || periodProcessed} onChange={event => updateVariableField(row.staff_id, 'contract_unit_rate', event.target.value)} /></div></label>
                              </>
                            ) : (
                              <label className="payroll-earning-field"><span>Flat contract fee (K)</span><div className="payroll-amount-input"><b>K</b><input type="number" min="0" step="0.01" value={row.contract_fee_amount} disabled={!canManagePayroll || periodProcessed} onChange={event => updateVariableField(row.staff_id, 'contract_fee_amount', event.target.value)} /></div></label>
                            )}
                            <label className="payroll-earning-field"><span>Agreed reimbursements (K)</span><div className="payroll-amount-input"><b>K</b><input type="number" min="0" step="0.01" value={row.contract_reimbursements} disabled={!canManagePayroll || periodProcessed} onChange={event => updateVariableField(row.staff_id, 'contract_reimbursements', event.target.value)} /></div></label>
                            <div className="payroll-earning-field"><span>Withholding tax ({Math.round(amount(row.wht_rate)*100)}%)</span><strong>{fmtK(rowEstimatedWht(row))}</strong></div>
                            {amount(row.wht_rate) > 0 && (
                              <label className="payroll-earning-field">
                                <span>WHT tax point date</span>
                                <input className="form-control" type="date" value={row.wht_tax_point_date || ''} disabled={!canManagePayroll || periodProcessed} onChange={event => updateVariableField(row.staff_id, 'wht_tax_point_date', event.target.value)} />
                                <small>Earliest of payment, accrual or when the fee becomes due.</small>
                              </label>
                            )}
                          </>
                        ) : row.contract_type === 'STIPEND' ? (
                          <label className="payroll-earning-field"><span>Stipend amount (K)</span><div className="payroll-amount-input"><b>K</b><input type="number" min="0" step="0.01" value={row.stipend_amount} disabled={!canManagePayroll || periodProcessed} onChange={event => updateVariableField(row.staff_id, 'stipend_amount', event.target.value)} /></div></label>
                        ) : VARIABLE_FIELDS.map(field => (
                          <label className="payroll-earning-field" key={field.key}>
                            <span>{field.label}</span>
                            <div className="payroll-amount-input">
                              <b>K</b>
                              <input
                                aria-label={`${field.label} for ${row.first_name} ${row.last_name}`}
                                inputMode="decimal"
                                type="number"
                                min="0"
                                step="0.01"
                                value={row[field.key]}
                                disabled={!canManagePayroll || periodProcessed}
                                onChange={event => updateVariableField(row.staff_id, field.key, event.target.value)}
                              />
                            </div>
                          </label>
                        ))}
                        { !['CONTRACTOR','STIPEND'].includes(row.contract_type) && (
                          <label className="payroll-earning-field">
                            <span>Employer gratuity accrual (not deducted from net pay)</span>
                            <div className="payroll-amount-input"><b>K</b><input type="number" min="0" step="0.01" value={row.gratuity_accrual} disabled={!canManagePayroll || periodProcessed} onChange={event => updateVariableField(row.staff_id, 'gratuity_accrual', event.target.value)} /></div>
                          </label>
                        )}
                        <label className="payroll-earning-field payroll-custom-deduction-field">
                          <span>Custom deduction</span>
                          <div className="payroll-amount-input">
                            <b>K</b>
                            <input
                              aria-label={`Custom deduction for ${row.first_name} ${row.last_name}`}
                              inputMode="decimal"
                              type="number"
                              min="0"
                              step="0.01"
                              value={row.custom_deduction}
                              disabled={!canManagePayroll || periodProcessed}
                              onChange={event => updateVariableField(row.staff_id, 'custom_deduction', event.target.value)}
                            />
                          </div>
                        </label>
                      </div>
                      <label className="payroll-employee-notes">
                        <span>Optional note</span>
                        <input
                          className="form-control"
                          value={row.notes || ''}
                          maxLength={500}
                          placeholder="Reason/details for this employee"
                          disabled={!canManagePayroll || periodProcessed}
                          onChange={event => updateVariableField(row.staff_id, 'notes', event.target.value)}
                        />
                      </label>
                      <footer className="payroll-employee-card-total">
                        <span>Variable earnings <strong>{fmtK(variableTotal)}</strong></span>
                        <span>Custom deduction <strong>{fmtK(row.custom_deduction)}</strong></span>
                        <span>Estimated payment <strong>{fmtK(rowEstimatedGross(row))}</strong></span>
                      </footer>
                    </article>
                  )
                })}
              </div>
              {canManagePayroll && !periodProcessed && (
                <div className="payroll-save-earnings">
                  <label className="payroll-reason-field">
                    <span>Reason for payroll changes <em>Required for audit</em></span>
                    <input
                      className="form-control"
                      value={earningsReason}
                      minLength={5}
                      placeholder="e.g. November overtime and bonus schedule approved by Finance"
                      onChange={event => setEarningsReason(event.target.value)}
                    />
                  </label>
                  <div className="payroll-save-actions">
                    <span>{variableDirty ? 'Save changes before approval.' : 'Changes are saved for this payroll period.'}</span>
                    <button className="btn btn-secondary" onClick={handleSaveVariableEarnings} disabled={!variableDirty || savingEarnings || earningsReason.trim().length < 5}>
                      <Save size={16}/>{savingEarnings ? 'Saving…' : 'Save earnings & deductions'}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </section>

      <section className="card payroll-results-panel">
        <div className="card-header payroll-results-header">
          <div>
            <div className="card-title">Payroll calculation</div>
            <p className="payroll-card-description">{items.length} employee payslip(s) · {periodLabel}</p>
          </div>
          <div className="payroll-result-actions">
            {run && (
              <>
                <button className="btn btn-ghost btn-sm" onClick={handleRegisterPdf} disabled={exportingPdf}><FileText size={15}/>{exportingPdf ? 'Preparing…' : 'PDF'}</button>
                <button className="btn btn-ghost btn-sm" onClick={handleRegisterCsv} disabled={exportingCsv}><FileDown size={15}/>{exportingCsv ? 'Preparing…' : 'Register CSV'}</button>
                {run.status === 'processed' && (
                  <>
                    {canManagePayroll && ['APPROVED', 'PAID'].includes(run.payment_batch_status) && (
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={() => handleDownloadExport(
                          'disbursement.pdf',
                          `payroll-disbursement-${year}-${String(month).padStart(2, '0')}.pdf`
                        )}
                      >
                        <FileText size={15}/> Bank Disbursement PDF
                      </button>
                    )}
                    {canManagePayroll && run.payment_batch_status === 'APPROVED' && (
                      <>
                        <button className="btn btn-ghost btn-sm" onClick={() => handleDownloadExport('eft.csv', 'commercial-bank-eft.csv')}><Wallet size={15}/> Bank EFT CSV</button>
                        <button className="btn btn-ghost btn-sm" onClick={() => handleDownloadExport('mobile-money.csv', 'mobile-money-payout.csv')}><Wallet size={15}/> Mobile Money CSV</button>
                      </>
                    )}
                    <button className="btn btn-ghost btn-sm" onClick={() => handleDownloadExport('returns/paye.csv', 'zra-paye-return.csv')}>PAYE</button>
                    <button className="btn btn-ghost btn-sm" onClick={handleOpenNapsaExport}>NAPSA</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => handleDownloadExport('returns/nhima.csv', 'nhima-return.csv')}>NHIMA</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => handleDownloadExport('returns/wht.csv', 'zra-wht-schedule.csv')}>WHT</button>
                    {run.payment_batch_status === 'APPROVED' && canManagePayroll && (
                      <button className="btn btn-secondary btn-sm" onClick={handleMarkPaymentBatchPaid}>Mark payouts paid</button>
                    )}
                    {run.payment_batch_status && (
                      run.payment_batch_status === 'PAID'
                        ? <button
                            className="badge badge-green"
                            onClick={() => setShowPaidModal(true)}
                            style={{ cursor: 'pointer', border: 'none' }}
                            title="View payout details"
                          >
                            Payout batch PAID ↗
                          </button>
                        : <span className={`badge ${run.payment_batch_status === 'APPROVED' ? 'badge-blue' : 'badge-gray'}`}>
                            Payout batch {run.payment_batch_status}
                          </span>
                    )}
                  </>
                )}
              </>
            )}
            {canManagePayroll && periodProcessed && (
              <button
                className="btn btn-secondary btn-sm"
                onClick={() => setReverseConfirm(true)}
                disabled={reversing}
              >
                <RotateCcw size={15}/> {reversing ? 'Reversing…' : 'Reverse payroll'}
              </button>
            )}
            {canManagePayroll && (
              <button className="btn btn-primary btn-sm" onClick={handleApprove} disabled={!run || items.length === 0 || periodProcessed || variableDirty || loading}>
                <CheckCircle2 size={15}/>{periodProcessed ? 'Approved' : 'Approve & send'}
              </button>
            )}
          </div>
        </div>

        {loadingItems ? (
          <div className="loading">Loading payroll calculation…</div>
        ) : items.length === 0 ? (
          <div className="empty">
            <Calculator size={28}/>
            <div className="empty-title">Payroll has not been calculated</div>
            <p>Enter any variable earnings or custom deductions above, save them, then calculate payroll for {periodLabel}.</p>
            {canManagePayroll && <button className="btn btn-primary" onClick={handleGenerate} disabled={loading || !variableRows.length || variableDirty && earningsReason.trim().length < 5}>{loading ? 'Calculating…' : 'Calculate payroll'}</button>}
          </div>
        ) : (
          <>
            <div className="payroll-desktop-table table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Staff</th><th>Basic + fixed</th><th>Variable</th><th>Gross</th>
                    <th>Type</th><th>NAPSA</th><th>NHIMA</th><th>PAYE</th><th>WHT</th><th>Loans</th><th>Custom</th><th>Net pay</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map(item => (
                    <tr key={item.id}>
                      <td>
                        <strong>{item.staff_name}</strong>
                        <small className="payroll-table-sub">{item.staff_number}</small>
                        {item.employment_period_days > 0 && <small className="payroll-table-sub">Eligible days: {item.employment_paid_days}/{item.employment_period_days}</small>}
                        {item.employment_final_period && <span className="badge badge-red">Final payroll</span>}
                        {isTrueFlag(item.insufficient_pay) && <AlertTriangle size={12} color="var(--amber)"/>}
                      </td>
                      <td>{fmtK(amount(item.basic_salary) + amount(item.allowances))}</td>
                      <td>{fmtK(item.variable_earnings_total)}</td>
                      <td><strong>{fmtK(item.gross_salary)}</strong></td>
                      <td>{item.contract_type}</td>
                      <td>{fmtK(item.napsa_employee)}</td><td>{fmtK(item.nhima_employee)}</td>
                      <td>{fmtK(item.paye_tax)}</td><td>{fmtK(item.withholding_tax)}</td><td>{fmtK(item.loan_deduction)}</td><td>{fmtK(item.other_deductions)}</td>
                      <td><strong className="payroll-net-text">{fmtK(item.net_salary)}</strong></td>
                      <td><button className="btn btn-ghost btn-sm" onClick={() => handlePayslip(item)}><Eye size={14}/> Slip</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="payroll-mobile-results">
              {items.map(item => (
                <article className="payroll-result-card" key={item.id}>
                  <header>
                    <div><strong>{item.staff_name}</strong><span>{item.staff_number}</span></div>
                    <div className="payroll-result-status-badges">
                      {item.employment_final_period && <span className="badge badge-red">Final payroll</span>}
                      {isTrueFlag(item.insufficient_pay) && <span className="badge badge-amber"><AlertTriangle size={12}/> Loan shortfall</span>}
                    </div>
                  </header>
                  <div className="payroll-result-money">
                    <div><span>Gross pay</span><strong>{fmtK(item.gross_salary)}</strong></div>
                    <div><span>Net pay</span><strong className="payroll-net-text">{fmtK(item.net_salary)}</strong></div>
                  </div>
                  <div className="payroll-result-breakdown">
                    <span>Type <b>{item.contract_type}</b></span>
                    {item.employment_period_days > 0 && <span>Eligible days <b>{item.employment_paid_days}/{item.employment_period_days}</b></span>}
                    <span>PAYE <b>{fmtK(item.paye_tax)}</b></span>
                    <span>WHT <b>{fmtK(item.withholding_tax)}</b></span>
                    <span>NAPSA <b>{fmtK(item.napsa_employee)}</b></span>
                    <span>NHIMA <b>{fmtK(item.nhima_employee)}</b></span>
                    <span>Variable <b>{fmtK(item.variable_earnings_total)}</b></span>
                    <span>Loans <b>{fmtK(item.loan_deduction)}</b></span>
                    <span>Custom deductions <b>{fmtK(item.other_deductions)}</b></span>
                  </div>
                  <button className="btn btn-secondary payroll-slip-button" onClick={() => handlePayslip(item)}><Eye size={15}/> View payslip</button>
                </article>
              ))}
            </div>
            <div className="payroll-grand-total">
              <span>Payroll totals</span>
              <strong>Gross {fmtK(totals.gross)}</strong>
              <strong>PAYE {fmtK(totals.paye)}</strong>
              <strong>Net {fmtK(totals.net)}</strong>
            </div>
          </>
        )}
      </section>

      {/* NAPSA export options and registration counts */}
      {showNapsaExportModal && (
        <div
          className="confirm-dialog-overlay"
          onClick={() => !exportingNapsaMode && setShowNapsaExportModal(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.55)', zIndex: 1100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}
        >
          <section role="dialog" aria-modal="true" aria-labelledby="napsa-export-title" onClick={event => event.stopPropagation()} style={{ background: 'var(--card)', color: 'var(--ink)', borderRadius: 14, width: '100%', maxWidth: 500, boxShadow: '0 20px 60px rgba(0,0,0,.3)', padding: 24 }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, marginBottom: 18 }}>
              <div><h2 id="napsa-export-title" style={{ margin: 0, fontSize: 18 }}>NAPSA export</h2><p style={{ margin: '5px 0 0', color: 'var(--muted)', fontSize: 13 }}>{periodLabel} · Choose which employees to include</p></div>
              <button className="btn btn-ghost btn-sm btn-icon" aria-label="Close NAPSA export options" disabled={!!exportingNapsaMode} onClick={() => setShowNapsaExportModal(false)}><X size={16}/></button>
            </div>
            {loadingNapsaSummary ? <div className="loading">Checking NAPSA registration numbers…</div> : napsaSummary ? (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10, marginBottom: 18 }}>
                  {[{ label: 'Registered', value: napsaSummary.registered_count }, { label: 'Missing number', value: napsaSummary.missing_number_count }, { label: 'NAPSA eligible', value: napsaSummary.eligible_count }].map(item => (
                    <div key={item.label} style={{ background: 'var(--surface, rgba(148,163,184,.10))', border: '1px solid var(--border)', borderRadius: 10, padding: '12px 10px' }}><div style={{ color: 'var(--muted)', fontSize: 11, lineHeight: 1.3 }}>{item.label}</div><div style={{ fontSize: 22, fontWeight: 750, marginTop: 5 }}>{item.value ?? 0}</div></div>
                  ))}
                </div>
                <div style={{ display: 'grid', gap: 10 }}>
                  <button className="btn btn-primary" style={{ justifyContent: 'space-between', minHeight: 54, textAlign: 'left' }} disabled={!!exportingNapsaMode || Number(napsaSummary.registered_count) === 0} onClick={() => handleNapsaDownload('registered')}>
                    <span><strong style={{ display: 'block' }}>Registered employees only</strong><small style={{ display: 'block', opacity: .8, fontWeight: 400 }}>Official NAPSA submission · {napsaSummary.registered_count ?? 0} employees</small></span>
                    <span>{exportingNapsaMode === 'registered' ? 'Preparing…' : 'Download CSV'}</span>
                  </button>
                  <button className="btn btn-secondary" style={{ justifyContent: 'space-between', minHeight: 54, textAlign: 'left' }} disabled={!!exportingNapsaMode || Number(napsaSummary.eligible_count) === 0} onClick={() => handleNapsaDownload('all')}>
                    <span><strong style={{ display: 'block' }}>All NAPSA-eligible employees</strong><small style={{ display: 'block', opacity: .8, fontWeight: 400 }}>Internal Review Only · includes missing registration numbers</small></span>
                    <span>{exportingNapsaMode === 'all' ? 'Preparing…' : 'Download CSV'}</span>
                  </button>
                </div>
                {Number(napsaSummary.missing_number_count) > 0 && <p style={{ margin: '14px 0 0', color: 'var(--muted)', fontSize: 12 }}>{napsaSummary.missing_number_count} eligible employee(s) have no NAPSA number recorded. The official submission export excludes them.</p>}
              </>
            ) : <div className="alert alert-warn">NAPSA registration counts are unavailable. Close this window and try again.</div>}
          </section>
        </div>
      )}
      {/* Payout batch PAID detail modal */}
      {showPaidModal && run && (
        <div
          className="confirm-dialog-overlay"
          onClick={() => setShowPaidModal(false)}
          style={{
            position: 'fixed', inset: 0, background: 'rgba(15,23,42,.55)', zIndex: 1100,
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              background: 'var(--card)', borderRadius: 12, width: '100%', maxWidth: 380,
              boxShadow: '0 20px 60px rgba(0,0,0,.3)', padding: 24,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
              <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--ink)' }}>Payout batch — PAID</div>
              <button className="btn btn-ghost btn-sm btn-icon" onClick={() => setShowPaidModal(false)}><X size={16}/></button>
            </div>
            <dl style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 8px', fontSize: 13, margin: 0 }}>
              <dt style={{ color: 'var(--muted)' }}>Marked paid</dt>
              <dd style={{ color: 'var(--ink)', fontWeight: 500, margin: 0 }}>
                {run.payment_batch_paid_at
                  ? new Date(run.payment_batch_paid_at).toLocaleString('en-ZM', { dateStyle: 'medium', timeStyle: 'short' })
                  : '—'}
              </dd>
              <dt style={{ color: 'var(--muted)' }}>Total net payout</dt>
              <dd style={{ color: 'var(--ink)', fontWeight: 700, margin: 0 }}>{fmtK(run.payment_batch_total_net_pay)}</dd>
              <dt style={{ color: 'var(--muted)' }}>Payees</dt>
              <dd style={{ color: 'var(--ink)', fontWeight: 500, margin: 0 }}>{run.payment_batch_item_count ?? '—'}</dd>
              <dt style={{ color: 'var(--muted)' }}>Approved by</dt>
              <dd style={{ color: 'var(--ink)', fontWeight: 500, margin: 0 }}>{run.processed_by_email || '—'}</dd>
            </dl>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={reverseConfirm}
        title="Reverse payroll?"
        message={`This will unlock ${periodLabel} payroll for editing and reverse any loan deductions that were applied during this run.${run?.payment_batch_status === 'PAID' ? ' The payout batch is already marked as paid — reversing will not undo actual bank transfers.' : ''}`}
        confirmLabel="Yes, reverse"
        danger
        onConfirm={handleReverse}
        onCancel={() => setReverseConfirm(false)}
      />
    </main>
  )
}
