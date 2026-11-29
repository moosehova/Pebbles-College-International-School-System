import React, { useMemo } from 'react'
import { computePayslip } from '../../utils/payrollPreview'
import './LivePayPreviewCard.css'

const number = value => Number.parseFloat(value || 0) || 0
const fmtZmw = amount => `K ${number(amount).toLocaleString('en-ZM', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})}`
const percent = value => `${(number(value) * 100).toFixed(number(value) * 100 % 1 ? 2 : 0)}%`

export default function LivePayPreviewCard({
  basicSalary = 0,
  housingAllowance = 0,
  transportAllowance = 0,
  responsibilityAllowance = 0,
  lunchAllowance = 0,
  childrenBusCareAllowance = 0,
  contractType = 'PERMANENT',
  feeBasis = 'FLAT',
  contractFeeAmount = 0,
  payeEnabled = true,
  napsaEnabled = true,
  nhimaEnabled = true,
  whtRate = 0,
  employerGratuityAccrual = 0,
  config,
  loading = false,
}) {
  const isNonEmployee = ['CONTRACTOR', 'STIPEND'].includes(contractType)
  const requiresPeriodQuantity = contractType === 'CONTRACTOR' && ['HOURLY', 'UNIT'].includes(feeBasis)
  const fixedAllowances = number(housingAllowance) +
    number(transportAllowance) +
    number(responsibilityAllowance) +
    number(lunchAllowance) +
    number(childrenBusCareAllowance)

  // For employee classifications, the preview uses the editable salary profile.
  // Flat contractors and stipends use their agreement amount. Hour/unit-based
  // agreements need actual hours or sessions from the selected payroll period.
  const contractorPay = requiresPeriodQuantity ? 0 : number(contractFeeAmount)
  const previewBasic = isNonEmployee ? 0 : number(basicSalary)
  const previewAllowances = isNonEmployee ? contractorPay : fixedAllowances

  const result = useMemo(() => computePayslip({
    contractType,
    basicSalary: previewBasic,
    taxableAllowances: previewAllowances,
    contractFeeAmount: contractorPay,
    payeEnabled,
    napsaEnabled,
    nhimaEnabled,
    whtRate,
    employerGratuityAccrual,
  }, config || {}), [
    contractType,
    previewBasic,
    previewAllowances,
    contractorPay,
    payeEnabled,
    napsaEnabled,
    nhimaEnabled,
    whtRate,
    employerGratuityAccrual,
    config,
  ])

  if (!config) {
    return (
      <section className="card mb-4 live-pay-preview">
        <div className="card-header"><span className="card-title">Estimated Monthly Pay Preview</span></div>
        <div className="card-body"><p className="live-preview-muted">{loading ? 'Loading the current statutory configuration…' : 'Statutory configuration is not available, so the preview is hidden rather than showing unverified figures.'}</p></div>
      </section>
    )
  }

  const employeeDeductions = [
    { label: 'PAYE (ZRA)', enabled: payeEnabled, value: result.paye },
    { label: `NAPSA (${percent(config.napsa_rate ?? 0.05)})`, enabled: napsaEnabled, value: result.employeeNapsa },
    { label: `NHIMA (${percent(config.nhima_rate ?? 0.01)} · ${result.nhimaBasis.toLowerCase()})`, enabled: nhimaEnabled, value: result.employeeNhima },
    ...(result.withholdingTax > 0 ? [{ label: `Withholding Tax (${percent(whtRate)})`, enabled: true, value: result.withholdingTax }] : []),
  ]

  return (
    <section className="card mb-4 live-pay-preview">
      <div className="card-header live-preview-header">
        <div>
          <span className="card-title">Estimated Monthly Pay Preview</span>
          <p className="live-preview-subtitle">{result.taxYear} statutory settings · Live, read-only estimate</p>
        </div>
        <span className={`live-preview-badge ${isNonEmployee ? 'is-voucher' : ''}`}>
          {isNonEmployee ? 'Payment Voucher' : 'Statutory Payslip'}
        </span>
      </div>

      <div className="card-body live-preview-body">
        <div className="live-preview-kpis">
          <div className="live-preview-kpi">
            <span className="live-preview-label">Gross Pay</span>
            <strong>{fmtZmw(result.gross)}</strong>
          </div>
          <div className="live-preview-kpi is-net">
            <span className="live-preview-label">Estimated Take-Home (Net)</span>
            <strong>{fmtZmw(result.netPay)}</strong>
          </div>
        </div>

        {requiresPeriodQuantity && (
          <div className="alert alert-info mb-3">
            This contract is paid by {feeBasis === 'HOURLY' ? 'hours' : 'sessions / units'}. The preview will show the exact amount after the period quantity is entered in Payroll.
          </div>
        )}

        <div className="live-preview-section">
          <span className="live-preview-section-title">Employee deductions</span>
          {employeeDeductions.map(line => (
            <div className="live-preview-row" key={line.label}>
              <span>{line.label} {!line.enabled && <em>(Off)</em>}</span>
              <strong>{line.value > 0 ? `−${fmtZmw(line.value)}` : fmtZmw(0)}</strong>
            </div>
          ))}
          <div className="live-preview-row is-total">
            <span>Total Statutory Deductions</span>
            <strong>−{fmtZmw(result.totalDeductions)}</strong>
          </div>
        </div>

        <div className="live-preview-employer">
          <span className="live-preview-section-title">Employer cost</span>
          <div className="live-preview-row">
            <span>Employer NAPSA + NHIMA</span>
            <strong>{fmtZmw(result.employerNapsa + result.employerNhima)}</strong>
          </div>
          <div className="live-preview-row">
            <span>Skills Development Levy ({percent(config.sdl_rate ?? 0.005)})</span>
            <strong>{fmtZmw(result.employerSdl)}</strong>
          </div>
          {result.employerGratuityAccrual > 0 && (
            <div className="live-preview-row">
              <span>Gratuity accrued this period</span>
              <strong>{fmtZmw(result.employerGratuityAccrual)}</strong>
            </div>
          )}
          <div className="live-preview-row is-total">
            <span>Total Cost to School</span>
            <strong>{fmtZmw(result.totalCostToCompany)}</strong>
          </div>
        </div>

        {config.is_provisional && (
          <p className="live-preview-warning">The {result.taxYear} statutory configuration is provisional. Confirm the applicable rates and ceilings before approving payroll.</p>
        )}
        <p className="live-preview-note">Excludes loans, salary advances and other manual deductions. Final payroll is calculated from the approved period entries.</p>
      </div>
    </section>
  )
}
