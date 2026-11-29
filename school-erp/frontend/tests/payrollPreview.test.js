import test from 'node:test'
import assert from 'node:assert/strict'
import { computePayslip } from '../src/utils/payrollPreview.js'

const CONFIG_2026 = {
  taxYear: 2026,
  napsa_rate: 0.05,
  napsa_earnings_ceiling: 37236,
  nhima_rate: 0.01,
  nhima_basis: 'BASIC',
  sdl_rate: 0.005,
  paye_bands: [
    { upTo: 5100, rate: 0 },
    { upTo: 7100, rate: 0.20 },
    { upTo: 9200, rate: 0.30 },
    { upTo: null, rate: 0.37 },
  ],
}

const CONFIG_2027 = {
  ...CONFIG_2026,
  taxYear: 2027,
  nhima_basis: 'GROSS',
  paye_bands: [
    { upTo: 5100, rate: 0 },
    { upTo: 7100, rate: 0.20 },
    { upTo: 9200, rate: 0.30 },
    { upTo: 37000, rate: 0.37 },
    { upTo: null, rate: 0.395 },
  ],
}

test('2026 employee preview calculates PAYE, NAPSA, NHIMA and employer cost', () => {
  const result = computePayslip({
    basicSalary: 4000,
    taxableAllowances: 1000,
    payeEnabled: true,
    napsaEnabled: true,
    nhimaEnabled: true,
  }, CONFIG_2026)

  assert.equal(result.gross, 5000)
  assert.equal(result.paye, 0)
  assert.equal(result.employeeNapsa, 250)
  assert.equal(result.employeeNhima, 40)
  assert.equal(result.totalDeductions, 290)
  assert.equal(result.netPay, 4710)
  assert.equal(result.employerSdl, 25)
  assert.equal(result.totalCostToCompany, 5315)
})

test('2027 preview uses 2027 PAYE bands and gross-based NHIMA', () => {
  const result = computePayslip({
    basicSalary: 10000,
    taxableAllowances: 0,
    payeEnabled: true,
    napsaEnabled: true,
    nhimaEnabled: true,
  }, CONFIG_2027)

  assert.equal(result.taxYear, 2027)
  assert.equal(result.paye, 1326)
  assert.equal(result.employeeNapsa, 500)
  assert.equal(result.employeeNhima, 100)
  assert.equal(result.netPay, 8074)
  assert.equal(result.totalCostToCompany, 10650)
})

test('contractor preview withholds WHT and does not apply employee statutory deductions', () => {
  const result = computePayslip({
    contractType: 'CONTRACTOR',
    basicSalary: 0,
    taxableAllowances: 2100,
    contractFeeAmount: 2100,
    payeEnabled: false,
    napsaEnabled: false,
    nhimaEnabled: false,
    whtRate: 0.15,
  }, CONFIG_2026)

  assert.equal(result.gross, 2100)
  assert.equal(result.paye, 0)
  assert.equal(result.employeeNapsa, 0)
  assert.equal(result.employeeNhima, 0)
  assert.equal(result.withholdingTax, 315)
  assert.equal(result.totalDeductions, 315)
  assert.equal(result.netPay, 1785)
  assert.equal(result.totalCostToCompany, 2100)
})
