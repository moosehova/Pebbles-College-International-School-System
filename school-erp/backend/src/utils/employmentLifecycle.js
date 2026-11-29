'use strict';

function parseDateOnly(value, fallback) {
  if (value == null || value === '') return fallback;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return fallback;
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  }
  const match = String(value).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return fallback;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) return fallback;
  return date;
}

function calculateEmploymentProration(year, month, employmentDate, lastWorkingDate) {
  const numericYear = Number(year);
  const numericMonth = Number(month);
  if (!Number.isInteger(numericYear) || numericYear < 1900 ||
      !Number.isInteger(numericMonth) || numericMonth < 1 || numericMonth > 12) {
    throw new Error('A valid payroll year and month are required.');
  }

  const periodStart = new Date(Date.UTC(numericYear, numericMonth - 1, 1));
  const periodEnd = new Date(Date.UTC(numericYear, numericMonth, 0));
  const periodDays = periodEnd.getUTCDate();
  const start = parseDateOnly(employmentDate, periodStart);
  const end = parseDateOnly(lastWorkingDate, periodEnd);

  const eligibleStart = start > periodStart ? start : periodStart;
  const eligibleEnd = end < periodEnd ? end : periodEnd;
  const paidDays = eligibleEnd < eligibleStart
    ? 0
    : Math.floor((eligibleEnd.getTime() - eligibleStart.getTime()) / 86400000) + 1;

  return {
    periodStart: periodStart.toISOString().slice(0, 10),
    periodEnd: periodEnd.toISOString().slice(0, 10),
    paidDays,
    periodDays,
    factor: Number((paidDays / periodDays).toFixed(6)),
    eligible: paidDays > 0,
    eligibleStartDate: paidDays > 0 ? eligibleStart.toISOString().slice(0, 10) : null,
    eligibleEndDate: paidDays > 0 ? eligibleEnd.toISOString().slice(0, 10) : null,
    method: 'CALENDAR_DAYS',
  };
}

function calculateStaffPayrollProration(staff, year, month) {
  const starts = [
    staff?.employment_date,
    staff?.contract_effective_from,
  ].map(value => parseDateOnly(value, null)).filter(Boolean);
  const ends = [
    staff?.last_working_date,
    staff?.contract_end_date,
    staff?.contract_effective_to,
  ].map(value => parseDateOnly(value, null)).filter(Boolean);
  const latestStart = starts.length
    ? starts.reduce((latest, value) => value > latest ? value : latest)
    : null;
  const earliestEnd = ends.length
    ? ends.reduce((earliest, value) => value < earliest ? value : earliest)
    : null;
  return calculateEmploymentProration(
    year,
    month,
    latestStart ? latestStart.toISOString().slice(0, 10) : null,
    earliestEnd ? earliestEnd.toISOString().slice(0, 10) : null
  );
}

function schoolToday() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lusaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + '-' + values.month + '-' + values.day;
}

function effectiveEmploymentStatus(staff, today = schoolToday()) {
  const currentDate = parseDateOnly(today, new Date());
  const lastDay = parseDateOnly(staff?.last_working_date, null);
  const startDay = parseDateOnly(staff?.employment_date, null);
  const contractEnd = parseDateOnly(staff?.contract_end_date, null);
  if (staff?.employment_status === 'SEPARATED' || staff?.is_active === false && !lastDay) return 'SEPARATED';
  if (lastDay && lastDay < currentDate) return 'SEPARATED';
  if (contractEnd && contractEnd < currentDate) return 'SEPARATED';
  if (startDay && startDay > currentDate) return 'PENDING';
  return staff?.employment_status === 'NOTICE' ? 'NOTICE' : 'ACTIVE';
}

module.exports = {
  calculateEmploymentProration,
  calculateStaffPayrollProration,
  effectiveEmploymentStatus,
  schoolToday,
};
