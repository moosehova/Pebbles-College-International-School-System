import axios from 'axios'

const API_BASE = import.meta.env.VITE_API_URL || 'https://pebbles-college-international-schoo.vercel.app/api'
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
