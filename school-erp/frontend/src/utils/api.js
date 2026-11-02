import axios from 'axios'

// The web build uses relative /api URLs so that Vercel's edge rewrite handles
// routing to the backend. This avoids cross-origin CORS complexity and keeps
// /uploads media resolution working through the same rewrite. Auth uses
// localStorage + Bearer (not cookies) because Vercel strips Set-Cookie headers
// from external backend responses — see setStoredToken below.
//
// A packaged Capacitor app has no Vercel rewrite to rely on, so it uses the
// absolute VITE_API_URL directly for all requests.
const isNativeApp = typeof window !== 'undefined' && !!window.Capacitor
const API_BASE = (isNativeApp && import.meta.env.VITE_API_URL) || '/api'
const API_ORIGIN = API_BASE.replace(/\/api\/?$/, '')

const api = axios.create({ baseURL: API_BASE, withCredentials: true })

// Uploaded files (photos) are returned as origin-relative paths (e.g. '/uploads/x.jpg').
// That resolves correctly when frontend and backend share an origin (local dev via
// the Vite proxy), but in production they're on different domains (Vercel + Render),
// so relative paths must be resolved against the API's origin instead of the page's.
export function resolveMediaUrl(path) {
  if (!path) return path
  if (/^https?:\/\//i.test(path)) return path
  return `${API_ORIGIN}${path}`
}

// Vercel's edge proxy strips Set-Cookie headers from external backend responses,
// so cookies never reach the browser and cookie-based auth cannot work on the
// web path. The JWT is instead stored in localStorage and sent as
// Authorization: Bearer on every request. Bearer tokens are CSRF-safe by
// definition — cross-site scripts cannot set the Authorization header (CORS
// preflight blocks custom headers), so no additional CSRF defense is needed.
// The same mechanism also fixes native Capacitor on iOS, where WKWebView
// doesn't reliably persist Set-Cookie from cross-origin XHR responses.
export function setStoredToken(token) {
  if (token) localStorage.setItem('authToken', token)
  else localStorage.removeItem('authToken')
}

// Kept for any callers from before the Bearer migration; now a no-op.
export const setCsrfToken = () => {}

api.interceptors.request.use(config => {
  const token = localStorage.getItem('authToken')
  if (token) config.headers['Authorization'] = `Bearer ${token}`
  return config
})

const PUBLIC_PATHS = ['/login', '/reset-password', '/forgot-password', '/verify/']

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
