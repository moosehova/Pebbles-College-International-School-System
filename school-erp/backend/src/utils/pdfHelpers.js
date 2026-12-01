/**
 * Shared PDF helpers for school-issued documents.
 * Pebbles College International School — approved document design.
 * A4 portrait, 44pt margins, 150pt logo, 4pt top strip.
 */

const path = require('path');

const LOGO_PATH = path.join(__dirname, '..', 'assets', 'logo.png');

const MARGIN = 44;

const BRAND = {
  navy:   '#192C46',
  blue:   '#3D55A2',
  bg:     '#F5F7FA',
  slate:  '#64748B',
  muted:  '#6B7280',
  border: '#DFE5EC',
  green:  '#059669',
  red:    '#DC2626',
  amber:  '#D97706',
};

// PDFKit's built-in fonts (no external files required — embedded in every PDF viewer).
// WOFF2 files are not supported by PDFKit/Fontkit; Helvetica is reliable cross-platform.
const FONT_REG  = 'Helvetica';
const FONT_BOLD = 'Helvetica-Bold';

function registerFonts(_doc) { /* built-in fonts need no registration */ }

/** Format a number as "K 6,250.00" */
function fmtMoney(n) {
  const v = parseFloat(n) || 0;
  return `K ${v.toLocaleString('en-ZM', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Format a Date/string as "01 November 2026" */
function fmtDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });
}

/**
 * Draw the approved page header.
 *
 * Layout (all values in pt, matching reference geometry):
 *   y=0      4pt #3D55A2 top strip
 *   y=39.53  Logo left:44, width:150 (aspect 2048:771 ≈ 56.5pt tall)
 *   y=45     Document title right-aligned, 18pt (14pt for long titles)
 *   y=75     "Reference: docRef" right-aligned, 8pt
 *   y=119    School name left:44, 10pt bold
 *   y=138    School address, 8pt
 *   y=153    School contact (phone/email), 8pt
 *   y=177    Full-width divider
 *   doc.y=199 (start of meta field section)
 *
 * @param {object} opts
 *   schoolName    — school name from settings
 *   schoolAddress — address line only
 *   schoolContact — phone / email line (optional)
 *   docTitle      — e.g. 'FEE INVOICE'
 *   docRef        — document number
 *   titleSize     — override font size (default auto: 14pt if title > 12 chars else 18pt)
 *   isDraft       — prefixes title with 'DRAFT — '
 */
function drawPageHeader(doc, { schoolName, schoolAddress, schoolContact, docTitle, docRef, titleSize, isDraft = false }) {
  const pageW    = doc.page.width;
  const marginX  = MARGIN;
  const contentW = pageW - marginX * 2;

  // 4pt blue top strip
  doc.rect(0, 0, pageW, 4).fill(BRAND.blue);

  // Logo: 150pt wide, natural aspect 2048:771 ≈ 56.5pt tall
  const logoW = 150;
  try {
    doc.image(LOGO_PATH, marginX, 39.53, { width: logoW });
  } catch { /* logo missing — document still renders */ }

  // Document title: right-aligned at y=45
  const tSize = titleSize || (docTitle.length > 12 ? 14 : 18);
  const displayTitle = isDraft ? `DRAFT — ${docTitle}` : docTitle;
  doc.font(FONT_BOLD).fontSize(tSize).fillColor(BRAND.navy)
    .text(displayTitle, marginX, 45, { width: contentW, align: 'right', lineBreak: false, characterSpacing: 0 });

  // Reference line: right-aligned at y=75
  doc.font(FONT_REG).fontSize(8).fillColor(BRAND.slate)
    .text(`Reference: ${docRef || '—'}`, marginX, 75, { width: contentW, align: 'right', lineBreak: false, characterSpacing: 0 });

  // School name: left at y=119
  doc.font(FONT_BOLD).fontSize(10).fillColor(BRAND.navy)
    .text(schoolName || 'Pebbles College International School', marginX, 119, { lineBreak: false, characterSpacing: 0 });

  // School address: y=138
  if (schoolAddress) {
    doc.font(FONT_REG).fontSize(8).fillColor(BRAND.slate)
      .text(schoolAddress, marginX, 138, { lineBreak: false, characterSpacing: 0 });
  }

  // School contact (phone/email): y=153
  if (schoolContact) {
    doc.font(FONT_REG).fontSize(8).fillColor(BRAND.slate)
      .text(schoolContact, marginX, 153, { lineBreak: false, characterSpacing: 0 });
  }

  // Divider: y=177
  doc.moveTo(marginX, 177).lineTo(pageW - marginX, 177)
    .lineWidth(0.5).strokeColor(BRAND.border).stroke();

  doc.y = 199;
  return doc.y;
}

/**
 * Draw a label/value pair for the meta info grid.
 * Row pitch: 46pt (matching reference geometry).
 * Label:  7.2pt bold slate, uppercase
 * Value:  10.5pt bold navy
 * Underline at y+29
 */
function drawLabelValue(doc, label, value, x, y, w) {
  doc.font(FONT_BOLD).fontSize(7.2).fillColor(BRAND.slate)
    .text(label.toUpperCase(), x, y, { width: w, lineBreak: false });
  doc.font(FONT_BOLD).fontSize(10.5).fillColor(BRAND.navy)
    .text(String(value || '—'), x, y + 14, { width: w, lineBreak: false, characterSpacing: 0 });
  doc.moveTo(x, y + 29).lineTo(x + w, y + 29).lineWidth(0.3).strokeColor(BRAND.border).stroke();
  return y + 46;
}

/**
 * Draw the prominent key-figure box (flat #F5F7FA background).
 * Box height: 66pt
 * Label: 7.5pt bold slate at boxY+11
 * Amount: 18pt bold navy at boxY+26
 * Currency: right-aligned at boxY+37
 * Optional note: smaller text at boxY+49 (e.g. draft warning)
 */
function drawKeyFigureBox(doc, { label, amount, note }) {
  const pageW    = doc.page.width;
  const marginX  = MARGIN;
  const contentW = pageW - marginX * 2;
  const boxH     = 66;
  const boxY     = doc.y;

  doc.rect(marginX, boxY, contentW, boxH).fill(BRAND.bg);

  doc.font(FONT_BOLD).fontSize(7.5).fillColor(BRAND.slate)
    .text(label.toUpperCase(), marginX + 14, boxY + 11, { lineBreak: false });

  doc.font(FONT_BOLD).fontSize(18).fillColor(BRAND.navy)
    .text(fmtMoney(amount), marginX + 14, boxY + 26, { lineBreak: false });

  if (note) {
    doc.font(FONT_REG).fontSize(7.5).fillColor(BRAND.slate)
      .text(note, marginX + 14, boxY + 49, { lineBreak: false });
  } else {
    doc.font(FONT_REG).fontSize(8).fillColor(BRAND.slate)
      .text('Currency: ZMW', marginX, boxY + 37, { width: contentW - 4, align: 'right', lineBreak: false });
  }

  doc.y = boxY + boxH + 14;
  return doc.y;
}

/**
 * Draw a table with a grey header row and white body rows.
 * Columns: [{ label, key, width (fraction of contentW), align, bold }]
 * Rows: array of objects
 * Header: 27pt tall, #F5F7FA bg, 7pt bold slate labels
 * Body rows: 34pt tall, white bg, 0.3pt DFE5EC bottom borders
 */
function drawTable(doc, { columns, rows, yStart, rowHeight, headerHeight }) {
  const pageW    = doc.page.width;
  const marginX  = MARGIN;
  const contentW = pageW - marginX * 2;
  const hdrH     = headerHeight || 27;
  const rowH     = rowHeight    || 34;
  let y = yStart !== undefined ? yStart : doc.y;

  const drawHeader = (atY) => {
    doc.rect(marginX, atY, contentW, hdrH).fill(BRAND.bg);
    doc.moveTo(marginX, atY).lineTo(pageW - marginX, atY).lineWidth(0.4).strokeColor(BRAND.border).stroke();
    doc.moveTo(marginX, atY + hdrH).lineTo(pageW - marginX, atY + hdrH).lineWidth(0.4).strokeColor(BRAND.border).stroke();
    let hx = marginX;
    for (const col of columns) {
      const cw = contentW * col.width - 8;
      doc.font(FONT_BOLD).fontSize(7).fillColor(BRAND.slate)
        .text(col.label.toUpperCase(), hx + 4, atY + 10, { width: cw, align: col.align || 'left', lineBreak: false });
      hx += contentW * col.width;
    }
    return atY + hdrH;
  };

  y = drawHeader(y);

  rows.forEach((row) => {
    if (y + rowH > doc.page.height - 80) {
      doc.addPage();
      y = drawHeader(40);
    }

    doc.rect(marginX, y, contentW, rowH).fill('#FFFFFF');
    doc.moveTo(marginX, y + rowH).lineTo(pageW - marginX, y + rowH).lineWidth(0.3).strokeColor(BRAND.border).stroke();

    let rx = marginX;
    for (const col of columns) {
      const cw  = contentW * col.width - 8;
      const val = String(row[col.key] ?? '');
      doc.font(col.bold ? FONT_BOLD : FONT_REG).fontSize(9.5).fillColor(BRAND.navy)
        .text(val, rx + 4, y + 12, { width: cw, align: col.align || 'left', lineBreak: false });
      rx += contentW * col.width;
    }
    y += rowH;
  });

  doc.y = y + 8;
  return doc.y;
}

/**
 * Draw a right-aligned totals block.
 * rows: [{ label, value, bold, color, divider }]
 */
function drawTotals(doc, rows) {
  const pageW    = doc.page.width;
  const marginX  = MARGIN;
  const contentW = pageW - marginX * 2;
  const totX     = marginX + contentW * 0.5;
  const totW     = contentW * 0.5;
  let y = doc.y;

  for (const row of rows) {
    if (row.divider) {
      doc.moveTo(totX, y).lineTo(pageW - marginX, y).lineWidth(0.5).strokeColor(BRAND.border).stroke();
      y += 6;
      continue;
    }
    const rowH = 20;
    doc.font(row.bold ? FONT_BOLD : FONT_REG)
      .fontSize(row.bold ? 11 : 10)
      .fillColor(row.color || (row.bold ? BRAND.navy : BRAND.slate))
      .text(row.label, totX, y, { width: totW * 0.55, lineBreak: false });
    doc.font(row.bold ? FONT_BOLD : FONT_REG)
      .fontSize(row.bold ? 11 : 10)
      .fillColor(row.color || (row.bold ? BRAND.navy : BRAND.slate))
      .text(row.value, totX + totW * 0.55, y, { width: totW * 0.45 - 8, align: 'right', lineBreak: false });
    y += rowH;
  }

  doc.y = y + 10;
}

/**
 * Draw the school document verification QR block.
 * QR: 63×63pt, right edge at page right minus 44pt margin.
 * Verification text: left-justified to the left of the QR, right-aligned.
 */
function drawVerificationBlock(doc, qrPng) {
  const pageW    = doc.page.width;
  const marginX  = MARGIN;
  const contentW = pageW - marginX * 2;
  const qrSize   = 63;

  // Reserve the fixed footer (drawFooter starts at page height - 36pt), but
  // keep the verification block on this page when it fits above that footer.
  // The previous 50pt + 16pt safety allowance forced a mostly blank second
  // page for otherwise one-page payslips.
  const footerTop = doc.page.height - 36;
  const footerGap = 8;
  const blockGap = 8;
  if (doc.y + qrSize + blockGap > footerTop - footerGap) {
    doc.addPage();
    doc.y = 40;
  }

  const blockY = doc.y;
  const qrX    = pageW - marginX - qrSize;

  doc.image(qrPng, qrX, blockY, { width: qrSize, height: qrSize });

  const textW = qrX - marginX - 8;
  doc.font(FONT_BOLD).fontSize(8).fillColor(BRAND.blue)
    .text('Scan to verify', marginX, blockY + 10, { width: textW, align: 'right', lineBreak: false });
  doc.font(FONT_REG).fontSize(7.5).fillColor(BRAND.slate)
    .text('School-issued document', marginX, blockY + 24, { width: textW, align: 'right', lineBreak: false });

  doc.y = Math.max(doc.y, blockY + qrSize + 8);
}

/**
 * Draw the page footer.
 * schoolName — left
 * docLabel   — right
 * tagLine    — small print below
 */
function drawFooter(doc, { schoolName, docLabel, tagLine }) {
  const pageW    = doc.page.width;
  const pageH    = doc.page.height;
  const marginX  = MARGIN;
  const contentW = pageW - marginX * 2;
  const footerY  = pageH - 36;

  doc.moveTo(marginX, footerY).lineTo(pageW - marginX, footerY).lineWidth(0.5).strokeColor(BRAND.border).stroke();

  doc.font(FONT_BOLD).fontSize(8).fillColor(BRAND.navy)
    .text(schoolName || 'Pebbles College International School', marginX, footerY + 6, { width: Math.round(contentW * 0.6), lineBreak: false });
  doc.font(FONT_REG).fontSize(8).fillColor(BRAND.slate)
    .text(docLabel || '', marginX, footerY + 6, { width: contentW, align: 'right', lineBreak: false });

  if (tagLine) {
    doc.font(FONT_REG).fontSize(7).fillColor(BRAND.muted)
      .text(tagLine, marginX, footerY + 18, { width: contentW, lineBreak: false });
  }
}

module.exports = {
  MARGIN,
  BRAND,
  LOGO_PATH,
  FONT_REG,
  FONT_BOLD,
  registerFonts,
  fmtMoney,
  fmtDate,
  drawPageHeader,
  drawLabelValue,
  drawKeyFigureBox,
  drawTable,
  drawTotals,
  drawVerificationBlock,
  drawFooter,
};
