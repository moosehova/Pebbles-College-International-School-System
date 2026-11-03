/**
 * Regenerate all 5 PDF document types for visual verification.
 * Run from: school-erp/backend/   (so node_modules resolves)
 */
const http = require('http');
const fs   = require('fs');

const OUT   = __dirname;
const HOST  = 'localhost';
const PORT  = 5000;
const EMAIL = 'admin@pebbles.edu.zm';
const PASS  = 'admin123';

function get(path, token) {
  return new Promise((resolve, reject) => {
    const headers = { Authorization: `Bearer ${token}` };
    const req = http.get({ hostname: HOST, port: PORT, path, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        if (res.headers['content-type']?.includes('application/pdf')) {
          resolve({ pdf: buf, status: res.statusCode });
        } else {
          try { resolve({ json: JSON.parse(buf.toString()), status: res.statusCode }); }
          catch { resolve({ raw: buf.toString(), status: res.statusCode }); }
        }
      });
    });
    req.on('error', reject);
  });
}

function post(path, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({
      hostname: HOST, port: PORT, path, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
    }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch { resolve(d); } });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

function savePdf(buf, name) {
  const p = `${OUT}/${name}`;
  fs.writeFileSync(p, buf);
  console.log(`  ✓ ${name}  (${(buf.length / 1024).toFixed(0)} KB)`);
  return p;
}

async function run() {
  console.log('=== Logging in ===');
  const auth = await post('/api/auth/login', { email: EMAIL, password: PASS });
  if (!auth.token) { console.error('Login failed:', auth); process.exit(1); }
  const token = auth.token;
  console.log('  ✓ token acquired\n');

  // 1. Invoice
  console.log('=== Fee Invoice ===');
  const invList = await get('/api/fees/invoices?limit=3', token);
  if (!invList.json?.length) { console.error('No invoices:', invList); } else {
    const id = invList.json[0].id;
    console.log('  invoice id:', id);
    const r = await get(`/api/fees/invoice/${id}/pdf`, token);
    if (r.pdf) savePdf(r.pdf, 'out_invoice.pdf'); else console.error('  ! not a PDF:', r.status, r.raw || r.json);
  }

  // 2. Receipt
  console.log('\n=== Payment Receipt ===');
  const pymList = await get('/api/fees/payments?limit=3', token);
  if (!pymList.json?.length) { console.error('No payments:', pymList); } else {
    const id = pymList.json[0].id;
    console.log('  payment id:', id);
    const r = await get(`/api/fees/receipt/${id}/pdf`, token);
    if (r.pdf) savePdf(r.pdf, 'out_receipt.pdf'); else console.error('  ! not a PDF:', r.status, r.raw || r.json);
  }

  // 3. Student statement
  console.log('\n=== Student Fee Statement ===');
  const stuList = await get('/api/students?limit=3', token);
  if (!stuList.json?.data?.length && !stuList.json?.length) { console.error('No students:', stuList); } else {
    const arr = stuList.json?.data || stuList.json;
    const id = arr[0].id;
    console.log('  student id:', id);
    const r = await get(`/api/fees/students/${id}/statement/pdf`, token);
    if (r.pdf) savePdf(r.pdf, 'out_student_stmt.pdf'); else console.error('  ! not a PDF:', r.status, r.raw || r.json);
  }

  // 4. Family statement
  console.log('\n=== Family Account Statement ===');
  const parList = await get('/api/parents?limit=3', token);
  if (!parList.json?.data?.length && !parList.json?.length) { console.error('No parents:', parList); } else {
    const arr = parList.json?.data || parList.json;
    const id = arr[0].id;
    console.log('  parent id:', id);
    const r = await get(`/api/fees/parents/${id}/statement/pdf`, token);
    if (r.pdf) savePdf(r.pdf, 'out_family_stmt.pdf'); else console.error('  ! not a PDF:', r.status, r.raw || r.json);
  }

  // 5. Payslip
  console.log('\n=== Payslip ===');
  const payrollList = await get('/api/payroll/records?limit=3', token);
  const prArr = payrollList.json?.data || payrollList.json;
  if (!prArr?.length) { console.error('No payroll records:', payrollList); } else {
    const r0 = prArr[0];
    console.log('  payroll record:', r0.employee_id || r0.id, 'month', r0.month, 'year', r0.year);
    // Try fetching by employee/month/year
    const empId = r0.employee_id || r0.staff_id;
    const month = r0.month;
    const year  = r0.year;
    const r = await get(`/api/payroll/payslip/${empId}/${year}/${month}/pdf`, token);
    if (r.pdf) savePdf(r.pdf, 'out_payslip.pdf'); else console.error('  ! not a PDF:', r.status, JSON.stringify(r.raw || r.json).slice(0, 200));
  }

  console.log('\nDone.');
}

run().catch(err => { console.error(err); process.exit(1); });
