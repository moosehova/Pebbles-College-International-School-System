import { useEffect, useRef, useState } from 'react'
import { X, Download, Loader2 } from 'lucide-react'
import * as pdfjsLib from 'pdfjs-dist'
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker

const RENDER_TIMEOUT_MS = 20000

export default function PdfPreviewModal({ open, loading, blobUrl, filename, onClose, onDownload }) {
  const containerRef = useRef(null)
  const [renderError, setRenderError] = useState(false)
  const [useFallback, setUseFallback] = useState(false)

  useEffect(() => {
    if (!open || !blobUrl) return
    setRenderError(false)
    setUseFallback(false)
  }, [open, blobUrl])

  useEffect(() => {
    if (!open || !blobUrl || useFallback || !containerRef.current) return
    let cancelled = false
    let firstPageRendered = false
    const container = containerRef.current
    container.innerHTML = ''

    const timeoutId = setTimeout(() => {
      if (!cancelled && !firstPageRendered) { cancelled = true; setUseFallback(true) }
    }, RENDER_TIMEOUT_MS)

    pdfjsLib.getDocument(blobUrl).promise.then(async (pdf) => {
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
        firstPageRendered = true
        clearTimeout(timeoutId)
      }
    }).catch((err) => { console.error('PDF preview render failed:', err); if (!cancelled) setRenderError(true) })

    return () => { cancelled = true; clearTimeout(timeoutId) }
  }, [open, blobUrl, useFallback])

  if (!open) return null

  const showCanvas = !loading && blobUrl && !renderError && !useFallback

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
        <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>Document preview</div>
            <div style={{ fontSize: 11, color: 'var(--muted)' }}>{filename}</div>
          </div>
          <div className="flex gap-2">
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
          ) : !blobUrl ? (
            <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 12 }}>Unable to load preview</div>
          ) : renderError ? (
            <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 12 }}>Couldn't render preview — try downloading instead.</div>
          ) : useFallback ? (
            <iframe src={blobUrl} title="PDF preview" style={{ width: '100%', height: '100%', border: 'none' }} />
          ) : (
            <div ref={containerRef} />
          )}
        </div>
      </div>
    </div>
  )
}
