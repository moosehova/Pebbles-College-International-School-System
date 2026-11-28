import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../context/AuthContext'
import Login from '../pages/Login'

vi.mock('../utils/api', () => ({
  default: { get: vi.fn(), post: vi.fn() },
  TOKEN_KEY: 'admissionsToken',
}))

// Prevent real navigation in tests
const mockNavigate = vi.fn()
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom')
  return { ...actual, useNavigate: () => mockNavigate }
})

import api from '../utils/api'

function Setup() {
  return (
    <MemoryRouter>
      <AuthProvider>
        <Login />
      </AuthProvider>
    </MemoryRouter>
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  // /auth/me returns 401 — no stored session
  api.get.mockRejectedValue({ response: { status: 401 } })
})

describe('Login page — rendering', () => {
  it('renders email, password fields and submit button', async () => {
    render(<Setup />)
    expect(screen.getByLabelText(/email address/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^password$/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /sign in/i })).toBeInTheDocument()
  })

  it('renders forgot password and register links', () => {
    render(<Setup />)
    expect(screen.getByText(/forgot password/i)).toBeInTheDocument()
    expect(screen.getByText(/create one/i)).toBeInTheDocument()
  })
})

describe('Login page — validation', () => {
  it('shows error when email is empty', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    await user.click(screen.getByRole('button', { name: /sign in/i }))
    expect(await screen.findByText(/email is required/i)).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('shows error when password is empty', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    await user.type(screen.getByLabelText(/email/i), 'mum@test.com')
    await user.click(screen.getByRole('button', { name: /sign in/i }))
    expect(await screen.findByText(/password is required/i)).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()
  })
})

describe('Login page — API interaction', () => {
  it('calls /auth/login with email and password', async () => {
    const user = userEvent.setup()
    api.post.mockResolvedValueOnce({
      data: {
        user: { id: 1, email: 'mum@test.com', role: 'parent', school_id: 1, first_name: 'Jane', last_name: 'Doe' },
        token: 'jwt-123',
      },
    })
    render(<Setup />)
    await user.type(screen.getByLabelText(/email/i), 'mum@test.com')
    await user.type(screen.getByLabelText(/^password$/i), 'Password123')
    await user.click(screen.getByRole('button', { name: /sign in/i }))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/login', {
      email: 'mum@test.com',
      password: 'Password123',
    }))
  })

  it('stores JWT and navigates to dashboard on success', async () => {
    const user = userEvent.setup()
    api.post.mockResolvedValueOnce({
      data: {
        user: { id: 1, email: 'mum@test.com', role: 'parent', school_id: 1 },
        token: 'jwt-456',
      },
    })
    render(<Setup />)
    await user.type(screen.getByLabelText(/email/i), 'mum@test.com')
    await user.type(screen.getByLabelText(/^password$/i), 'Password123')
    await user.click(screen.getByRole('button', { name: /sign in/i }))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/dashboard', { replace: true }))
    expect(localStorage.getItem('admissionsToken')).toBe('jwt-456')
  })

  it('shows error message on 401 Invalid credentials', async () => {
    const user = userEvent.setup()
    api.post.mockRejectedValueOnce({ response: { status: 401, data: { error: 'Invalid credentials' } } })
    render(<Setup />)
    await user.type(screen.getByLabelText(/email/i), 'mum@test.com')
    await user.type(screen.getByLabelText(/^password$/i), 'wrongpass')
    await user.click(screen.getByRole('button', { name: /sign in/i }))
    expect(await screen.findByText(/invalid credentials/i)).toBeInTheDocument()
  })

  it('shows verification guidance when account is inactive', async () => {
    const user = userEvent.setup()
    api.post.mockRejectedValueOnce({ response: { status: 401, data: { error: 'Account inactive' } } })
    render(<Setup />)
    await user.type(screen.getByLabelText(/email/i), 'mum@test.com')
    await user.type(screen.getByLabelText(/^password$/i), 'Password123')
    await user.click(screen.getByRole('button', { name: /sign in/i }))
    expect(await screen.findByText(/not yet verified/i)).toBeInTheDocument()
  })

  it('blocks login for non-parent role', async () => {
    const user = userEvent.setup()
    api.post.mockResolvedValueOnce({
      data: {
        user: { id: 2, email: 'teacher@test.com', role: 'teacher', school_id: 1 },
        token: 'jwt-789',
      },
    })
    render(<Setup />)
    await user.type(screen.getByLabelText(/email/i), 'teacher@test.com')
    await user.type(screen.getByLabelText(/^password$/i), 'Password123')
    await user.click(screen.getByRole('button', { name: /sign in/i }))
    expect(await screen.findByText(/parents only/i)).toBeInTheDocument()
    expect(mockNavigate).not.toHaveBeenCalled()
  })
})

describe('Login page — session expired banner', () => {
  it('shows expired session alert when ?session=expired in URL', () => {
    render(
      <MemoryRouter initialEntries={['/login?session=expired']}>
        <AuthProvider><Login /></AuthProvider>
      </MemoryRouter>
    )
    expect(screen.getByText(/session has expired/i)).toBeInTheDocument()
  })
})
