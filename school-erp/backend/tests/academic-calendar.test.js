const test=require('node:test');
const assert=require('node:assert/strict');
const {
  validateDateRange,
  validateThreeTermCalendar,
  validateTermAgainstSiblings,
}=require('../src/utils/academicCalendar');

const year={start_date:'2027-01-01',end_date:'2027-12-31'};
const terms=[
  {term_number:1,name:'Term 1',start_date:'2027-01-11',end_date:'2027-04-09'},
  {term_number:2,name:'Term 2',start_date:'2027-05-10',end_date:'2027-08-06'},
  {term_number:3,name:'Term 3',start_date:'2027-09-06',end_date:'2027-12-03'},
];

test('accepts the supplied 2027 draft term dates',()=>{
  assert.equal(validateThreeTermCalendar(year,terms),null);
});
test('requires three terms numbered 1, 2 and 3',()=>{
  assert.match(validateThreeTermCalendar(year,terms.slice(0,2)),/exactly three/i);
  assert.match(validateThreeTermCalendar(year,[terms[0],{...terms[1],term_number:1},terms[2]]),/Term 1, Term 2 and Term 3/i);
});
test('rejects overlapping terms and dates outside the academic year',()=>{
  assert.match(validateThreeTermCalendar(year,[terms[0],{...terms[1],start_date:'2027-04-01'},terms[2]]),/must not overlap/i);
  assert.match(validateThreeTermCalendar(year,[{...terms[0],start_date:'2026-12-20'},terms[1],terms[2]]),/within the academic year/i);
});
test('rejects invalid date ranges and malformed dates',()=>{
  assert.match(validateDateRange('2027-04-10','2027-04-09'),/on or after/i);
  assert.match(validateDateRange('not-a-date','2027-04-09'),/valid YYYY-MM-DD/i);
});
test('rejects duplicate term numbers and sibling date overlap',()=>{
  assert.match(validateTermAgainstSiblings(year,terms[1],terms),/already exists/i);
  assert.match(validateTermAgainstSiblings(year,{term_number:2,name:'Term 2',start_date:'2027-04-01',end_date:'2027-05-20'},[terms[0],terms[2]]),/cannot overlap/i);
});
