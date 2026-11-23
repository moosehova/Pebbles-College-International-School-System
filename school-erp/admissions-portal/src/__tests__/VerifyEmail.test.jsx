import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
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

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  api.get.mockRejectedValue({ response: { status: 401 } })
})

describe('VerifyEmail — no token', () => {
  it('shows error when no token in URL', async () => {
    render(<Setup />)
    expect(await screen.findByText(/no verification token/i)).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()
  })
})

describe('VerifyEmail — success path', () => {
  it('shows pending spinner on initial render', () => {
    api.post.mockReturnValueOnce(new Promise(() => {}))
    render(<Setup search="?token=abc123" />)
    expect(screen.getByText(/verifying/i)).toBeInTheDocument()
  })

  it('shows success state and stores JWT after verification', async () => {
    api.post.mockResolvedValueOnce({
      data: {
        user: { id: 1, email: 'mum@test.com', role: 'parent', school_id: 1 },
        token: 'jwt-verified',
      },
    })
    render(<Setup search="?token=abc123" />)
    expect(await screen.findByText(/email verified/i)).toBeInTheDocument()
    expect(localStorage.getItem('admissionsToken')).toBe('jwt-verified')
  })

  // Uses real timers with an extended timeout to allow the 1500ms redirect to fire.
  it('navigates to dashboard after the redirect delay', async () => {
    api.post.mockResolvedValueOnce({
      data: {
        user: { id: 1, email: 'mum@test.com', role: 'parent', school_id: 1 },
        token: 'jwt-verified',
      },
    })
    render(<Setup search="?token=abc123" />)
    await screen.findByText(/email verified/i)
    await waitFor(
      () => expect(mockNavigate).toHaveBeenCalledWith('/dashboard', { replace: true }),
      { timeout: 2500 },
    )
  }, 4000)

  it('shows manual sign-in link when login() throws (non-parent role)', async () => {
    api.post.mockResolvedValueOnce({
      data: {
        user: { id: 2, email: 'staff@test.com', role: 'admin', school_id: 1 },
        token: 'jwt-staff',
      },
    })
    render(<Setup search="?token=abc123" />)
    expect(await screen.findByText(/sign in to your account/i)).toBeInTheDocument()
    expect(mockNavigate).not.toHaveBeenCalled()
  })
})

describe('VerifyEmail — error states', () => {
  it('shows resend link when token is expired', async () => {
    api.post.mockRejectedValueOnce({
      response: { status: 400, data: { error: 'Verification link has expired. Please request a new one.' } },
    })
    render(<Setup search="?token=expired" />)
    expect(await screen.findByText(/verification failed/i)).toBeInTheDocument()
    expect(screen.getByText(/request a new verification link/i)).toBeInTheDocument()
  })

  it('shows resend link when token already used', async () => {
    api.post.mockRejectedValueOnce({
      response: { status: 400, data: { error: 'This verification link has already been used.' } },
    })
    render(<Setup search="?token=used" />)
    await screen.findByText(/verification failed/i)
    expect(screen.getByText(/request a new verification link/i)).toBeInTheDocument()
  })

  it('shows login link for generic error', async () => {
    api.post.mockRejectedValueOnce({
      response: { status: 400, data: { error: 'Verification link is invalid.' } },
    })
    render(<Setup search="?token=bad" />)
    await screen.findByText(/verification failed/i)
    expect(screen.getByText(/go to login/i)).toBeInTheDocument()
  })
})
