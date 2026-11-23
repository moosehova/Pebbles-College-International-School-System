import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../context/AuthContext'
import Register from '../pages/Register'

vi.mock('../utils/api', () => ({
  default: { get: vi.fn(), post: vi.fn() },
  TOKEN_KEY: 'admissionsToken',
}))

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom')
  return { ...actual, useNavigate: () => vi.fn() }
})

import api from '../utils/api'

function Setup() {
  return (
    <MemoryRouter>
      <AuthProvider><Register /></AuthProvider>
    </MemoryRouter>
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  api.get.mockRejectedValue({ response: { status: 401 } })
})

describe('Register page — rendering', () => {
  it('renders all required fields', () => {
    render(<Setup />)
    expect(screen.getByLabelText(/first name/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/last name/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^password$/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/confirm password/i)).toBeInTheDocument()
  })

  it('renders optional phone field', () => {
    render(<Setup />)
    expect(screen.getByLabelText(/phone/i)).toBeInTheDocument()
  })
})

describe('Register page — validation', () => {
  it('shows error when first name is empty', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    await user.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByText(/first name is required/i)).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('shows error when email is invalid', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    await user.type(screen.getByLabelText(/first name/i), 'Jane')
    await user.type(screen.getByLabelText(/last name/i), 'Doe')
    await user.type(screen.getByLabelText(/email/i), 'not-an-email')
    await user.type(screen.getByLabelText(/^password$/i), 'Password123')
    await user.type(screen.getByLabelText(/confirm/i), 'Password123')
    await user.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByText(/valid email/i)).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('shows error when password is too short', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    await user.type(screen.getByLabelText(/first name/i), 'Jane')
    await user.type(screen.getByLabelText(/last name/i), 'Doe')
    await user.type(screen.getByLabelText(/email/i), 'jane@test.com')
    await user.type(screen.getByLabelText(/^password$/i), 'short')
    await user.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByText(/at least 8 characters/i)).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('shows error when passwords do not match', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    await user.type(screen.getByLabelText(/first name/i), 'Jane')
    await user.type(screen.getByLabelText(/last name/i), 'Doe')
    await user.type(screen.getByLabelText(/email/i), 'jane@test.com')
    await user.type(screen.getByLabelText(/^password$/i), 'Password123')
    await user.type(screen.getByLabelText(/confirm/i), 'DifferentPass1')
    await user.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByText(/do not match/i)).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()
  })
})

describe('Register page — API interaction', () => {
  async function fillAndSubmit(user, overrides = {}) {
    const fields = {
      first: 'Jane', last: 'Doe', email: 'jane@test.com',
      password: 'Password123!', confirm: 'Password123!', ...overrides,
    }
    await user.type(screen.getByLabelText(/first name/i), fields.first)
    await user.type(screen.getByLabelText(/last name/i), fields.last)
    await user.type(screen.getByLabelText(/email/i), fields.email)
    await user.type(screen.getByLabelText(/^password$/i), fields.password)
    await user.type(screen.getByLabelText(/confirm/i), fields.confirm)
    await user.click(screen.getByRole('button', { name: /create account/i }))
  }

  it('calls /auth/register-parent with correct body', async () => {
    const user = userEvent.setup()
    api.post.mockResolvedValueOnce({ data: { message: 'Account created.' } })
    render(<Setup />)
    await fillAndSubmit(user)
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/register-parent', expect.objectContaining({
      first_name: 'Jane',
      last_name:  'Doe',
      email:      'jane@test.com',
      password:   'Password123!',
    })))
  })

  it('shows success state after registration', async () => {
    const user = userEvent.setup()
    api.post.mockResolvedValueOnce({ data: { message: 'Account created.' } })
    render(<Setup />)
    await fillAndSubmit(user)
    expect(await screen.findByText(/check your email/i)).toBeInTheDocument()
  })

  it('shows conflict error when email already exists', async () => {
    const user = userEvent.setup()
    api.post.mockRejectedValueOnce({
      response: { status: 409, data: { error: 'An account already exists with this email address.' } },
    })
    render(<Setup />)
    await fillAndSubmit(user)
    expect(await screen.findByText(/already exists/i)).toBeInTheDocument()
  })

  it('shows generic error on server failure', async () => {
    const user = userEvent.setup()
    api.post.mockRejectedValueOnce({ response: { status: 500, data: {} } })
    render(<Setup />)
    await fillAndSubmit(user)
    expect(await screen.findByText(/registration failed/i)).toBeInTheDocument()
  })
})
