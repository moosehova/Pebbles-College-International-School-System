import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { AuthProvider } from '../context/AuthContext'
import Dashboard from '../pages/Dashboard'

vi.mock('../utils/api', () => ({
  default: { get: vi.fn(), post: vi.fn() },
  TOKEN_KEY: 'admissionsToken',
}))

import api from '../utils/api'

const PARENT_USER = { id: 1, email: 'jane@test.com', role: 'parent', school_id: 1, first_name: 'Jane', last_name: 'Doe' }

const SAMPLE_APPS = [
  {
    id: 10, application_reference: 'PCI-2026-000001',
    first_name: 'Alice', last_name: 'Doe',
    grade_applied: 'Year 1', academic_year_target: '2027',
    stage: 'submitted', status: 'pending',
    applied_at: '2026-11-01T10:00:00Z', submitted_at: '2026-11-02T12:00:00Z',
  },
  {
    id: 11, application_reference: null,
    first_name: 'Bob', last_name: 'Doe',
    grade_applied: 'Year 3', academic_year_target: '2027',
    stage: 'draft', status: 'pending',
    applied_at: '2026-11-10T10:00:00Z', submitted_at: null,
  },
]

function Setup() {
  localStorage.setItem('admissionsToken', 'parent-jwt')
  return (
    <MemoryRouter initialEntries={['/dashboard']}>
      <AuthProvider>
        <Routes>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/login" element={<div>login-page</div>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  // Default: authenticated parent
  api.get.mockImplementation(url => {
    if (url === '/auth/me' || url.includes('auth/me')) {
      return Promise.resolve({ data: PARENT_USER })
    }
    if (url === '/admissions/my') {
      return Promise.resolve({ data: [] })
    }
    return Promise.reject({ response: { status: 404 } })
  })
})

describe('Dashboard — loading state', () => {
  it('shows loading spinner while fetching applications', () => {
    api.get.mockImplementation(url => {
      if (url === '/auth/me' || url.includes('auth/me')) return Promise.resolve({ data: PARENT_USER })
      return new Promise(() => {}) // never resolves
    })
    render(<Setup />)
    // 'Loading…' (the spinner span) is unique; the welcome-sub also contains 'loading' so avoid regex
    expect(screen.getByText('Loading…')).toBeInTheDocument()
  })
})

describe('Dashboard — welcome section', () => {
  it('shows welcome message with parent first name', async () => {
    render(<Setup />)
    expect(await screen.findByText(/welcome, jane/i)).toBeInTheDocument()
  })
})

describe('Dashboard — empty state', () => {
  it('shows empty state when no applications exist', async () => {
    render(<Setup />)
    expect(await screen.findByText(/no applications yet/i)).toBeInTheDocument()
  })

  it('shows start application CTA in empty state', async () => {
    render(<Setup />)
    await screen.findByText(/no applications yet/i)
    expect(screen.getByRole('link', { name: /start an application/i })).toBeInTheDocument()
  })
})

describe('Dashboard — application list', () => {
  beforeEach(() => {
    api.get.mockImplementation(url => {
      if (url === '/auth/me' || url.includes('auth/me')) return Promise.resolve({ data: PARENT_USER })
      if (url === '/admissions/my') return Promise.resolve({ data: SAMPLE_APPS })
      return Promise.reject({ response: { status: 404 } })
    })
  })

  it('renders an application card for each application', async () => {
    render(<Setup />)
    expect(await screen.findByText('Alice Doe')).toBeInTheDocument()
    expect(screen.getByText('Bob Doe')).toBeInTheDocument()
  })

  it('shows the application reference when present', async () => {
    render(<Setup />)
    expect(await screen.findByText('PCI-2026-000001')).toBeInTheDocument()
  })

  it('renders Submitted badge for submitted application', async () => {
    render(<Setup />)
    await screen.findByText('Alice Doe') // wait for apps to load
    // Both the stage badge and the meta label use the word 'Submitted'; verify the badge exists
    const submittedEls = screen.getAllByText('Submitted')
    expect(submittedEls.some(el => el.className.includes('stage-badge'))).toBe(true)
  })

  it('renders Draft badge for draft application', async () => {
    render(<Setup />)
    expect(await screen.findByText('Draft')).toBeInTheDocument()
  })

  it('shows draft reminder callout when drafts exist', async () => {
    render(<Setup />)
    expect(await screen.findByText(/incomplete draft/i)).toBeInTheDocument()
  })
})

describe('Dashboard — error state', () => {
  it('shows error message when API call fails', async () => {
    api.get.mockImplementation(url => {
      if (url === '/auth/me' || url.includes('auth/me')) return Promise.resolve({ data: PARENT_USER })
      return Promise.reject(new Error('Network error'))
    })
    render(<Setup />)
    expect(await screen.findByText(/could not load your applications/i)).toBeInTheDocument()
  })
})

describe('Dashboard — navigation links', () => {
  it('renders a new application link', async () => {
    render(<Setup />)
    await screen.findByText(/welcome, jane/i)
    expect(screen.getByRole('link', { name: /new application/i })).toBeInTheDocument()
  })
})

describe('Dashboard — action required', () => {
  it('shows action required callout for documents_required stage', async () => {
    const appsNeedingAction = [{
      ...SAMPLE_APPS[0],
      id: 20, stage: 'documents_required', application_reference: 'PCI-2026-000020',
    }]
    api.get.mockImplementation(url => {
      if (url === '/auth/me' || url.includes('auth/me')) return Promise.resolve({ data: PARENT_USER })
      if (url === '/admissions/my') return Promise.resolve({ data: appsNeedingAction })
      return Promise.reject({ response: { status: 404 } })
    })
    render(<Setup />)
    // The callout says "X application requires your attention"; app card says "Action required — view application".
    // Use a phrase unique to the callout to avoid multi-match.
    expect(await screen.findByText(/requires? your attention/i)).toBeInTheDocument()
    expect(screen.getByText('Documents Needed')).toBeInTheDocument()
  })
})
