import { useEffect, useRef, useState } from 'react'
import { X, Download, Loader2, ExternalLink } from 'lucide-react'
import * as pdfjsLib from 'pdfjs-dist'
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

// pdf.js already has an automatic, built-in fallback to main-thread ("fake
// worker") rendering if the real Worker script fails to load for any reason
// — confirmed by reading its source (PDFWorker#_initialize catches worker
// construction/message errors and calls _setupFakeWorker()). So workerSrc
// must still be set (pdf.js throws immediately if it's missing — there is
// no supported "disableWorker" flag in this version), but a broken/blocked
// worker script should already degrade gracefully on its own without this
// needing to do anything extra.
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker

// Renders every page onto a <canvas> ourselves via pdf.js instead of handing
// the PDF to the browser's native viewer (iframe/object/direct navigation).
// That native path is unreliable in practice: many browsers/orgs have
// "Download PDF files instead of automatically opening them" turned on,
// which silently forces a download no matter how the PDF is embedded —
// confirmed directly (a raw top-level navigation to a PDF endpoint still
// triggered a forced download instead of rendering). Canvas rendering never
// asks the browser to natively handle a `application/pdf` resource at all,
// so that setting can't intercept it. There is deliberately no "fall back to
// iframe on timeout" here — that fallback is exactly what silently broke
// this before: a slow-but-working canvas render would get abandoned and
// handed to the same broken native path.
export default function PdfPreviewModal({ open, loading, blobUrl, pdfData, diag, filename, onClose, onDownload }) {
  const containerRef = useRef(null)
  const [renderError, setRenderError] = useState(false)
  const [renderErrorDetail, setRenderErrorDetail] = useState('')
  const [rendering, setRendering] = useState(false)

  useEffect(() => {
    if (!open || !pdfData || !containerRef.current) return
    let cancelled = false
    const container = containerRef.current
    container.innerHTML = ''
    setRenderError(false)
    setRendering(true)

    // Pass raw bytes directly — pdf.js's own URL-based/Range-request-style
    // blob: URL loader fails silently in some browser configurations (returns
    // zero bytes even though the identical blob downloads fine via <a href>).
    // Passing { data: Uint8Array } bypasses that fetch path entirely.
    // .slice() creates a fresh copy — pdf.js transfers (not copies) the
    // underlying ArrayBuffer to the Worker via postMessage, which detaches it.
    // Passing the original Uint8Array a second time (e.g. on re-render) would
    // throw "ArrayBuffer is already detached". slice() is a cheap memcopy.
    pdfjsLib.getDocument({ data: pdfData.slice() }).promise.then(async (pdf) => {
      for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        if (cancelled) return
        const page = await pdf.getPage(pageNum)
        const viewport = page.getViewport({ scale: 1.5 })
        const canvas = document.createElement('canvas')
        canvas.width = viewport.width
        canvas.height = viewport.height
        canvas.style.display = 'block'
        canvas.style.margin = '0 auto 12px'
        canvas.style.boxShadow = '0 2px 12px rgba(0,0,0,.35)'
        canvas.style.background = '#fff'
        canvas.style.maxWidth = '100%'
        canvas.style.height = 'auto'
        if (cancelled) return
        container.appendChild(canvas)
        const ctx = canvas.getContext('2d')
        await page.render({ canvasContext: ctx, viewport }).promise
      }
      if (!cancelled) setRendering(false)
    }).catch((err) => {
      console.error('PDF preview render failed:', err)
      if (!cancelled) { setRenderError(true); setRenderErrorDetail(err?.message || String(err)); setRendering(false) }
    })

    return () => { cancelled = true }
  }, [open, pdfData])

  if (!open) return null

  const showCanvas = !loading && pdfData && !renderError

  return (
    <div
      onClick={onClose}
      className="pdf-preview-overlay"
      style={{
        position: 'fixed', inset: 0, background: 'rgba(15,23,42,.55)', zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="pdf-preview-card"
        style={{
          background: 'var(--card)', borderRadius: 12, width: '100%', maxWidth: 780, height: '88vh',
          display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 20px 60px rgba(0,0,0,.3)',
        }}
      >
        <div className="pdf-preview-header" style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>Document preview</div>
            <div style={{ fontSize: 11, color: 'var(--muted)' }}>{filename}</div>
          </div>
          <div className="flex gap-2">
            {blobUrl && (
              <button className="btn btn-ghost btn-sm" onClick={() => window.open(blobUrl, '_blank', 'noopener')}>
                <ExternalLink size={13} strokeWidth={2} /> Open in new tab
              </button>
            )}
            <button className="btn btn-primary btn-sm" onClick={onDownload} disabled={loading || !blobUrl}>
              <Download size={13} strokeWidth={2} /> Download
            </button>
            <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} strokeWidth={2} /></button>
          </div>
        </div>
        <div style={{ flex: 1, background: '#525659', overflowY: 'auto', padding: showCanvas ? '20px' : 0 }}>
          {loading ? (
            <div style={{ height: '100%', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
              <Loader2 size={24} strokeWidth={2} className="spin" />
              <span style={{ fontSize: 12 }}>Generating preview…</span>
            </div>
          ) : !pdfData ? (
            <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 12 }}>Unable to load preview</div>
          ) : renderError ? (
            <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, color: '#fff', fontSize: 12, padding: 24, textAlign: 'center' }}>
              <span>Couldn't render a preview of this document.</span>
              {renderErrorDetail && <code style={{ fontSize: 10, color: '#FCA5A5', maxWidth: 500, wordBreak: 'break-word' }}>{renderErrorDetail}</code>}
              {diag && <code style={{ fontSize: 10, color: '#FDE68A', maxWidth: 500, wordBreak: 'break-word' }}>{diag}</code>}
              <button className="btn btn-primary btn-sm" onClick={onDownload}><Download size={13} strokeWidth={2} /> Download instead</button>
            </div>
          ) : (
            <>
              {rendering && (
                <div style={{ color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 20, fontSize: 12 }}>
                  <Loader2 size={16} strokeWidth={2} className="spin" /> Rendering…
                </div>
              )}
              <div ref={containerRef} />
            </>
          )}
        </div>
      </div>
    </div>
  )
}
