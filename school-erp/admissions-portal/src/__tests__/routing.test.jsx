import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'

vi.mock('../utils/api', () => ({
  default: { get: vi.fn().mockRejectedValue({ response: { status: 401 } }), post: vi.fn() },
  TOKEN_KEY: 'admissionsToken',
}))

import App from '../App'
import { AuthProvider } from '../context/AuthContext'

const config = JSON.parse(readFileSync(resolvePath(process.cwd(), 'vercel.json'), 'utf8'))
const BACKEND = 'https://pebbles-college-international-schoo.vercel.app'

// Minimal model of Vercel's rewrite matching: first matching rule wins.
function resolve(path) {
  for (const { source, destination } of config.rewrites) {
    const prefix = source.match(/^(\/[^:(]*)(:path\*|\(\.\*\))$/)
    if (!prefix) continue
    const [, base] = prefix
    if (path.startsWith(base)) {
      const rest = path.slice(base.length)
      return destination.replace(':path*', rest)
    }
  }
  return null
}

describe('vercel.json (admissions portal)', () => {
  it('rewrites /api/* to the existing backend BEFORE the SPA catch-all', () => {
    expect(resolve('/api/auth/register-parent')).toBe(`${BACKEND}/api/auth/register-parent`)
    expect(resolve('/api/auth/verify-email')).toBe(`${BACKEND}/api/auth/verify-email`)
    expect(resolve('/api/admissions/my')).toBe(`${BACKEND}/api/admissions/my`)
  })

  it('never rewrites an API path to index.html', () => {
    for (const p of ['/api/auth/login', '/api/auth/register-parent', '/api/x/y/z']) {
      expect(resolve(p)).not.toMatch(/index\.html$/)
    }
  })

  it('still serves every non-API route (direct navigation / refresh) from index.html', () => {
    for (const p of ['/register', '/login', '/verify-email', '/dashboard', '/applications/123/edit', '/']) {
      expect(resolve(p)).toBe('/index.html')
    }
  })

  it('contains no secrets and points only at the existing backend', () => {
    const raw = JSON.stringify(config)
    expect(raw).not.toMatch(/secret|token|password|key=/i)
    for (const r of config.rewrites) {
      if (r.destination !== '/index.html') expect(r.destination.startsWith(BACKEND + '/')).toBe(true)
    }
  })
})

describe('client-side routes load on a direct visit / refresh', () => {
  const visit = path => render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider><App /></AuthProvider>
    </MemoryRouter>
  )

  it('/register renders the registration form', async () => {
    visit('/register')
    expect(await screen.findByRole('heading', { name: /create account/i })).toBeInTheDocument()
  })

  it('/login renders the sign-in form', async () => {
    visit('/login')
    expect(await screen.findByRole('button', { name: /sign in/i })).toBeInTheDocument()
  })

  it('/resend-verification renders', async () => {
    visit('/resend-verification')
    expect(await screen.findByRole('button', { name: /send|resend/i })).toBeInTheDocument()
  })

  it('a protected route redirects an anonymous visitor to /login', async () => {
    visit('/dashboard')
    expect(await screen.findByRole('button', { name: /sign in/i })).toBeInTheDocument()
  })

  it('an unknown path falls back to login for an anonymous visitor', async () => {
    visit('/definitely/not/a/page')
    expect(await screen.findByRole('button', { name: /sign in/i })).toBeInTheDocument()
  })
})
