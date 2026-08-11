import { createContext, useContext, useState, useEffect } from 'react'
import api, { setCsrfToken } from '../utils/api'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get('/auth/me').then(r => {
      const { csrfToken, ...userData } = r.data
      setCsrfToken(csrfToken)
      setUser(userData)
    }).catch(() => setUser(null)).finally(() => setLoading(false))
  }, [])

  const login = async (email, password) => {
    const res = await api.post('/auth/login', { email, password })
    setCsrfToken(res.data.csrfToken)
    setUser(res.data.user)
    return res.data.user
  }

  // No password anywhere in this call — the server looks up the seeded demo
  // account for the given role and issues a real session directly.
  const demoLogin = async (role) => {
    const res = await api.post('/auth/demo-login', { role })
    setCsrfToken(res.data.csrfToken)
    setUser(res.data.user)
    return res.data.user
  }

  const logout = async () => {
    try { await api.post('/auth/logout') } catch { /* clear local state regardless */ }
    setCsrfToken(null)
    setUser(null)
  }

  return (
    <AuthContext.Provider value={{ user, login, demoLogin, logout, loading }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
