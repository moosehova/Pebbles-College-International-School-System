import { createContext, useContext, useState, useCallback, useRef } from 'react'
import toast from 'react-hot-toast'
import api from '../utils/api'
import PdfPreviewModal from '../components/Shared/PdfPreviewModal'

const PdfPreviewCtx = createContext(null)

export function PdfPreviewProvider({ children }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [blobUrl, setBlobUrl] = useState(null)
  const [pdfData, setPdfData] = useState(null)
  const [filename, setFilename] = useState('')
  const [diag, setDiag] = useState('')
  const currentBlobUrl = useRef(null)
  const requestId = useRef(0)

  // Deliberately never revoke the blob URL that's currently on screen — only
  // ever revoke the PREVIOUS one, once a new blob has actually replaced it.
  // Revoking on close/double-click used to race pdf.js's own in-flight fetch
  // of that same blob URL: if the URL died mid-read, pdf.js got zero bytes
  // back and failed with "The PDF file is empty" — a real bug, reproduced by
  // a user closing/re-opening quickly. The cost of not revoking on close is
  // one small blob staying in memory until the next preview (or page
  // navigation) — trivial next to a preview that can silently break.
  //
  // pdfData holds the raw bytes for pdf.js to render directly — pdf.js's own
  // URL-based loader (Range-request style fetching) doesn't play reliably
  // with blob: URLs in every browser, and that's what was actually causing
  // "The PDF file is empty" even though the exact same blob downloads fine
  // (Download just hands the browser the blob directly — it never asks
  // pdf.js to fetch it). blobUrl is kept only for Download/"Open in new tab".
  const previewPdf = useCallback(async (apiUrl, name) => {
    const myRequestId = ++requestId.current
    setFilename(name)
    setBlobUrl(null)
    setPdfData(null)
    setDiag('')
    setLoading(true)
    setOpen(true)
    try {
      // A preview request must look like neither a PDF URL nor a PDF response,
      // or a download manager / PDF extension intercepts it and the page is
      // left with an empty body. Internet Download Manager matches the URL
      // extension (`/api/*.pdf`) and cancels the request outright; Acrobat and
      // friends key on the content type. Hence both the `.pdfdata` swap and
      // the header. See backend/src/middleware/pdfBase64.js for the full story.
      const fetchUrl = apiUrl.replace(/\.pdf(?=$|\?)/, '.pdfdata')
      const res = await api.get(fetchUrl, { headers: { 'X-Pdf-Base64': '1' } })
      // A newer preview was requested while this one was still loading
      // (e.g. the user clicked a different row) — discard this stale result
      // rather than flashing the wrong document or clobbering the new one.
      if (myRequestId !== requestId.current) return

      // Validate the response shape before attempting base64 decode
      const raw = res.data?.data
      if (typeof raw !== 'string' || raw.length === 0) {
        throw Object.assign(new Error('Empty or malformed response from server'), { kind: 'malformed' })
      }

      let binary
      try { binary = atob(raw) }
      catch { throw Object.assign(new Error('Response is not valid base64'), { kind: 'malformed' }) }

      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)

      if (bytes.length < 5 || String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') {
        throw Object.assign(
          new Error(`Response is not a PDF (got ${bytes.length} bytes, head="${String.fromCharCode(...bytes.slice(0, 5))}")`),
          { kind: 'malformed' }
        )
      }

      // Surfaced in the modal when rendering fails, so a broken preview always
      // says where the bytes went missing instead of just "it's empty".
      setDiag(`bytes=${bytes.length} head=%PDF-`)

      // Built locally from bytes we already hold — this blob never travels over
      // the network, so nothing can intercept it. Download/"open in new tab"
      // use it directly.
      const url = window.URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
      if (currentBlobUrl.current) window.URL.revokeObjectURL(currentBlobUrl.current)
      currentBlobUrl.current = url
      setBlobUrl(url)
      setPdfData(bytes)
    } catch (err) {
      if (myRequestId !== requestId.current) return
      const status = err?.response?.status
      const serverMsg = err?.response?.data?.error
      let userMsg = 'Failed to generate PDF preview'
      let diagMsg = err?.message || String(err)
      if (err.kind === 'malformed') {
        userMsg = 'Preview unavailable — invalid PDF response'
      } else if (status === 403) {
        userMsg = 'Access denied — you do not have permission to view this document'
      } else if (status === 404) {
        userMsg = 'Document not found'
      } else if (status >= 500) {
        userMsg = serverMsg
          ? `PDF generation failed: ${serverMsg}`
          : 'PDF generation failed (server error)'
      } else if (!status) {
        userMsg = 'Connection error — could not reach the server'
      }
      toast.error(userMsg)
      setDiag(diagMsg)
      setOpen(false)
    } finally {
      if (myRequestId === requestId.current) setLoading(false)
    }
  }, [])

  const handleClose = () => { setOpen(false) }

  const handleDownload = () => {
    if (!blobUrl) return
    const a = document.createElement('a')
    a.href = blobUrl
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  return (
    <PdfPreviewCtx.Provider value={{ previewPdf }}>
      {children}
      <PdfPreviewModal open={open} loading={loading} blobUrl={blobUrl} pdfData={pdfData} diag={diag} filename={filename} onClose={handleClose} onDownload={handleDownload} />
    </PdfPreviewCtx.Provider>
  )
}

export function usePdfPreview() {
  const ctx = useContext(PdfPreviewCtx)
  if (!ctx) throw new Error('usePdfPreview must be used within PdfPreviewProvider')
  return ctx
}
