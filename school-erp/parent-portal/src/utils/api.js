import axios from 'axios'

// The Vercel env var VITE_API_URL was set to the wrong backend; hardcode
// the correct one so it cannot be overridden by a stale env var.
const API_BASE = (import.meta.env.DEV && import.meta.env.VITE_API_URL)
  ? import.meta.env.VITE_API_URL
  : 'https://pebbles-college-international-schoo.vercel.app/api'
const api = axios.create({ baseURL: API_BASE })

export function setStoredToken(token) {
  if (token) localStorage.setItem('portalToken', token)
  else localStorage.removeItem('portalToken')
}

api.interceptors.request.use(config => {
  const token = localStorage.getItem('portalToken')
  if (token) config.headers['Authorization'] = `Bearer ${token}`
  return config
})

const PUBLIC_PATHS = ['/login', '/reset-password', '/forgot-password']

api.interceptors.response.use(
  res => res,
  err => {
    const onPublicPage = PUBLIC_PATHS.some(p => window.location.pathname.startsWith(p))
    if (err.response?.status === 401 && !onPublicPage) {
      window.location.href = '/login'
    }
    return Promise.reject(err)
  }
)

export default api
