import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../context/AuthContext'
import ResendVerification from '../pages/ResendVerification'

vi.mock('../utils/api', () => ({
  default: { get: vi.fn(), post: vi.fn() },
  TOKEN_KEY: 'admissionsToken',
}))

import api from '../utils/api'

function Setup({ initialPath = '/resend-verification', state = undefined }) {
  return (
    <MemoryRouter initialEntries={[{ pathname: initialPath, state }]}>
      <AuthProvider><ResendVerification /></AuthProvider>
    </MemoryRouter>
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  api.get.mockRejectedValue({ response: { status: 401 } })
})

describe('ResendVerification — rendering', () => {
  it('renders email field and submit button', () => {
    render(<Setup />)
    expect(screen.getByLabelText(/email address/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /send verification link/i })).toBeInTheDocument()
  })

  it('pre-fills email from router location state', async () => {
    render(<Setup state={{ email: 'prefilled@test.com' }} />)
    expect(screen.getByLabelText(/email address/i)).toHaveValue('prefilled@test.com')
  })
})

describe('ResendVerification — validation', () => {
  it('requires email before submitting', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    await user.click(screen.getByRole('button', { name: /send verification link/i }))
    expect(await screen.findByText(/email address is required/i)).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()
  })
})

describe('ResendVerification — API interaction', () => {
  it('calls /auth/resend-verification with email', async () => {
    const user = userEvent.setup()
    api.post.mockResolvedValueOnce({ data: {} })
    render(<Setup />)
    await user.type(screen.getByLabelText(/email address/i), 'mum@test.com')
    await user.click(screen.getByRole('button', { name: /send verification link/i }))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(
      '/auth/resend-verification',
      expect.objectContaining({ email: 'mum@test.com' }),
    ))
  })

  it('shows a neutral request state without claiming an email was sent', async () => {
    const user = userEvent.setup()
    api.post.mockResolvedValueOnce({ data: {} })
    render(<Setup />)
    await user.type(screen.getByLabelText(/email address/i), 'mum@test.com')
    await user.click(screen.getByRole('button', { name: /send verification link/i }))
    expect(await screen.findByText(/request received/i)).toBeInTheDocument()
    expect(screen.getByText(/a fresh link may be sent/i)).toBeInTheDocument()
    expect(screen.queryByText(/verification email sent/i)).not.toBeInTheDocument()
  })

  it('shows generic error on server failure', async () => {
    const user = userEvent.setup()
    api.post.mockRejectedValueOnce({ response: { status: 500 } })
    render(<Setup />)
    await user.type(screen.getByLabelText(/email address/i), 'mum@test.com')
    await user.click(screen.getByRole('button', { name: /send verification link/i }))
    expect(await screen.findByText(/something went wrong/i)).toBeInTheDocument()
  })
})
