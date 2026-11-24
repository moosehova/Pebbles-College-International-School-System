import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../context/AuthContext'
import VerifyEmail from '../pages/VerifyEmail'

vi.mock('../utils/api', () => ({
  default: { get: vi.fn(), post: vi.fn() },
  TOKEN_KEY: 'admissionsToken',
}))

const mockNavigate = vi.fn()
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom')
  return { ...actual, useNavigate: () => mockNavigate }
})

import api from '../utils/api'

function Setup({ search = '' }) {
  return (
    <MemoryRouter initialEntries={[`/verify-email${search}`]}>
      <AuthProvider><VerifyEmail /></AuthProvider>
    </MemoryRouter>
  )
}

const tokenOk = () => api.get.mockImplementation(url =>
  url === '/auth/check-verification-token' ? Promise.resolve({ data: { valid: true } }) : Promise.reject({ response: { status: 401 } }))

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  api.get.mockRejectedValue({ response: { status: 401 } })
})

async function fillPasswords(user, pw = 'Owner!Chosen9', confirm = pw) {
  await user.type(await screen.findByLabelText(/^password$/i), pw)
  await user.type(screen.getByLabelText(/confirm password/i), confirm)
}

describe('VerifyEmail — link checks', () => {
  it('shows error when no token in URL and makes no API call', async () => {
    render(<Setup />)
    expect(await screen.findByText(/no verification token/i)).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('does NOT activate anything just by opening the link (no POST until a password is submitted)', async () => {
    tokenOk()
    render(<Setup search="?token=abc123" />)
    expect(await screen.findByRole('heading', { name: /choose your password/i })).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('shows resend link when the link has expired', async () => {
    api.get.mockImplementation(url => url === '/auth/check-verification-token'
      ? Promise.reject({ response: { status: 400, data: { error: 'Verification link is invalid or has expired.' } } })
      : Promise.reject({ response: { status: 401 } }))
    render(<Setup search="?token=old" />)
    expect(await screen.findByText(/invalid or has expired/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /request a new verification link/i })).toHaveAttribute('href', '/resend-verification')
  })

  it('reports a connectivity failure distinctly', async () => {
    api.get.mockImplementation(url => url === '/auth/check-verification-token'
      ? Promise.reject(Object.assign(new Error('Network Error'), { request: {} }))
      : Promise.reject({ response: { status: 401 } }))
    render(<Setup search="?token=abc" />)
    expect(await screen.findByText(/could not reach the admissions server/i)).toBeInTheDocument()
  })
})

describe('VerifyEmail — choosing a password', () => {
  afterEach(() => { vi.useRealTimers() })

  it('submits token + password, stores the JWT and goes to the dashboard', async () => {
    tokenOk()
    api.post.mockResolvedValueOnce({ data: { user: { id: 1, role: 'parent' }, token: 'jwt.token' } })
    const user = userEvent.setup()
    render(<Setup search="?token=abc123" />)
    await fillPasswords(user)
    await user.click(screen.getByRole('button', { name: /set password and continue/i }))
    expect(await screen.findByText(/email verified/i)).toBeInTheDocument()
    expect(api.post).toHaveBeenCalledWith('/auth/complete-registration', { token: 'abc123', password: 'Owner!Chosen9' })
    expect(localStorage.getItem('admissionsToken')).toBe('jwt.token')
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/dashboard', { replace: true }), { timeout: 3000 })
  })

  it('shows manual sign-in when login() throws (non-parent role)', async () => {
    tokenOk()
    api.post.mockResolvedValueOnce({ data: { user: { id: 1, role: 'admin' }, token: 'jwt' } })
    const user = userEvent.setup()
    render(<Setup search="?token=abc123" />)
    await fillPasswords(user)
    await user.click(screen.getByRole('button', { name: /set password/i }))
    expect(await screen.findByRole('link', { name: /sign in to your account/i })).toBeInTheDocument()
    expect(localStorage.getItem('admissionsToken')).toBeNull()
  })

  it('rejects a short password and a mismatch client-side without calling the API', async () => {
    tokenOk()
    const user = userEvent.setup()
    render(<Setup search="?token=abc123" />)
    await fillPasswords(user, 'short', 'different')
    await user.click(screen.getByRole('button', { name: /set password/i }))
    expect(await screen.findByText(/at least 8 characters/i)).toBeInTheDocument()
    expect(screen.getByText(/passwords do not match/i)).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('shows server field errors', async () => {
    tokenOk()
    api.post.mockRejectedValueOnce({ response: { status: 400, data: { error: 'x', fields: { password: 'Password must be 72 characters or fewer.' } } } })
    const user = userEvent.setup()
    render(<Setup search="?token=abc123" />)
    await fillPasswords(user)
    await user.click(screen.getByRole('button', { name: /set password/i }))
    expect(await screen.findByText(/72 characters or fewer/i)).toBeInTheDocument()
  })

  it('moves to the error state with a resend link if the link is used up meanwhile', async () => {
    tokenOk()
    api.post.mockRejectedValueOnce({ response: { status: 400, data: { error: 'This verification link has already been used.' } } })
    const user = userEvent.setup()
    render(<Setup search="?token=abc123" />)
    await fillPasswords(user)
    await user.click(screen.getByRole('button', { name: /set password/i }))
    expect(await screen.findByText(/already been used/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /request a new verification link/i })).toBeInTheDocument()
  })

  it('keeps the form and reports a connectivity failure so the parent can retry', async () => {
    tokenOk()
    api.post
      .mockRejectedValueOnce(Object.assign(new Error('Network Error'), { request: {} }))
      .mockResolvedValueOnce({ data: { user: { id: 1, role: 'parent' }, token: 'jwt' } })
    const user = userEvent.setup()
    render(<Setup search="?token=abc123" />)
    await fillPasswords(user)
    await user.click(screen.getByRole('button', { name: /set password/i }))
    expect(await screen.findByText(/could not reach the admissions server/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^password$/i)).toHaveValue('Owner!Chosen9')
    await user.click(screen.getByRole('button', { name: /set password/i }))
    expect(await screen.findByText(/email verified/i)).toBeInTheDocument()
    expect(api.post).toHaveBeenCalledTimes(2)
  })
})
