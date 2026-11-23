import { useState, useEffect, useRef, useCallback } from 'react'
import api from '../utils/api'

export default function useAppDraft(existingId) {
  const [draft, setDraft]           = useState(null)
  const [loading, setLoading]       = useState(!!existingId)
  const [saveStatus, setSaveStatus] = useState('idle') // idle|unsaved|saving|saved|error
  const [loadError, setLoadError]   = useState(null)   // null|'not_found'|'server_error'
  const timerRef                    = useRef(null)

  useEffect(() => {
    if (!existingId) { setLoading(false); return }
    // If the draft for this ID is already loaded (e.g. just created), skip the fetch
    if (existingId === draft?.id) { setLoading(false); return }
    setLoading(true)
    setLoadError(null)
    api.get(`/admissions/my/${existingId}`)
      .then(res => { setDraft(res.data); setLoading(false) })
      .catch(err => {
        setLoadError(err.response?.status === 404 ? 'not_found' : 'server_error')
        setLoading(false)
      })
  // draft?.id in deps ensures the skip check uses the latest draft value
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existingId, draft?.id])

  // Debounced PATCH — called after every field change once a draftId exists
  const scheduleSave = useCallback((id, fields) => {
    setSaveStatus('unsaved')
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(async () => {
      setSaveStatus('saving')
      try {
        const res = await api.patch(`/admissions/my/${id}`, fields)
        setDraft(res.data)
        setSaveStatus('saved')
      } catch {
        setSaveStatus('error')
      }
    }, 1500)
  }, [])

  // Immediate PATCH — called on step advance
  async function saveNow(id, fields) {
    clearTimeout(timerRef.current)
    setSaveStatus('saving')
    try {
      const res = await api.patch(`/admissions/my/${id}`, fields)
      setDraft(res.data)
      setSaveStatus('saved')
      return res.data
    } catch (err) {
      setSaveStatus('error')
      throw err
    }
  }

  // Create a new draft (POST)
  async function create(fields) {
    const res = await api.post('/admissions/my', fields)
    setDraft(res.data)
    return res.data
  }

  // Submit a draft — declaration_accepted must be the string 'true' per server validator
  async function submit(id) {
    const res = await api.post(`/admissions/my/${id}/submit`, {
      declaration_accepted: 'true',
    })
    setDraft(res.data)
    return res.data
  }

  // Cleanup pending timer on unmount
  useEffect(() => () => clearTimeout(timerRef.current), [])

  return { draft, loading, saveStatus, loadError, scheduleSave, saveNow, create, submit, setDraft }
}
