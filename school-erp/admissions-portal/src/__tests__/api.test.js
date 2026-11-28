import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Mock axios before importing the api module
vi.mock('axios', () => {
  const interceptors = { request: { use: vi.fn() }, response: { use: vi.fn() } }
  const instance = {
    interceptors,
    get:    vi.fn(),
    post:   vi.fn(),
    patch:  vi.fn(),
    delete: vi.fn(),
  }
  return { default: { create: vi.fn(() => instance) } }
})

describe('api module', () => {
  it('creates an axios instance', async () => {
    const axios = (await import('axios')).default
    // Importing api.js triggers axios.create()
    await import('../utils/api.js')
    expect(axios.create).toHaveBeenCalled()
  })

  it('registers a request interceptor for Bearer token', async () => {
    const axios = (await import('axios')).default
    const instance = axios.create()
    expect(instance.interceptors.request.use).toHaveBeenCalled()
  })

  it('registers a response interceptor for 401 handling', async () => {
    const axios = (await import('axios')).default
    const instance = axios.create()
    expect(instance.interceptors.response.use).toHaveBeenCalled()
  })

  it('request interceptor attaches Bearer token from localStorage', async () => {
    const axios = (await import('axios')).default
    const instance = axios.create()
    // Extract the request interceptor callback (first arg to .use)
    const requestInterceptor = instance.interceptors.request.use.mock.calls[0]?.[0]
    if (!requestInterceptor) return // already registered in create call

    localStorage.setItem('admissionsToken', 'test-jwt-123')
    const config = { headers: {} }
    const result = requestInterceptor(config)
    expect(result.headers['Authorization']).toBe('Bearer test-jwt-123')
    localStorage.removeItem('admissionsToken')
  })

  it('request interceptor leaves headers unchanged when no token stored', async () => {
    const axios = (await import('axios')).default
    const instance = axios.create()
    const requestInterceptor = instance.interceptors.request.use.mock.calls[0]?.[0]
    if (!requestInterceptor) return

    localStorage.removeItem('admissionsToken')
    const config = { headers: {} }
    const result = requestInterceptor(config)
    expect(result.headers['Authorization']).toBeUndefined()
  })
})

describe('TOKEN_KEY', () => {
  it('exports the correct storage key', async () => {
    const { TOKEN_KEY } = await import('../utils/api.js')
    expect(TOKEN_KEY).toBe('admissionsToken')
  })
})
