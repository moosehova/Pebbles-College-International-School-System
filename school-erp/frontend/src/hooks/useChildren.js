import { useState, useEffect } from 'react'
import api from '../utils/api'

// Shared across all Parent-portal pages: fetches the parent's linked children
// once, and tracks which one is currently selected (persisted across page
// navigation via localStorage, since each page mounts its own instance).
export default function useChildren() {
  const [children, setChildren] = useState([])
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState(() => localStorage.getItem('selectedChildId') || '')

  useEffect(() => {
    api.get('/dashboard/parent').then(r => setChildren(r.data.children)).catch(() => setChildren([])).finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    if (!loading && !selectedId && children.length) setSelectedId(children[0].id)
  }, [loading, children])

  const selectChild = (id) => {
    setSelectedId(id)
    localStorage.setItem('selectedChildId', id)
  }

  const selectedChild = children.find(c => c.id === selectedId) || null

  return { children, loading, selectedId, selectedChild, selectChild }
}
