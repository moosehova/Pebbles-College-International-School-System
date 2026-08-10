import { useState, useEffect } from 'react'
import api from '../utils/api'

// Resolves the logged-in student's own student record (id, class, grade, ...).
export default function useMe() {
  const [me, setMe] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get('/students/me').then(r => setMe(r.data)).catch(() => setMe(null)).finally(() => setLoading(false))
  }, [])

  return { me, loading }
}
