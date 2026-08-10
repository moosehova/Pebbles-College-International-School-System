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

function getCookie(name) {
  const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'))
  return match ? decodeURIComponent(match[1]) : null
}

// Auth lives in an httpOnly cookie the browser attaches automatically, so
// mutating requests carry the csrfToken cookie's value back as a header —
// a cross-site page can trigger the cookie but can't read it to copy it here.
api.interceptors.request.use(config => {
  const method = (config.method || 'get').toLowerCase()
  if (!['get', 'head', 'options'].includes(method)) {
    const csrfToken = getCookie('csrfToken')
    if (csrfToken) config.headers['X-CSRF-Token'] = csrfToken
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
