import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../context/AuthContext'
import ForgotPassword from '../pages/ForgotPassword'

vi.mock('../utils/api', () => ({
  default: { get: vi.fn(), post: vi.fn() },
  TOKEN_KEY: 'admissionsToken',
}))

import api from '../utils/api'

function Setup() {
  return (
    <MemoryRouter>
      <AuthProvider><ForgotPassword /></AuthProvider>
    </MemoryRouter>
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  api.get.mockRejectedValue({ response: { status: 401 } })
})

describe('ForgotPassword — rendering', () => {
  it('renders email field and submit button', () => {
    render(<Setup />)
    expect(screen.getByLabelText(/email address/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /send reset link/i })).toBeInTheDocument()
  })
})

describe('ForgotPassword — validation', () => {
  it('requires email before submitting', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    await user.click(screen.getByRole('button', { name: /send reset link/i }))
    expect(await screen.findByText(/email address is required/i)).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()
  })
})

describe('ForgotPassword — API interaction', () => {
  it('sends source: admissions in the request body', async () => {
    const user = userEvent.setup()
    api.post.mockResolvedValueOnce({ data: {} })
    render(<Setup />)
    await user.type(screen.getByLabelText(/email address/i), 'mum@test.com')
    await user.click(screen.getByRole('button', { name: /send reset link/i }))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/forgot-password', expect.objectContaining({
      email: 'mum@test.com',
      source: 'admissions',
    })))
  })

  it('shows success state after submission', async () => {
    const user = userEvent.setup()
    api.post.mockResolvedValueOnce({ data: {} })
    render(<Setup />)
    await user.type(screen.getByLabelText(/email address/i), 'mum@test.com')
    await user.click(screen.getByRole('button', { name: /send reset link/i }))
    expect(await screen.findByText(/check your email/i)).toBeInTheDocument()
  })

  it('shows generic error on server failure', async () => {
    const user = userEvent.setup()
    api.post.mockRejectedValueOnce({ response: { status: 500 } })
    render(<Setup />)
    await user.type(screen.getByLabelText(/email address/i), 'mum@test.com')
    await user.click(screen.getByRole('button', { name: /send reset link/i }))
    expect(await screen.findByText(/something went wrong/i)).toBeInTheDocument()
  })
})
