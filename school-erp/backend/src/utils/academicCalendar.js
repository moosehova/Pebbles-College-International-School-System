function normalizeISODate(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'string') return value.slice(0, 10);
  return '';
}

function isISODate(value) {
  const date = normalizeISODate(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    !Number.isNaN(Date.parse(date + 'T00:00:00Z')) &&
    new Date(date + 'T00:00:00Z').toISOString().slice(0,10) === date;
}

function validateDateRange(startDate, endDate, label='Date range') {
  const start = normalizeISODate(startDate);
  const end = normalizeISODate(endDate);
  if (!isISODate(start) || !isISODate(end)) return label + ' must use valid YYYY-MM-DD dates.';
  if (start > end) return label + ' end date must be on or after its start date.';
  return null;
}

function validateTermWithinYear(year, term) {
  const yearStart = normalizeISODate(year.start_date);
  const yearEnd = normalizeISODate(year.end_date);
  const start = normalizeISODate(term.start_date);
  const end = normalizeISODate(term.end_date);
  const dateError = validateDateRange(start,end,term.name||'Term');
  if (dateError) return dateError;
  if (start < yearStart || end > yearEnd) return (term.name||'Term') + ' must fall within the academic year dates.';
  const number=Number(term.term_number);
  if(!Number.isInteger(number)||number<1||number>3) return 'Term number must be 1, 2 or 3.';
  return null;
}

function validateThreeTermCalendar(year,terms) {
  const yearError=validateDateRange(year.start_date,year.end_date,'Academic year');
  if(yearError) return yearError;
  if(!Array.isArray(terms)||terms.length!==3) return 'An academic year must have exactly three terms.';
  const ordered=[...terms].sort((a,b)=>Number(a.term_number)-Number(b.term_number));
  for(let i=0;i<3;i+=1) {
    if(Number(ordered[i].term_number)!==i+1) return 'The academic year must contain Term 1, Term 2 and Term 3 exactly once.';
    const termError=validateTermWithinYear(year,ordered[i]);
    if(termError) return termError;
    if(i>0&&normalizeISODate(ordered[i].start_date)<=normalizeISODate(ordered[i-1].end_date)) return 'Academic terms must be ordered and must not overlap.';
  }
  return null;
}

function validateTermAgainstSiblings(year,term,siblings=[],excludeId=null) {
  const termError=validateTermWithinYear(year,term);
  if(termError) return termError;
  const start=normalizeISODate(term.start_date);
  const end=normalizeISODate(term.end_date);
  if(siblings.some(item=>item.id!==excludeId&&Number(item.term_number)===Number(term.term_number))) {
    return 'That term number already exists for this academic year.';
  }
  if(siblings.some(item=>item.id!==excludeId&&start<=normalizeISODate(item.end_date)&&end>=normalizeISODate(item.start_date))) {
    return 'Term dates cannot overlap another term in the same academic year.';
  }
  return null;
}

module.exports={normalizeISODate,isISODate,validateDateRange,validateTermWithinYear,validateThreeTermCalendar,validateTermAgainstSiblings};
