import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../context/AuthContext'
import ResetPassword from '../pages/ResetPassword'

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

// URL-aware mock: differentiates /auth/me from /auth/check-reset-token
function mockGetValid() {
  api.get.mockImplementation(url =>
    url.includes('check-reset-token')
      ? Promise.resolve({ data: { valid: true } })
      : Promise.reject({ response: { status: 401 } }),
  )
}

function mockGetInvalid(error = 'Reset link is invalid or has already been used') {
  api.get.mockImplementation(url =>
    url.includes('check-reset-token')
      ? Promise.resolve({ data: { valid: false, error } })
      : Promise.reject({ response: { status: 401 } }),
  )
}

function Setup({ search = '?token=valid-token' }) {
  return (
    <MemoryRouter initialEntries={[`/reset-password${search}`]}>
      <AuthProvider><ResetPassword /></AuthProvider>
    </MemoryRouter>
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  api.get.mockRejectedValue({ response: { status: 401 } })
})

describe('ResetPassword — token validation', () => {
  it('shows checking spinner while validating token', () => {
    api.get.mockImplementation(() => new Promise(() => {}))
    render(<Setup />)
    expect(screen.getByText(/validating link/i)).toBeInTheDocument()
  })

  it('shows invalid state when no token in URL', async () => {
    render(<Setup search="" />)
    expect(await screen.findByText(/link invalid or expired/i)).toBeInTheDocument()
    expect(screen.getByText(/request a new link/i)).toBeInTheDocument()
  })

  it('shows invalid state when backend returns valid: false', async () => {
    mockGetInvalid()
    render(<Setup />)
    expect(await screen.findByText(/link invalid or expired/i)).toBeInTheDocument()
  })

  it('shows the form when token is valid', async () => {
    mockGetValid()
    render(<Setup />)
    // Use exact text to avoid matching "Confirm new password"
    expect(await screen.findByLabelText('New password')).toBeInTheDocument()
    expect(screen.getByLabelText('Confirm new password')).toBeInTheDocument()
  })
})

describe('ResetPassword — form validation', () => {
  beforeEach(() => { mockGetValid() })

  it('requires password', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    // Wait for form to appear before interacting
    await screen.findByLabelText('New password')
    await user.click(screen.getByRole('button', { name: /update password/i }))
    expect(await screen.findByText(/password is required/i)).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('requires password of at least 8 characters', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    await user.type(await screen.findByLabelText('New password'), 'short')
    await user.click(screen.getByRole('button', { name: /update password/i }))
    expect(await screen.findByText(/at least 8 characters/i)).toBeInTheDocument()
  })

  it('requires passwords to match', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    await user.type(await screen.findByLabelText('New password'), 'Password123')
    await user.type(screen.getByLabelText('Confirm new password'), 'Different123')
    await user.click(screen.getByRole('button', { name: /update password/i }))
    expect(await screen.findByText(/do not match/i)).toBeInTheDocument()
  })
})

describe('ResetPassword — submission', () => {
  beforeEach(() => { mockGetValid() })

  it('calls /auth/reset-password with token and new_password', async () => {
    const user = userEvent.setup()
    api.post.mockResolvedValueOnce({ data: { message: 'Password updated successfully' } })
    render(<Setup />)
    await user.type(await screen.findByLabelText('New password'), 'NewPass123!')
    await user.type(screen.getByLabelText('Confirm new password'), 'NewPass123!')
    await user.click(screen.getByRole('button', { name: /update password/i }))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/reset-password', {
      token: 'valid-token',
      new_password: 'NewPass123!',
    }))
  })

  it('shows success state after password reset', async () => {
    const user = userEvent.setup()
    api.post.mockResolvedValueOnce({ data: { message: 'Password updated successfully' } })
    render(<Setup />)
    await user.type(await screen.findByLabelText('New password'), 'NewPass123!')
    await user.type(screen.getByLabelText('Confirm new password'), 'NewPass123!')
    await user.click(screen.getByRole('button', { name: /update password/i }))
    expect(await screen.findByText(/password updated/i)).toBeInTheDocument()
  })
})
