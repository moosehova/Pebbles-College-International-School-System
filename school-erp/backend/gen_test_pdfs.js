/**
 * Standalone PDF generation test — no database required.
 * Exercises all 5 document types with realistic mock data.
 * Run from: school-erp/backend/
 */
'use strict';
const PDFDocument = require('pdfkit');
const QRCode      = require('qrcode');
const fs          = require('fs');
const path        = require('path');
const {
  MARGIN, BRAND, FONT_REG, FONT_BOLD, registerFonts,
  fmtMoney, fmtDate,
  drawPageHeader, drawLabelValue, drawKeyFigureBox,
  drawTable, drawTotals, drawVerificationBlock, drawFooter,
} = require('./src/utils/pdfHelpers');

const OUT = __dirname;

async function qrPng(text) {
  try {
    return await QRCode.toBuffer(text, { type: 'png', width: 126, margin: 0, errorCorrectionLevel: 'M' });
  } catch (e) {
    console.warn('  QR generation failed:', e.message, '— skipping QR in this PDF');
    return null;
  }
}

function newDoc() {
  const doc = new PDFDocument({ size: 'A4', margin: 0 });
  registerFonts(doc);
  return doc;
}

function save(doc, name) {
  return new Promise((resolve, reject) => {
    const p = path.join(OUT, name);
    const ws = fs.createWriteStream(p);
    doc.pipe(ws);
    ws.on('finish', () => { console.log(`  ✓ ${name}  (${fs.statSync(p).size} bytes)`); resolve(p); });
    ws.on('error', reject);
    doc.on('error', reject);
    doc.end();
  });
}

const SCHOOL = {
  name:    'Pebbles College International School',
  address: 'Plot 44, Great East Road, Lusaka, Zambia',
  contact: '+260 211 123 456  |  info@pebblescollege.edu.zm',
};

// ── 1. FEE INVOICE ───────────────────────────────────────────────────────────
async function genInvoice() {
  const qr  = await qrPng('https://pebblescollege.edu.zm/verify/INV-2026-ABCDEF12');
  const doc = newDoc();
  const marginX = MARGIN;

  drawPageHeader(doc, {
    schoolName: SCHOOL.name, schoolAddress: SCHOOL.address, schoolContact: SCHOOL.contact,
    docTitle: 'FEE INVOICE', docRef: 'INV-2026-0042',
  });

  const metaY = doc.y;
  const metaR = Math.round(doc.page.width * 0.537);
  const metaLW = metaR - marginX - 10;
  const metaRW = doc.page.width - marginX - metaR - 4;
  const rowPitch = 46;

  drawLabelValue(doc, 'Student Name',   'Amara Mwansa',          marginX, metaY,              metaLW);
  drawLabelValue(doc, 'Invoice No.',    'INV-2026-0042',         metaR,   metaY,              metaRW);
  drawLabelValue(doc, 'Student Number', 'STU-10042',             marginX, metaY + rowPitch,   metaLW);
  drawLabelValue(doc, 'Date Issued',    fmtDate(new Date()),     metaR,   metaY + rowPitch,   metaRW);
  drawLabelValue(doc, 'Class / Year',   'Grade 10 · 10A',        marginX, metaY + rowPitch*2, metaLW);
  drawLabelValue(doc, 'Term',           'Term 1 — 2026',         metaR,   metaY + rowPitch*2, metaRW);
  doc.y = metaY + rowPitch * 3 + 8;

  drawKeyFigureBox(doc, { label: 'Total Amount Due', amount: 12500 });

  drawTable(doc, {
    columns: [
      { label: 'Fee Description', key: 'desc',   width: 0.52 },
      { label: 'Term',            key: 'term',   width: 0.20 },
      { label: 'Amount',          key: 'amount', width: 0.28, align: 'right', bold: true },
    ],
    rows: [
      { desc: 'Tuition Fee',           term: 'Term 1 2026', amount: 'K 9,000.00' },
      { desc: 'Sports & Activities',   term: 'Term 1 2026', amount: 'K 1,200.00' },
      { desc: 'Library Levy',          term: 'Term 1 2026', amount: 'K 500.00'   },
      { desc: 'Technology Fee',        term: 'Term 1 2026', amount: 'K 800.00'   },
      { desc: 'Development Levy',      term: 'Term 1 2026', amount: 'K 1,000.00' },
    ],
  });

  drawTotals(doc, [
    { label: 'Sub-total',         value: fmtMoney(12500) },
    { divider: true },
    { label: 'Total Due',         value: fmtMoney(12500), bold: true, color: BRAND.navy },
  ]);

  if (qr) drawVerificationBlock(doc, qr);
  drawFooter(doc, {
    schoolName: SCHOOL.name,
    docLabel: 'INV-2026-0042',
    tagLine: `Generated ${fmtDate(new Date())} · Official fee invoice — please retain for your records`,
  });
  return save(doc, 'test_invoice.pdf');
}

// ── 2. PAYMENT RECEIPT ───────────────────────────────────────────────────────
// Demonstrates: multiple line items (full payment), payment notes, no bank ref
async function genReceipt() {
  const qr  = await qrPng('https://pebblescollege.edu.zm/verify/REC-2026-ABCDEF12');
  const doc = newDoc();
  const marginX = MARGIN;
  const contentW = doc.page.width - marginX * 2;

  drawPageHeader(doc, {
    schoolName: SCHOOL.name, schoolAddress: SCHOOL.address, schoolContact: SCHOOL.contact,
    docTitle: 'PAYMENT RECEIPT', docRef: 'REC-2026-0017',
  });

  const metaY = doc.y;
  const metaR = Math.round(doc.page.width * 0.537);
  const metaLW = metaR - marginX - 10;
  const metaRW = doc.page.width - marginX - metaR - 4;
  const rowPitch = 46;

  drawLabelValue(doc, 'Received From',    'Mrs. Chanda Mwansa',     marginX, metaY,                metaLW);
  drawLabelValue(doc, 'Payment Date',     fmtDate(new Date()),       metaR,   metaY,                metaRW);
  drawLabelValue(doc, 'Student Number',   'STU-2026-0001',           marginX, metaY + rowPitch,     metaLW);
  drawLabelValue(doc, 'Payment Method',   'Bank Transfer',           metaR,   metaY + rowPitch,     metaRW);
  drawLabelValue(doc, 'Payment For',      'Tuition — Term 1 2026',  marginX, metaY + rowPitch * 2, metaLW);
  drawLabelValue(doc, 'Trans. Reference', 'Not provided',            metaR,   metaY + rowPitch * 2, metaRW);
  doc.y = metaY + rowPitch * 3 + 8;

  // Payment notes block
  const notesY = doc.y;
  doc.roundedRect(marginX, notesY, contentW, 1, 0).fillColor(BRAND.border).fill();
  doc.y = notesY + 8;
  doc.font(FONT_BOLD).fontSize(8).fillColor(BRAND.slate).text('PAYMENT NOTES', marginX, doc.y);
  doc.moveDown(0.3);
  doc.font(FONT_REG).fontSize(9).fillColor(BRAND.navy)
    .text('Partial term payment — balance of K 3,500 deferred to end of February per parent agreement.', marginX, doc.y, { width: contentW });
  doc.moveDown(0.6);

  drawKeyFigureBox(doc, { label: 'Amount Received', amount: 9000 });

  // Full payment — all line items shown with actual amounts
  const receiptLineItems = [
    { description: 'Tuition Fee — Term 1 2026',    amount: 7500 },
    { description: 'Development Levy — Term 1 2026', amount: 1000 },
    { description: 'Computer Lab Fee',              amount: 500 },
  ];
  drawTable(doc, {
    columns: [
      { label: 'Description',   key: 'description', width: 0.7 },
      { label: 'Amount (ZMW)', key: '_amt',        width: 0.3, align: 'right', bold: true },
    ],
    rows: receiptLineItems.map(it => ({ ...it, _amt: it.amount != null ? fmtMoney(it.amount) : '—' })),
  });

  drawTotals(doc, [
    { label: 'Amount Received', value: fmtMoney(9000), color: BRAND.green, bold: true },
  ]);

  doc.moveDown(0.5);
  doc.font(FONT_REG).fontSize(10).fillColor(BRAND.slate)
    .text('Thank you for your payment.', marginX, doc.y, { width: contentW });
  doc.moveDown(1);

  if (qr) drawVerificationBlock(doc, qr);
  drawFooter(doc, {
    schoolName: SCHOOL.name,
    docLabel: 'REC-2026-0017',
    tagLine: `Generated ${fmtDate(new Date())} · System-generated receipt`,
  });
  return save(doc, 'test_receipt.pdf');
}

// ── 3. STUDENT FEE STATEMENT ─────────────────────────────────────────────────
// Amara Mwansa: K 12,500 charges / K 9,000 payment = K 3,500 balance (all-time)
async function genStudentStatement() {
  const qr  = await qrPng('https://pebblescollege.edu.zm/verify/STM-2026-ABCDEF12');
  const doc = newDoc();
  const marginX = MARGIN;

  drawPageHeader(doc, {
    schoolName: SCHOOL.name, schoolAddress: SCHOOL.address, schoolContact: SCHOOL.contact,
    docTitle: 'STUDENT FEE STATEMENT', titleSize: 14, docRef: 'STM-2026-ABCDEF12',
  });

  const metaY = doc.y;
  const metaR = Math.round(doc.page.width * 0.537);
  const metaLW = metaR - marginX - 10;
  const metaRW = doc.page.width - marginX - metaR - 4;
  const rowPitch = 46;

  drawLabelValue(doc, 'Student Name',   'Amara Mwansa',          metaR,   metaY,              metaRW);
  drawLabelValue(doc, 'Statement Date', fmtDate(new Date()),     marginX, metaY,              metaLW);
  drawLabelValue(doc, 'Student Number', 'STU-10042',             metaR,   metaY + rowPitch,   metaRW);
  drawLabelValue(doc, 'Period',         'All time',              marginX, metaY + rowPitch,   metaLW);
  drawLabelValue(doc, 'Class / Year',   'Grade 10 · 10A',        metaR, metaY + rowPitch*2,  metaRW);
  drawLabelValue(doc, 'Reference',      'STM-2026-ABCDEF12',     marginX, metaY + rowPitch*2, metaLW);
  doc.y = metaY + rowPitch * 3 + 8;

  // All-time statement: "Opening balance before first transaction"
  doc.font(FONT_REG).fontSize(9).fillColor(BRAND.muted)
    .text('Opening balance before first transaction: ', marginX, doc.y, { continued: true });
  doc.font(FONT_BOLD).fillColor(BRAND.muted).text(fmtMoney(0));
  doc.moveDown(0.5);

  drawTable(doc, {
    columns: [
      { label: 'Date',        key: 'date',        width: 0.15 },
      { label: 'Description', key: 'description', width: 0.42 },
      { label: 'Charges',     key: 'charges',     width: 0.15, align: 'right' },
      { label: 'Payments',    key: 'payments',    width: 0.15, align: 'right' },
      { label: 'Balance',     key: 'balance',     width: 0.13, align: 'right', bold: true },
    ],
    rows: [
      { date: '01 Jan 2026', description: 'Tuition Fee — Term 1 2026',         charges: 'K 9,000.00',  payments: '—',          balance: 'K 9,000.00'  },
      { date: '01 Jan 2026', description: 'Sports & Activities — Term 1 2026', charges: 'K 1,200.00',  payments: '—',          balance: 'K 10,200.00' },
      { date: '01 Jan 2026', description: 'Library Levy — Term 1 2026',        charges: 'K 500.00',    payments: '—',          balance: 'K 10,700.00' },
      { date: '01 Jan 2026', description: 'Technology Fee — Term 1 2026',      charges: 'K 800.00',    payments: '—',          balance: 'K 11,500.00' },
      { date: '01 Jan 2026', description: 'Development Levy — Term 1 2026',    charges: 'K 1,000.00',  payments: '—',          balance: 'K 12,500.00' },
      { date: '15 Feb 2026', description: 'Payment · Mobile Money MTN (Ref: ZNBS/MTN/7834290)', charges: '—', payments: 'K 9,000.00', balance: 'K 3,500.00' },
    ],
  });

  drawTotals(doc, [
    { label: 'Total Charges',        value: fmtMoney(12500) },
    { label: 'Total Payments',       value: fmtMoney(9000),  color: BRAND.green },
    { divider: true },
    { label: 'Outstanding Balance',  value: fmtMoney(3500),  bold: true, color: BRAND.navy },
  ]);

  if (qr) drawVerificationBlock(doc, qr);
  drawFooter(doc, {
    schoolName: SCHOOL.name,
    docLabel: 'STM-2026-ABCDEF12',
    tagLine: `Generated ${fmtDate(new Date())} · Student fee statement`,
  });
  return save(doc, 'test_student_stmt.pdf');
}

// ── 4. FAMILY ACCOUNT STATEMENT ──────────────────────────────────────────────
// Amara: K 12,500 charges / K 9,000 payment = K 3,500 outstanding  (matches student stmt)
// Lila:  K  7,500 charges / K 7,500 payment = K 0.00 outstanding
// Family total: K 3,500
async function genFamilyStatement() {
  const qr  = await qrPng('https://pebblescollege.edu.zm/verify/FAM-2026-ABCDEF12');
  const doc = newDoc();
  const marginX = MARGIN;
  const contentW = doc.page.width - marginX * 2;

  drawPageHeader(doc, {
    schoolName: SCHOOL.name, schoolAddress: SCHOOL.address, schoolContact: SCHOOL.contact,
    docTitle: 'FAMILY ACCOUNT STATEMENT', titleSize: 14, docRef: 'FAM-2026-ABCDEF12',
  });

  const metaY = doc.y;
  const metaR = Math.round(doc.page.width * 0.537);
  const metaLW = metaR - marginX - 10;
  const metaRW = doc.page.width - marginX - metaR - 4;
  const rowPitch = 46;

  drawLabelValue(doc, 'Account Holder',   'Mrs. Chanda Mwansa',            marginX, metaY,              metaLW);
  drawLabelValue(doc, 'Statement Date',   fmtDate(new Date()),             metaR,   metaY,              metaRW);
  drawLabelValue(doc, 'Contact',          'chanda@email.zm · 0977 123 456',marginX, metaY + rowPitch,   metaLW);
  drawLabelValue(doc, 'Period',           'All time',                      metaR,   metaY + rowPitch,   metaRW);
  drawLabelValue(doc, 'Family Reference', 'FAM-2026-ABCDEF12',             marginX, metaY + rowPitch*2, metaLW);
  drawLabelValue(doc, 'Children',         '2',                             metaR,   metaY + rowPitch*2, metaRW);
  doc.y = metaY + rowPitch * 3 + 8;

  const statementColumns = [
    { label: 'Date',        key: 'date',        width: 0.13 },
    { label: 'Description', key: 'description', width: 0.44 },
    { label: 'Charges',     key: 'charges',     width: 0.15, align: 'right' },
    { label: 'Payments',    key: 'payments',    width: 0.15, align: 'right' },
    { label: 'Balance',     key: 'balance',     width: 0.13, align: 'right', bold: true },
  ];

  // ── Child 1: Amara Mwansa ──
  const childY1 = doc.y;
  doc.rect(marginX, childY1, contentW, 26).fill('#E0E7FF');
  doc.font(FONT_BOLD).fontSize(10).fillColor(BRAND.navy)
    .text('Amara Mwansa', marginX + 12, childY1 + 7, { width: contentW * 0.55, lineBreak: false });
  doc.font(FONT_REG).fontSize(9).fillColor(BRAND.slate)
    .text('STU-10042 · Grade 10 · 10A', marginX + contentW * 0.55, childY1 + 8, { width: contentW * 0.45 - 12, align: 'right', lineBreak: false });
  doc.y = childY1 + 36;

  doc.font(FONT_REG).fontSize(9).fillColor(BRAND.muted)
    .text('Opening balance before first transaction: ', marginX, doc.y, { continued: true });
  doc.font(FONT_BOLD).fillColor(BRAND.muted).text(fmtMoney(0));
  doc.moveDown(0.4);

  drawTable(doc, {
    columns: statementColumns,
    rowHeight: 28,
    headerHeight: 24,
    rows: [
      { date: '01 Jan 2026', description: 'Fees charged — Term 1 2026 (Tuition, Sports, Library, Tech, Dev)', charges: 'K 12,500.00', payments: '—',          balance: 'K 12,500.00' },
      { date: '15 Feb 2026', description: 'Payment · Mobile Money MTN (Ref: ZNBS/MTN/7834290)',              charges: '—',           payments: 'K 9,000.00', balance: 'K 3,500.00'  },
    ],
  });

  // ── Child 2: Lila Mwansa ──
  if (doc.y > doc.page.height - 200) { doc.addPage(); doc.y = 40; }
  const childY2 = doc.y + 8;
  doc.rect(marginX, childY2, contentW, 26).fill('#E0E7FF');
  doc.font(FONT_BOLD).fontSize(10).fillColor(BRAND.navy)
    .text('Lila Mwansa', marginX + 12, childY2 + 7, { width: contentW * 0.55, lineBreak: false });
  doc.font(FONT_REG).fontSize(9).fillColor(BRAND.slate)
    .text('STU-10056 · Grade 7 · 7B', marginX + contentW * 0.55, childY2 + 8, { width: contentW * 0.45 - 12, align: 'right', lineBreak: false });
  doc.y = childY2 + 36;

  doc.font(FONT_REG).fontSize(9).fillColor(BRAND.muted)
    .text('Opening balance before first transaction: ', marginX, doc.y, { continued: true });
  doc.font(FONT_BOLD).fillColor(BRAND.muted).text(fmtMoney(0));
  doc.moveDown(0.4);

  drawTable(doc, {
    columns: statementColumns,
    rowHeight: 28,
    headerHeight: 24,
    rows: [
      { date: '01 Jan 2026', description: 'Tuition Fee — Term 1 2026',  charges: 'K 7,500.00', payments: '—',          balance: 'K 7,500.00' },
      { date: '15 Feb 2026', description: 'Payment · Bank Transfer',    charges: '—',           payments: 'K 7,500.00', balance: 'K 0.00'     },
    ],
  });

  drawTotals(doc, [
    { label: 'Total Outstanding (all children)', value: fmtMoney(3500), bold: true, color: BRAND.navy },
  ]);

  if (qr) drawVerificationBlock(doc, qr);
  drawFooter(doc, {
    schoolName: SCHOOL.name,
    docLabel: 'FAM-2026-ABCDEF12',
    tagLine: `Generated ${fmtDate(new Date())} · Family account statement`,
  });
  return save(doc, 'test_family_stmt.pdf');
}

// ── 5. PAYSLIP ───────────────────────────────────────────────────────────────
async function genPayslip() {
  const qr  = await qrPng('https://pebblescollege.edu.zm/verify/PSL-2026-ABCDEF12');
  const doc = newDoc();
  const marginX  = MARGIN;
  const pageW    = doc.page.width;
  const contentW = pageW - marginX * 2;

  const fmt = v => parseFloat(v || 0).toLocaleString('en-ZM', { minimumFractionDigits: 2 });

  drawPageHeader(doc, {
    schoolName: SCHOOL.name, schoolAddress: SCHOOL.address, schoolContact: SCHOOL.contact,
    docTitle: 'PAYSLIP', docRef: 'PSL-2026-OCT-10001',
  });

  // Meta grid
  const metaY = doc.y;
  const metaR = Math.round(pageW * 0.537);
  const metaLW = metaR - marginX - 10;
  const metaRW = pageW - marginX - metaR - 4;
  const rowPitch = 46;

  drawLabelValue(doc, 'Employee Name',   'Mr. Bwalya Tembo',     marginX, metaY,              metaLW);
  drawLabelValue(doc, 'Payroll No.',     'PSL-2026-OCT-10001',   metaR,   metaY,              metaRW);
  drawLabelValue(doc, 'Employee No.',    'EMP-10001',             marginX, metaY + rowPitch,   metaLW);
  drawLabelValue(doc, 'Pay Period',      'October 2026',          metaR,   metaY + rowPitch,   metaRW);
  drawLabelValue(doc, 'Department',      'Teaching Staff',        marginX, metaY + rowPitch*2, metaLW);
  drawLabelValue(doc, 'Date Processed',  fmtDate(new Date()),     metaR,   metaY + rowPitch*2, metaRW);
  doc.y = metaY + rowPitch * 3 + 8;

  // Net Pay box
  drawKeyFigureBox(doc, { label: 'Net Pay', amount: 14820 });

  // Earnings | Deductions columns
  {
    const halfW  = (contentW - 16) / 2;
    const leftX  = marginX;
    const rightX = marginX + halfW + 16;
    const colTopY = doc.y;
    const maxItems = 4;
    const totalRowY = colTopY + 18 + maxItems * 22;

    const drawCol = (x, w, heading, items, totalLabel, totalValue) => {
      let y = colTopY;
      doc.font(FONT_BOLD).fontSize(8.5).fillColor(BRAND.blue)
        .text(heading, x, y, { lineBreak: false });
      y += 18;
      items.forEach(item => {
        doc.font(FONT_REG).fontSize(9.5).fillColor(BRAND.slate)
          .text(item.label, x, y, { width: w * 0.62, lineBreak: false });
        doc.font(FONT_REG).fontSize(9.5).fillColor(BRAND.navy)
          .text(item.value, x + w * 0.62, y, { width: w * 0.38, align: 'right', lineBreak: false });
        y += 22;
      });
      doc.moveTo(x, totalRowY).lineTo(x + w, totalRowY).lineWidth(0.4).strokeColor(BRAND.border).stroke();
      const tY = totalRowY + 6;
      doc.font(FONT_BOLD).fontSize(9.5).fillColor(BRAND.navy)
        .text(totalLabel, x, tY, { width: w * 0.62, lineBreak: false });
      doc.font(FONT_BOLD).fontSize(9.5).fillColor(BRAND.navy)
        .text(totalValue, x + w * 0.62, tY, { width: w * 0.38, align: 'right', lineBreak: false });
      return tY + 22;
    };

    const saved = doc.y;
    const afterL = drawCol(leftX, halfW, 'EARNINGS', [
      { label: 'Basic salary',              value: 'K ' + fmt(12000) },
      { label: 'Housing allowance',         value: 'K ' + fmt(2000)  },
      { label: 'Transport allowance',       value: 'K ' + fmt(800)   },
      { label: 'Responsibility allow.',     value: 'K ' + fmt(500)   },
    ], 'Gross pay', 'K ' + fmt(15300));
    doc.y = saved;
    const afterR = drawCol(rightX, halfW, 'DEDUCTIONS', [
      { label: 'NAPSA - employee',  value: 'K ' + fmt(306)  },
      { label: 'PAYE',              value: 'K ' + fmt(174)  },
    ], 'Total deductions', 'K ' + fmt(480));
    doc.y = Math.max(afterL, afterR) + 12;
  }

  doc.moveTo(marginX, doc.y).lineTo(pageW - marginX, doc.y).lineWidth(0.5).strokeColor(BRAND.border).stroke();
  doc.y += 14;

  // Payment details
  {
    const col2X = marginX + contentW / 2;
    doc.font(FONT_BOLD).fontSize(8).fillColor(BRAND.blue)
      .text('PAYMENT DETAILS', marginX, doc.y, { lineBreak: false });
    doc.y += 14;
    doc.font(FONT_REG).fontSize(7.5).fillColor(BRAND.muted)
      .text('PAYMENT METHOD', marginX, doc.y, { lineBreak: false });
    doc.font(FONT_REG).fontSize(7.5).fillColor(BRAND.muted)
      .text('ACCOUNT', col2X, doc.y, { lineBreak: false });
    doc.y += 12;
    doc.font(FONT_BOLD).fontSize(10.5).fillColor(BRAND.navy)
      .text('Bank transfer', marginX, doc.y, { lineBreak: false });
    doc.font(FONT_BOLD).fontSize(10.5).fillColor(BRAND.navy)
      .text('Zanaco / ****5678', col2X, doc.y, { lineBreak: false });
    doc.y += 22;
    doc.moveTo(marginX, doc.y).lineTo(pageW - marginX, doc.y).lineWidth(0.5).strokeColor(BRAND.border).stroke();
    doc.y += 14;
  }

  // YTD section
  {
    const ytdY    = doc.y;
    const ytdColW = contentW / 4;
    const ytdLblY = ytdY + 16;
    const ytdValY = ytdY + 29;
    doc.font(FONT_BOLD).fontSize(8).fillColor(BRAND.blue)
      .text('YEAR TO DATE  /  THROUGH OCTOBER 2026', marginX, ytdY, { lineBreak: false });
    const ytdCols = [
      ['GROSS PAY', 15300 * 10],
      ['NAPSA',     306   * 10],
      ['PAYE',      174   * 10],
      ['NET PAY',   14820 * 10],
    ];
    ytdCols.forEach(([lbl], i) => {
      const x = marginX + ytdColW * i;
      doc.font(FONT_REG).fontSize(7.5).fillColor(BRAND.muted)
        .text(lbl, x, ytdLblY, { width: ytdColW - 8, lineBreak: false });
    });
    ytdCols.forEach(([, val], i) => {
      const x = marginX + ytdColW * i;
      doc.font(FONT_BOLD).fontSize(11).fillColor(BRAND.navy)
        .text(`K ${fmt(val)}`, x, ytdValY, { width: ytdColW - 8, lineBreak: false });
    });
    doc.y = ytdValY + 26;
  }

  if (qr) drawVerificationBlock(doc, qr);
  drawFooter(doc, {
    schoolName: SCHOOL.name,
    docLabel: 'CONFIDENTIAL PAYSLIP',
    tagLine: `System-generated payslip — no signature required · Generated ${fmtDate(new Date())}`,
  });
  return save(doc, 'test_payslip.pdf');
}

// ── Main ─────────────────────────────────────────────────────────────────────
process.on('uncaughtException', err => { console.error('UNCAUGHT:', err); process.exit(1); });
process.on('unhandledRejection', err => { console.error('UNHANDLED REJECTION:', err); process.exit(1); });

(async () => {
  console.log('Generating test PDFs...');
  try { await genInvoice();          } catch(e) { console.error('Invoice error:', e); }
  try { await genReceipt();          } catch(e) { console.error('Receipt error:', e); }
  try { await genStudentStatement(); } catch(e) { console.error('Student stmt error:', e); }
  try { await genFamilyStatement();  } catch(e) { console.error('Family stmt error:', e); }
  try { await genPayslip();          } catch(e) { console.error('Payslip error:', e); }
  console.log('\nAll done — files saved in backend/');
})();
