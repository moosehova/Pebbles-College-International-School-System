import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, act, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider, useAuth } from '../context/AuthContext'

// Mock the api module
vi.mock('../utils/api', () => ({
  default: {
    get:  vi.fn(),
    post: vi.fn(),
  },
  TOKEN_KEY: 'admissionsToken',
}))

import api from '../utils/api'

function TestConsumer() {
  const { user, loading } = useAuth()
  if (loading) return <div>loading</div>
  return <div data-testid="user">{user ? user.email : 'no-user'}</div>
}

function renderWithAuth() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>
    </MemoryRouter>
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
})

describe('AuthProvider — session restoration', () => {
  it('shows no-user when no token is stored', async () => {
    renderWithAuth()
    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('no-user'))
  })

  it('restores session from stored token via /auth/me', async () => {
    localStorage.setItem('admissionsToken', 'valid-jwt')
    api.get.mockResolvedValueOnce({ data: { id: 1, email: 'mum@test.com', role: 'parent', school_id: 1 } })
    renderWithAuth()
    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('mum@test.com'))
  })

  it('clears token and shows no-user when /auth/me returns 401', async () => {
    localStorage.setItem('admissionsToken', 'expired-jwt')
    api.get.mockRejectedValueOnce({ response: { status: 401 } })
    renderWithAuth()
    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('no-user'))
    expect(localStorage.getItem('admissionsToken')).toBeNull()
  })

  it('clears token if /auth/me returns a non-parent role', async () => {
    localStorage.setItem('admissionsToken', 'staff-jwt')
    api.get.mockResolvedValueOnce({ data: { id: 2, email: 'teacher@test.com', role: 'teacher', school_id: 1 } })
    renderWithAuth()
    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('no-user'))
    expect(localStorage.getItem('admissionsToken')).toBeNull()
  })
})

describe('AuthProvider — login()', () => {
  it('stores token and sets user on successful login', async () => {
    function LoginTrigger() {
      const { login, user } = useAuth()
      return (
        <>
          <button onClick={() => login({ id: 1, email: 'parent@test.com', role: 'parent' }, 'my-jwt')}>
            login
          </button>
          <div data-testid="user">{user ? user.email : 'no-user'}</div>
        </>
      )
    }
    render(
      <MemoryRouter>
        <AuthProvider><LoginTrigger /></AuthProvider>
      </MemoryRouter>
    )
    // Wait for initial load
    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('no-user'))
    act(() => screen.getByText('login').click())
    expect(screen.getByTestId('user').textContent).toBe('parent@test.com')
    expect(localStorage.getItem('admissionsToken')).toBe('my-jwt')
  })

  it('throws if role is not parent', async () => {
    function LoginTrigger() {
      const { login } = useAuth()
      const [err, setErr] = vi.importMock ? [null, vi.fn()] : [null, () => {}]
      return (
        <button onClick={() => {
          try { login({ id: 2, email: 'staff@test.com', role: 'admin' }, 'jwt') }
          catch (e) { document.title = e.message }
        }}>
          try-login
        </button>
      )
    }
    render(
      <MemoryRouter>
        <AuthProvider><LoginTrigger /></AuthProvider>
      </MemoryRouter>
    )
    await waitFor(() => {})
    act(() => screen.getByText('try-login').click())
    expect(document.title).toMatch(/parents only/i)
  })
})

describe('AuthProvider — logout()', () => {
  it('clears token and user', async () => {
    localStorage.setItem('admissionsToken', 'valid-jwt')
    api.get.mockResolvedValueOnce({ data: { id: 1, email: 'mum@test.com', role: 'parent', school_id: 1 } })
    api.post.mockResolvedValueOnce({ data: { message: 'Logged out' } })

    function LogoutTrigger() {
      const { user, logout, loading } = useAuth()
      if (loading) return <div>loading</div>
      return (
        <>
          <button onClick={logout}>logout</button>
          <div data-testid="user">{user ? user.email : 'no-user'}</div>
        </>
      )
    }
    render(
      <MemoryRouter>
        <AuthProvider><LogoutTrigger /></AuthProvider>
      </MemoryRouter>
    )
    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('mum@test.com'))
    await act(async () => { screen.getByText('logout').click() })
    expect(screen.getByTestId('user').textContent).toBe('no-user')
    expect(localStorage.getItem('admissionsToken')).toBeNull()
  })
})
