import { createContext, useContext, useState, useCallback, useRef } from 'react'
import toast from 'react-hot-toast'
import api from '../utils/api'
import PdfPreviewModal from '../components/Shared/PdfPreviewModal'

const PdfPreviewCtx = createContext(null)

export function PdfPreviewProvider({ children }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [blobUrl, setBlobUrl] = useState(null)
  const [filename, setFilename] = useState('')
  const currentBlobUrl = useRef(null)

  const cleanup = () => {
    if (currentBlobUrl.current) {
      window.URL.revokeObjectURL(currentBlobUrl.current)
      currentBlobUrl.current = null
    }
  }

  const previewPdf = useCallback(async (apiUrl, name) => {
    cleanup()
    setFilename(name)
    setBlobUrl(null)
    setLoading(true)
    setOpen(true)
    try {
      const res = await api.get(apiUrl, { responseType: 'blob' })
      const url = window.URL.createObjectURL(res.data)
      currentBlobUrl.current = url
      setBlobUrl(url)
    } catch {
      toast.error('Failed to generate PDF preview')
      setOpen(false)
    } finally {
      setLoading(false)
    }
  }, [])

  const handleClose = () => { setOpen(false); cleanup(); setBlobUrl(null) }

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
      <PdfPreviewModal open={open} loading={loading} blobUrl={blobUrl} filename={filename} onClose={handleClose} onDownload={handleDownload} />
    </PdfPreviewCtx.Provider>
  )
}

export function usePdfPreview() {
  const ctx = useContext(PdfPreviewCtx)
  if (!ctx) throw new Error('usePdfPreview must be used within PdfPreviewProvider')
  return ctx
}
