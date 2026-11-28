import axios from 'axios'

// Token storage key — distinct from parent-portal ('portalToken') and ERP ('authToken')
// to prevent cross-portal session collisions if the same browser has all three open.
export const TOKEN_KEY = 'admissionsToken'

const API_BASE = import.meta.env.VITE_API_URL || '/api'

// withCredentials: true is intentional. The backend's setAuthCookies() sets an
// httpOnly cookie alongside the JWT body response. Without this flag the browser
// discards that cookie. The portal uses Bearer (localStorage) as its primary auth
// mechanism, but the cookie is still set server-side and needs to be receivable so
// the CSRF cookie round-trip works for clients that rely on cookie auth.
const api = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
})

// Attach Bearer token on every request if one is stored.
// Bearer auth bypasses server-side CSRF checks (the backend uses cookie-based CSRF
// only for cookie-auth clients; this portal stores the JWT in localStorage exclusively).
api.interceptors.request.use(config => {
  const token = localStorage.getItem(TOKEN_KEY)
  if (token) config.headers['Authorization'] = `Bearer ${token}`
  return config
})

// Public paths where a 401 is expected and should not trigger a redirect.
const PUBLIC_PATHS = ['/login', '/register', '/forgot-password', '/reset-password', '/verify-email', '/resend-verification']

api.interceptors.response.use(
  res => res,
  err => {
    if (err.response?.status === 401) {
      const onPublicPage = PUBLIC_PATHS.some(p => window.location.pathname.startsWith(p))
      if (!onPublicPage) {
        localStorage.removeItem(TOKEN_KEY)
        window.location.href = '/login?session=expired'
      }
    }
    return Promise.reject(err)
  }
)

export default api
