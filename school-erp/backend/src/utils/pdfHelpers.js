/**
 * Shared PDF helpers for school-issued documents.
 * Implements the approved Pebbles College document design:
 *   - White A4, generous margins
 *   - Thin blue top strip
 *   - Logo upper-left, document title upper-right
 *   - School identity below a fine divider
 *   - Consistent typography, spacing, and accent colour
 */

const path = require('path');

const LOGO_PATH = path.join(__dirname, '..', 'assets', 'logo.png');

const BRAND = {
  navy:      '#0F172A',
  blue:      '#476CB2',   // school blue from approved design
  blueLight: '#EAF0FA',
  slate:     '#475569',
  muted:     '#6B7280',
  border:    '#E2E8F0',
  green:     '#059669',
  red:       '#DC2626',
  amber:     '#D97706',
};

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
 * Draw the page header matching the approved design:
 *   - 6pt blue top strip
 *   - Logo left (≈70pt wide), document title right (bold, large)
 *   - Reference number in blue below title
 *   - School name + address below a thin rule
 *   - Subtitle right-aligned
 *
 * Returns the Y cursor after the header.
 */
function drawPageHeader(doc, { schoolName, schoolAddress, docTitle, docRef, subtitle, isDraft = false, logoW: logoWParam }) {
  const pageW   = doc.page.width;
  const marginX = 50;
  const contentW = pageW - marginX * 2;

  // ── Thin blue top strip (6pt) ────────────────────────────
  doc.rect(0, 0, pageW, 6).fill(BRAND.blue);

  // ── Logo top-left ─────────────────────────────────────────
  const logoTop = 14;
  const logoW   = logoWParam || 72;
  // Scale fit-height proportionally so a larger logoW keeps the logo's aspect ratio
  const logoFitH = Math.round(logoW * 0.72);
  try {
    doc.image(LOGO_PATH, marginX, logoTop, { fit: [logoW, logoFitH] });
  } catch {
    // Logo missing — leave space blank, document still renders
  }

  // ── Document title top-right ──────────────────────────────
  // Title area starts to the right of the logo to prevent any overlap.
  const logoRight  = marginX + logoW + 12;
  const titleAreaW = pageW - marginX - logoRight;
  const titleY     = 14;

  let displayTitle = docTitle;
  if (isDraft) displayTitle = `DRAFT — ${docTitle}`;

  doc.font('Helvetica-Bold').fontSize(22).fillColor(BRAND.navy)
    .text(displayTitle, logoRight, titleY, { width: titleAreaW, align: 'right', lineBreak: false, characterSpacing: 0 });

  // Reference number in blue below title
  doc.font('Helvetica-Bold').fontSize(10).fillColor(BRAND.blue)
    .text(docRef, logoRight, titleY + 28, { width: titleAreaW, align: 'right', lineBreak: false, characterSpacing: 0 });

  // Divider sits at least 10pt below the logo's bottom edge
  const headerBottom = Math.max(78, logoTop + logoFitH + 10);

  // ── Divider line ──────────────────────────────────────────
  doc.moveTo(marginX, headerBottom)
    .lineTo(pageW - marginX, headerBottom)
    .lineWidth(0.5)
    .strokeColor(BRAND.border)
    .stroke();

  // ── School name + address to the RIGHT of logo, subtitle right ──
  // School name starts past the logo column so it never sits on top of it.
  const infoX  = logoRight;
  const infoW  = contentW * 0.52;  // leaves room for subtitle on far right
  const infoY  = headerBottom + 8;

  doc.font('Helvetica-Bold').fontSize(9.5).fillColor(BRAND.navy)
    .text(schoolName || 'Pebbles College International School', infoX, infoY,
      { width: infoW, lineBreak: false, characterSpacing: 0 });

  if (subtitle) {
    doc.font('Helvetica').fontSize(9).fillColor(BRAND.slate)
      .text(subtitle, marginX, infoY, { width: contentW, align: 'right', lineBreak: false, characterSpacing: 0 });
  }

  if (schoolAddress) {
    doc.font('Helvetica').fontSize(8.5).fillColor(BRAND.muted)
      .text(schoolAddress, infoX, infoY + 14, { width: infoW, lineBreak: false, characterSpacing: 0 });
  }

  const afterInfo = infoY + 30;

  // ── Second thin divider ────────────────────────────────────
  doc.moveTo(marginX, afterInfo)
    .lineTo(pageW - marginX, afterInfo)
    .lineWidth(0.5)
    .strokeColor(BRAND.border)
    .stroke();

  doc.y = afterInfo + 18;
  return doc.y;
}

/**
 * Draw a two-column label/value pair.
 * Used for the meta info grid (Student, Invoice Date, etc.)
 */
function drawLabelValue(doc, label, value, x, y, w) {
  doc.font('Helvetica').fontSize(7.5).fillColor(BRAND.muted)
    .text(label.toUpperCase(), x, y, { width: w, characterSpacing: 0.4, lineBreak: false });
  // PDFKit skips writing '0 Tc' when characterSpacing is 0; explicit reset needed.
  doc.addContent('0 Tc');
  doc.font('Helvetica-Bold').fontSize(10.5).fillColor(BRAND.navy)
    .text(value || '—', x, y + 11, { width: w, lineBreak: false });
  return y + 30;
}

/**
 * Draw the prominent key-figure box with a left blue accent bar.
 * Used for Balance Due / Amount Received / Net Pay.
 *
 * @returns Y cursor after the box
 */
function drawKeyFigureBox(doc, { label, amount, statusLabel, statusColor, note }) {
  const pageW    = doc.page.width;
  const marginX  = 50;
  const contentW = pageW - marginX * 2;
  const boxH     = 66;
  const boxY     = doc.y;

  // Light background
  doc.roundedRect(marginX, boxY, contentW, boxH, 4)
    .fill(BRAND.blueLight);

  // Left accent bar
  doc.rect(marginX, boxY, 4, boxH).fill(BRAND.blue);

  // Label
  doc.font('Helvetica-Bold').fontSize(8).fillColor(BRAND.blue)
    .text(label.toUpperCase(), marginX + 16, boxY + 10, { characterSpacing: 0.5, lineBreak: false });
  doc.addContent('0 Tc');

  // Amount
  doc.font('Helvetica-Bold').fontSize(24).fillColor(BRAND.navy)
    .text(fmtMoney(amount), marginX + 16, boxY + 23, { lineBreak: false });

  // Status label (right-aligned)
  if (statusLabel) {
    const col = statusColor || BRAND.blue;
    doc.font('Helvetica-Bold').fontSize(10).fillColor(col)
      .text(statusLabel, marginX + contentW * 0.55, boxY + 20, { width: contentW * 0.4, align: 'right', lineBreak: false, characterSpacing: 0 });
  }

  // Note below status
  if (note) {
    doc.font('Helvetica').fontSize(8).fillColor(BRAND.slate)
      .text(note, marginX + contentW * 0.55, boxY + 38, { width: contentW * 0.4, align: 'right', lineBreak: false, characterSpacing: 0 });
  }

  doc.y = boxY + boxH + 18;
  return doc.y;
}

/**
 * Draw a table with a blue-labelled header row and alternating body rows.
 * columns: [{ label, key, width (fraction of contentW), align }]
 * rows: array of objects
 */
function drawTable(doc, { columns, rows, yStart }) {
  const pageW    = doc.page.width;
  const marginX  = 50;
  const contentW = pageW - marginX * 2;
  let y = yStart !== undefined ? yStart : doc.y;

  // Header
  doc.rect(marginX, y, contentW, 22).fill(BRAND.blueLight);
  doc.moveTo(marginX, y).lineTo(pageW - marginX, y).lineWidth(0.5).strokeColor(BRAND.blue).stroke();
  doc.moveTo(marginX, y + 22).lineTo(pageW - marginX, y + 22).lineWidth(0.5).strokeColor(BRAND.blue).stroke();

  let xCursor = marginX + 8;
  for (const col of columns) {
    const colW = contentW * col.width - 8;
    doc.font('Helvetica-Bold').fontSize(8).fillColor(BRAND.blue)
      .text(col.label.toUpperCase(), xCursor, y + 7, { width: colW, align: col.align || 'left', characterSpacing: 0.4, lineBreak: false });
    xCursor += contentW * col.width;
  }
  y += 22;
  doc.addContent('0 Tc');  // header set 0.4 Tc; reset before body rows

  // Body rows
  rows.forEach((row, idx) => {
    const rowH = 28;

    // Page break check
    if (y + rowH > doc.page.height - 80) {
      doc.addPage();
      y = 40;
      // Repeat header
      doc.rect(marginX, y, contentW, 22).fill(BRAND.blueLight);
      let hx = marginX + 8;
      for (const col of columns) {
        const cw = contentW * col.width - 8;
        doc.font('Helvetica-Bold').fontSize(8).fillColor(BRAND.blue)
          .text(col.label.toUpperCase(), hx, y + 7, { width: cw, align: col.align || 'left', characterSpacing: 0.4, lineBreak: false });
        hx += contentW * col.width;
      }
      y += 22;
      doc.addContent('0 Tc');
    }

    const bg = idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
    doc.rect(marginX, y, contentW, rowH).fill(bg);
    doc.moveTo(marginX, y + rowH).lineTo(pageW - marginX, y + rowH).lineWidth(0.3).strokeColor(BRAND.border).stroke();

    let rx = marginX + 8;
    for (const col of columns) {
      const cw   = contentW * col.width - 8;
      const val  = String(row[col.key] ?? '');
      const bold = col.bold || false;
      // Reset characterSpacing — header sets 0.4 and PDFKit persists it
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5).fillColor(BRAND.navy)
        .text(val, rx, y + 9, { width: cw, align: col.align || 'left', lineBreak: false, characterSpacing: 0 });
      rx += contentW * col.width;
    }
    y += rowH;
  });

  doc.y = y + 8;
  return doc.y;
}

/**
 * Draw a right-aligned totals block.
 * rows: [{ label, value, bold, color }]
 */
function drawTotals(doc, rows) {
  const pageW    = doc.page.width;
  const marginX  = 50;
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
    doc.font(row.bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(row.bold ? 11 : 10)
      .fillColor(row.color || (row.bold ? BRAND.navy : BRAND.slate))
      .text(row.label, totX, y, { width: totW * 0.55, lineBreak: false, characterSpacing: 0 });
    doc.font(row.bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(row.bold ? 11 : 10)
      .fillColor(row.color || (row.bold ? BRAND.navy : BRAND.slate))
      .text(row.value, totX + totW * 0.55, y, { width: totW * 0.45 - 8, align: 'right', lineBreak: false, characterSpacing: 0 });
    y += rowH;
  }

  doc.y = y + 10;
}

/**
 * Draw the verification QR block at the bottom-right of the page.
 * @param {object} doc — PDFDocument
 * @param {Buffer} qrPng — PNG buffer from QRCode.toBuffer
 * @param {boolean} isDraft — show DEMO label instead of live URL
 */
function drawVerificationBlock(doc, qrPng, isDraft = false) {
  const pageW    = doc.page.width;
  const marginX  = 50;
  const contentW = pageW - marginX * 2;
  const blockW   = 140;
  const blockH   = 70;
  const blockX   = pageW - marginX - blockW;
  const blockY   = doc.y;

  // QR image (right-most portion)
  const qrSize = 58;
  const qrX    = blockX + blockW - qrSize - 2;
  const qrY    = blockY + 4;
  doc.image(qrPng, qrX, qrY, { width: qrSize, height: qrSize });

  // Labels to the left of the QR (reset Tc — previous section may have set tracking > 0)
  doc.addContent('0 Tc');
  const lblX = blockX;
  const lblW = blockW - qrSize - 8;
  doc.font('Helvetica-Bold').fontSize(8).fillColor(BRAND.blue)
    .text('Scan to verify', lblX, blockY + 8, { width: lblW, align: 'right', lineBreak: false });
  doc.font('Helvetica').fontSize(7.5).fillColor(BRAND.slate)
    .text('School-issued document', lblX, blockY + 22, { width: lblW, align: 'right', lineBreak: false, characterSpacing: 0 });
  if (isDraft) {
    doc.font('Helvetica-Bold').fontSize(7).fillColor(BRAND.amber)
      .text('DEMO / NOT LIVE', lblX, blockY + 35, { width: lblW, align: 'right', lineBreak: false, characterSpacing: 0 });
  }

  doc.y = Math.max(doc.y, blockY + blockH);
}

/**
 * Draw the page footer bar.
 * schoolName — left
 * docLabel   — right (e.g. "FEE INVOICE / 01")
 * tagLine    — small print below
 */
function drawFooter(doc, { schoolName, docLabel, tagLine }) {
  const pageW   = doc.page.width;
  const pageH   = doc.page.height;
  const marginX = 50;
  const contentW = pageW - marginX * 2;
  const footerY  = pageH - 36;

  doc.moveTo(marginX, footerY).lineTo(pageW - marginX, footerY).lineWidth(0.5).strokeColor(BRAND.border).stroke();
  doc.addContent('0 Tc');

  doc.font('Helvetica-Bold').fontSize(8).fillColor(BRAND.navy)
    .text(schoolName || 'Pebbles College International School', marginX, footerY + 6, { lineBreak: false });
  doc.font('Helvetica').fontSize(8).fillColor(BRAND.slate)
    .text(docLabel || '', marginX, footerY + 6, { width: contentW, align: 'right', lineBreak: false, characterSpacing: 0 });

  if (tagLine) {
    doc.font('Helvetica').fontSize(7).fillColor(BRAND.muted)
      .text(tagLine, marginX, footerY + 18, { width: contentW, lineBreak: false, characterSpacing: 0 });
  }
}

module.exports = {
  BRAND,
  LOGO_PATH,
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
