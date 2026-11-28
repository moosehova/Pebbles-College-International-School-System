import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import ProtectedRoute from '../components/ProtectedRoute'
import { AuthProvider } from '../context/AuthContext'

vi.mock('../utils/api', () => ({
  default: { get: vi.fn(), post: vi.fn() },
  TOKEN_KEY: 'admissionsToken',
}))

import api from '../utils/api'

function Setup({ initialPath = '/dashboard' }) {
  return (
    <MemoryRouter initialEntries={[initialPath]}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<div>login-page</div>} />
          <Route path="/dashboard" element={
            <ProtectedRoute><div>protected-content</div></ProtectedRoute>
          } />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
})

describe('ProtectedRoute', () => {
  it('redirects unauthenticated user to /login', async () => {
    // No token stored — /auth/me not called
    render(<Setup />)
    await waitFor(() => expect(screen.getByText('login-page')).toBeInTheDocument())
    expect(screen.queryByText('protected-content')).toBeNull()
  })

  it('renders children for authenticated parent user', async () => {
    localStorage.setItem('admissionsToken', 'valid-jwt')
    api.get.mockResolvedValueOnce({ data: { id: 1, email: 'parent@test.com', role: 'parent', school_id: 1 } })
    render(<Setup />)
    await waitFor(() => expect(screen.getByText('protected-content')).toBeInTheDocument())
    expect(screen.queryByText('login-page')).toBeNull()
  })

  it('redirects if stored token is rejected by /auth/me', async () => {
    localStorage.setItem('admissionsToken', 'bad-jwt')
    api.get.mockRejectedValueOnce({ response: { status: 401 } })
    render(<Setup />)
    await waitFor(() => expect(screen.getByText('login-page')).toBeInTheDocument())
  })

  it('shows loading spinner while auth state is being resolved', () => {
    localStorage.setItem('admissionsToken', 'jwt')
    // Never resolves — stays in loading state
    api.get.mockReturnValueOnce(new Promise(() => {}))
    render(<Setup />)
    expect(screen.queryByText('login-page')).toBeNull()
    expect(screen.queryByText('protected-content')).toBeNull()
  })
})
