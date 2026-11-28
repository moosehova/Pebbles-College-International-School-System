import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import api, { TOKEN_KEY } from '../utils/api'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser]       = useState(null)
  const [loading, setLoading] = useState(true)

  // Restore session on mount by calling /api/auth/me with the stored token.
  // This validates the token against the server and returns fresh user data.
  useEffect(() => {
    const token = localStorage.getItem(TOKEN_KEY)
    if (!token) {
      setLoading(false)
      return
    }
    api.get('/auth/me')
      .then(res => {
        // Admissions portal is for parents only
        if (res.data.role === 'parent') {
          setUser(res.data)
        } else {
          localStorage.removeItem(TOKEN_KEY)
        }
      })
      .catch(() => {
        // Token invalid or expired — clear it
        localStorage.removeItem(TOKEN_KEY)
      })
      .finally(() => setLoading(false))
  }, [])

  // Store JWT and set user. Only allows role='parent'.
  const login = useCallback((userData, token) => {
    if (userData.role !== 'parent') {
      throw new Error('This portal is for parents only. Please use the main staff portal.')
    }
    localStorage.setItem(TOKEN_KEY, token)
    setUser(userData)
  }, [])

  // Clear local session. The server logout endpoint only clears cookies (irrelevant
  // for Bearer-token clients) but we call it anyway for good hygiene.
  const logout = useCallback(async () => {
    try { await api.post('/auth/logout') } catch (_) {}
    localStorage.removeItem(TOKEN_KEY)
    setUser(null)
  }, [])

  return (
    <AuthContext.Provider value={{ user, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
