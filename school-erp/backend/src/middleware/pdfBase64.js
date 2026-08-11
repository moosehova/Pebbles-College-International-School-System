// Serves PDF responses as base64 inside a JSON envelope, for in-page requests
// that must not look like a PDF download.
//
// Why this exists: download managers and PDF-handling extensions intercept PDF
// responses to take them over. Internet Download Manager is the one that bit
// us: it matches on the URL extension (its own dialog showed the pattern
// `http://localhost:5173/api/*.pdf`) and CANCELS the page's request to grab the
// file itself. Adobe Acrobat and friends do the same thing a layer down, keyed
// on `Content-Type: application/pdf`. Either way the page is left with nothing.
//
// The symptom is maddening to diagnose: the server sends a perfectly valid
// 10KB PDF, the browser's own Download works fine (the interceptor downloads it
// successfully — that's the point of it), but every in-page read — blob URL,
// Blob.arrayBuffer(), even FileReader — yields zero bytes, so pdf.js reports
// "The PDF file is empty".
//
// Nothing on the frontend can defeat that; the request is dead before any
// JavaScript runs. So a preview request must look like neither a PDF URL nor a
// PDF response. Both halves matter — fixing only the content type still leaves
// IDM matching on `*.pdf`:
//
//   1. URL      — the client asks for `…/receipt.pdfdata`, rewritten to
//                 `.pdf` here so routes stay untouched.
//   2. Response — base64 in a JSON body, so content-type hooks miss it too.
//
// Base64 costs ~33% more bytes, irrelevant for documents this size.
//
// Applies to every PDF endpoint at once (receipts, payslips, report cards)
// without touching a single route: the routes still just pipe PDFKit to `res`.
const DATA_SUFFIX = '.pdfdata';

module.exports = function pdfBase64(req, res, next) {
  // Rewrite before routing so `/receipt.pdfdata` reaches the `/receipt.pdf`
  // handler. Anchored to the path so a query string can't be clobbered.
  const isDataRequest = req.path.endsWith(DATA_SUFFIX);
  if (isDataRequest) req.url = req.url.replace(DATA_SUFFIX, '.pdf');

  if (!isDataRequest && req.get('X-Pdf-Base64') !== '1') return next();

  const chunks = [];
  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);

  const collect = (chunk, enc) => {
    if (!chunk || typeof chunk === 'function') return;
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof enc === 'string' ? enc : undefined));
  };

  res.write = function (chunk, enc, cb) {
    collect(chunk, enc);
    const done = typeof enc === 'function' ? enc : cb;
    if (done) done();
    return true;
  };

  res.end = function (chunk, enc, cb) {
    collect(chunk, enc);
    res.write = origWrite;
    res.end = origEnd;

    const body = Buffer.concat(chunks);

    // Only rewrap actual PDFs. Error responses (a JSON 404/500 from the route)
    // must pass through untouched so the client still sees the real status.
    if (!body.subarray(0, 4).equals(Buffer.from('%PDF'))) {
      return origEnd(body, cb);
    }

    const filename = String(res.getHeader('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'document.pdf';
    res.removeHeader('Content-Disposition');
    res.removeHeader('Content-Length');
    res.setHeader('Content-Type', 'application/json');
    return origEnd(JSON.stringify({ filename, data: body.toString('base64') }), cb);
  };

  next();
};
