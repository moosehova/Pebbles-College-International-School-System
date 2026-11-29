'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calculateEmploymentProration,
  calculateStaffPayrollProration,
  effectiveEmploymentStatus,
} = require('../src/utils/employmentLifecycle');

test('full month employment receives the full calendar-month factor', () => {
  const result = calculateEmploymentProration(2026, 8, '2026-01-01', null);
  assert.equal(result.paidDays, 31);
  assert.equal(result.periodDays, 31);
  assert.equal(result.factor, 1);
});

test('a starter on 16 August receives 16 of 31 calendar days', () => {
  const result = calculateEmploymentProration(2026, 8, '2026-08-16', null);
  assert.equal(result.paidDays, 16);
  assert.equal(result.periodDays, 31);
  assert.ok(Math.abs(result.factor - (16 / 31)) < 0.000001);
  assert.equal(Number((9000 * result.factor).toFixed(2)), 4645.16);
});

test('a leaver on 15 November is paid through the final working day inclusively', () => {
  const result = calculateEmploymentProration(2026, 11, '2026-01-01', '2026-11-15');
  assert.equal(result.paidDays, 15);
  assert.equal(result.periodDays, 30);
  assert.equal(Number((9000 * result.factor).toFixed(2)), 4500);
});

test('a starter and leaver in the same month are prorated to the overlap', () => {
  const result = calculateEmploymentProration(2026, 8, '2026-08-10', '2026-08-20');
  assert.equal(result.paidDays, 11);
  assert.equal(result.periodDays, 31);
});

test('employees are excluded from months before joining and after leaving', () => {
  assert.equal(calculateEmploymentProration(2026, 7, '2026-08-01', null).eligible, false);
  assert.equal(calculateEmploymentProration(2026, 12, '2020-01-01', '2026-11-30').eligible, false);
});

test('null historical start and end dates preserve full-period eligibility', () => {
  const result = calculateEmploymentProration(2026, 2, null, null);
  assert.equal(result.paidDays, 28);
  assert.equal(result.periodDays, 28);
  assert.equal(result.factor, 1);
});

test('employment status becomes separated after the last working date', () => {
  assert.equal(effectiveEmploymentStatus({
    employment_status: 'NOTICE',
    is_active: true,
    last_working_date: '2026-11-28',
  }, '2026-11-29'), 'SEPARATED');
});

test('future starters are pending before their start date', () => {
  assert.equal(effectiveEmploymentStatus({
    employment_status: 'ACTIVE',
    is_active: true,
    employment_date: '2026-12-01',
  }, '2026-11-29'), 'PENDING');
});

test('contract end date is included as the final eligible employment date', () => {
  const result = calculateStaffPayrollProration({
    employment_date: '2026-01-01',
    contract_end_date: '2026-08-15',
  }, 2026, 8);
  assert.equal(result.paidDays, 15);
  assert.equal(result.periodDays, 31);
});
