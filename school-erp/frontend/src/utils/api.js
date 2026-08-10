import axios from 'axios'

// Web build (served from the same origin as the API): relative '/api' works via
// the Vite dev proxy or a same-origin reverse proxy in production.
// Capacitor build: there is no dev proxy inside a packaged app, so it must talk
// to an absolute, publicly hosted backend URL — set VITE_API_URL at build time.
const API_BASE = import.meta.env.VITE_API_URL || '/api'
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

// Auth lives in an httpOnly cookie the browser attaches automatically, so
// mutating requests must also prove they can produce the csrfToken (double-
// submit pattern). That token is also set as a (non-httpOnly) cookie, but
// once the frontend and backend are on different domains — as in production —
// document.cookie can only see cookies belonging to the page's OWN origin,
// not ones set by the backend's origin. So instead of reading it from
// document.cookie, it's kept in memory here and set explicitly from the
// login/`/me` response bodies (see AuthContext), which works regardless of
// whether frontend and backend share an origin.
let csrfToken = null
export function setCsrfToken(token) { csrfToken = token || null }

api.interceptors.request.use(config => {
  const method = (config.method || 'get').toLowerCase()
  if (!['get', 'head', 'options'].includes(method) && csrfToken) {
    config.headers['X-CSRF-Token'] = csrfToken
  }
  return config
})

api.interceptors.response.use(
  res => res,
  err => {
    if (err.response?.status === 401 && !window.location.pathname.startsWith('/login')) {
      window.location.href = '/login'
    }
    return Promise.reject(err)
  }
)

export default api
