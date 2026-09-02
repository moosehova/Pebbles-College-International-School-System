import axios from 'axios'

const api = axios.create({ baseURL: '/api' })

export function setStoredToken(token) {
  if (token) localStorage.setItem('portalToken', token)
  else localStorage.removeItem('portalToken')
}

api.interceptors.request.use(config => {
  const token = localStorage.getItem('portalToken')
  if (token) config.headers['Authorization'] = `Bearer ${token}`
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
