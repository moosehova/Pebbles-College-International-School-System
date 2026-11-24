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

describe('Register page — error reporting and retry', () => {
  async function fillAndSubmit(user) {
    await user.type(screen.getByLabelText(/first name/i), 'Jane')
    await user.type(screen.getByLabelText(/last name/i), 'Doe')
    await user.type(screen.getByLabelText(/email/i), 'jane@test.com')
    await user.type(screen.getByLabelText(/^password$/i), 'Password123!')
    await user.type(screen.getByLabelText(/confirm/i), 'Password123!')
    await user.click(screen.getByRole('button', { name: /create account/i }))
  }

  it('shows server field errors next to the offending fields', async () => {
    const user = userEvent.setup()
    api.post.mockRejectedValueOnce({
      response: { status: 400, data: { error: 'Please correct the highlighted fields.', fields: { email: 'Enter a valid email address.', phone: 'Phone number must be 20 characters or fewer.' } } },
    })
    render(<Setup />)
    await fillAndSubmit(user)
    expect(await screen.findByText('Enter a valid email address.')).toBeInTheDocument()
    expect(screen.getByText(/phone number must be 20/i)).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(/correct the highlighted fields/i)
  })

  it('understands the legacy express-validator `errors` array', async () => {
    const user = userEvent.setup()
    api.post.mockRejectedValueOnce({
      response: { status: 400, data: { errors: [{ path: 'password', msg: 'Password must be at least 8 characters.' }] } },
    })
    render(<Setup />)
    await fillAndSubmit(user)
    expect(await screen.findByText('Password must be at least 8 characters.')).toBeInTheDocument()
  })

  it('distinguishes a connectivity failure (no HTTP response) from a server failure', async () => {
    const user = userEvent.setup()
    api.post.mockRejectedValueOnce(Object.assign(new Error('Network Error'), { request: {} }))
    render(<Setup />)
    await fillAndSubmit(user)
    expect(await screen.findByText(/could not reach the admissions server/i)).toBeInTheDocument()
    expect(screen.queryByText(/registration failed/i)).not.toBeInTheDocument()
  })

  it('reports a misrouted API (405 / HTML from the static host) as unavailable, not as a bad form', async () => {
    const user = userEvent.setup()
    api.post.mockRejectedValueOnce({ response: { status: 405, data: '<!doctype html><html></html>' } })
    render(<Setup />)
    await fillAndSubmit(user)
    expect(await screen.findByText(/temporarily unavailable/i)).toBeInTheDocument()
  })

  it('does not treat a 200 HTML body (index.html served for /api) as success', async () => {
    const user = userEvent.setup()
    api.post.mockResolvedValueOnce({ status: 200, data: '<!doctype html><html></html>' })
    render(<Setup />)
    await fillAndSubmit(user)
    expect(await screen.findByText(/temporarily unavailable/i)).toBeInTheDocument()
    expect(screen.queryByText(/check your email/i)).not.toBeInTheDocument()
  })

  it('shows a rate-limit message on 429', async () => {
    const user = userEvent.setup()
    api.post.mockRejectedValueOnce({ response: { status: 429, data: 'Too many login attempts' } })
    render(<Setup />)
    await fillAndSubmit(user)
    expect(await screen.findByText(/too many attempts/i)).toBeInTheDocument()
  })

  it('never shows raw server text or internals for 5xx responses', async () => {
    const user = userEvent.setup()
    api.post.mockRejectedValueOnce({ response: { status: 500, data: { error: 'duplicate key value violates unique constraint "users_email_key"' } } })
    render(<Setup />)
    await fillAndSubmit(user)
    expect(await screen.findByText(/registration failed on our side/i)).toBeInTheDocument()
    expect(screen.queryByText(/violates unique constraint/i)).not.toBeInTheDocument()
  })

  it('tells the parent the account exists when the verification email is delayed', async () => {
    const user = userEvent.setup()
    api.post.mockResolvedValueOnce({ status: 201, data: { message: 'Account created…', emailSent: false } })
    render(<Setup />)
    await fillAndSubmit(user)
    expect(await screen.findByText(/has been created, but we couldn.t send the verification email/i)).toBeInTheDocument()
    expect(screen.getByText(/don.t need to register again/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /resend verification email/i })).toBeInTheDocument()
  })

  it('keeps the entered details after a failure so the parent can retry, then succeeds', async () => {
    const user = userEvent.setup()
    api.post
      .mockRejectedValueOnce(Object.assign(new Error('Network Error'), { request: {} }))
      .mockResolvedValueOnce({ status: 201, data: { message: 'Account created.', emailSent: true } })
    render(<Setup />)
    await fillAndSubmit(user)
    await screen.findByText(/could not reach the admissions server/i)
    expect(screen.getByLabelText(/first name/i)).toHaveValue('Jane')
    expect(screen.getByLabelText(/email/i)).toHaveValue('jane@test.com')
    await user.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByText(/we.ve sent a verification link/i)).toBeInTheDocument()
    expect(api.post).toHaveBeenCalledTimes(2)
  })

  it('disables the submit button while a request is in flight (no accidental double submit)', async () => {
    const user = userEvent.setup()
    let resolve
    api.post.mockReturnValueOnce(new Promise(r => { resolve = r }))
    render(<Setup />)
    await fillAndSubmit(user)
    expect(await screen.findByRole('button', { name: /creating account/i })).toBeDisabled()
    resolve({ status: 201, data: { message: 'ok', emailSent: true } })
    await screen.findByText(/check your email/i)
    expect(api.post).toHaveBeenCalledTimes(1)
  })

  it('rejects a password longer than 72 characters client-side', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    await user.type(screen.getByLabelText(/^password$/i), 'a'.repeat(73))
    await user.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByText(/72 characters or fewer/i)).toBeInTheDocument()
  })
})
