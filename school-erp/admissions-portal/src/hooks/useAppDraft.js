import { useState, useEffect, useRef, useCallback } from 'react'
import api from '../utils/api'

export default function useAppDraft(existingId) {
  const [draft, setDraft]           = useState(null)
  const [loading, setLoading]       = useState(!!existingId)
  const [saveStatus, setSaveStatus] = useState('idle') // idle|unsaved|saving|saved|error
  const [loadError, setLoadError]   = useState(null)   // null|'not_found'|'server_error'
  const timerRef                    = useRef(null)
  // Guard all async state updates — prevents React warnings and stale writes after unmount
  const isMountedRef                = useRef(true)

  useEffect(() => {
    if (!existingId) { setLoading(false); return }
    if (existingId === draft?.id) { setLoading(false); return }
    setLoading(true)
    setLoadError(null)
    api.get(`/admissions/my/${existingId}`)
      .then(res => {
        if (!isMountedRef.current) return
        setDraft(res.data)
        setLoading(false)
      })
      .catch(err => {
        if (!isMountedRef.current) return
        setLoadError(err.response?.status === 404 ? 'not_found' : 'server_error')
        setLoading(false)
      })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existingId, draft?.id])

  // Debounced PATCH — called after every field change once a draftId exists.
  // clearTimeout before each new timer ensures only one PATCH per editing burst.
  const scheduleSave = useCallback((id, fields) => {
    setSaveStatus('unsaved')
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(async () => {
      if (!isMountedRef.current) return
      setSaveStatus('saving')
      try {
        const res = await api.patch(`/admissions/my/${id}`, fields)
        if (!isMountedRef.current) return
        setDraft(res.data)
        setSaveStatus('saved')
      } catch {
        if (!isMountedRef.current) return
        setSaveStatus('error')
      }
    }, 1500)
  }, [])

  // Immediate PATCH — called on step advance.
  // Cancels any pending debounced timer so there is no duplicate request.
  async function saveNow(id, fields) {
    clearTimeout(timerRef.current)
    setSaveStatus('saving')
    try {
      const res = await api.patch(`/admissions/my/${id}`, fields)
      if (!isMountedRef.current) return
      setDraft(res.data)
      setSaveStatus('saved')
      return res.data
    } catch (err) {
      if (!isMountedRef.current) return
      setSaveStatus('error')
      throw err
    }
  }

  async function create(fields) {
    const res = await api.post('/admissions/my', fields)
    if (!isMountedRef.current) return res.data
    setDraft(res.data)
    return res.data
  }

  // declaration_accepted must be the string 'true' per server validator (.equals('true'))
  async function submit(id) {
    const res = await api.post(`/admissions/my/${id}/submit`, {
      declaration_accepted: 'true',
    })
    if (!isMountedRef.current) return res.data
    setDraft(res.data)
    return res.data
  }

  // Reset isMountedRef.current to true on each setup so React 18 StrictMode's
  // mount→unmount→mount cycle does not permanently disable async state updates.
  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      clearTimeout(timerRef.current)
    }
  }, [])

  return { draft, loading, saveStatus, loadError, scheduleSave, saveNow, create, submit, setDraft }
}
