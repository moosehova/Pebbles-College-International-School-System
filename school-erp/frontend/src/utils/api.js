import axios from 'axios'

// The web build ALWAYS talks to its own origin. It must: the session lives in a
// cookie, and `vercel.app` is on the Public Suffix List, so a frontend on
// `foo-phi.vercel.app` and an API on `foo.vercel.app` count as two different
// SITES. The cookie is then third-party, and Edge's tracking prevention (on by
// default) and Chrome's third-party cookie restrictions simply drop it — login
// returns 200, the cookie never lands, and the app bounces back to /login.
// SameSite=None and correct CORS do not help; the browser discards it anyway.
// vercel.json rewrites /api and /uploads to the backend, so the browser only
// ever sees one origin and the cookie is first-party.
//
// A packaged Capacitor app has no origin to be same-origin with, so it — and
// only it — uses the absolute VITE_API_URL.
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
