import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { StrictMode } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { AuthProvider } from '../context/AuthContext'
import ApplicationWizard from '../pages/ApplicationWizard'

vi.mock('../utils/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
  TOKEN_KEY: 'admissionsToken',
}))

const mockNavigate = vi.fn()
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom')
  return { ...actual, useNavigate: () => mockNavigate }
})

import api from '../utils/api'

const PARENT_USER = {
  id: 1, email: 'mum@test.com', role: 'parent', school_id: 1,
  first_name: 'Jane', last_name: 'Doe',
}

const DRAFT = {
  id: 'draft-uuid', stage: 'draft', status: 'pending',
  first_name: 'Alice', last_name: 'Smith',
  date_of_birth: '2017-05-10', gender: 'Female', nationality: 'Zambian',
  parent_name: 'Jane Doe', relationship_to_child: 'Parent',
  parent_phone: '+260971234567', parent_email: 'mum@test.com', alternate_contact: '',
  grade_applied: 'Year 1', academic_year_target: '2027',
  campus: '', preferred_start_date: null,
  previous_school: '', previous_grade: '', previous_school_reason: '',
  document_count: 0, documents: [],
}

const SUBMITTED = {
  ...DRAFT,
  stage: 'submitted',
  application_reference: 'PCI-2027-000042',
  submitted_at: '2026-11-23T10:00:00Z',
}

function Setup({ initialEntries = ['/applications/new'] }) {
  localStorage.setItem('admissionsToken', 'parent-jwt')
  return (
    <MemoryRouter initialEntries={initialEntries}>
      <AuthProvider>
        <Routes>
          <Route path="/applications/new"      element={<ApplicationWizard />} />
          <Route path="/applications/:id/edit" element={<ApplicationWizard />} />
          <Route path="/dashboard"             element={<div>dashboard-page</div>} />
          <Route path="/applications"          element={<div>applications-page</div>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  )
}

// Helper: mock that handles auth/me, documents, and optionally a specific draft
function makeMock(draftData = null) {
  api.get.mockImplementation(url => {
    if (url.includes('/auth/me'))    return Promise.resolve({ data: PARENT_USER })
    if (url.includes('/documents'))  return Promise.resolve({ data: [] })
    if (draftData && url.includes(`/admissions/my/${draftData.id}`)) {
      return Promise.resolve({ data: draftData })
    }
    return Promise.reject({ response: { status: 404 } })
  })
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  makeMock()
  api.post.mockResolvedValue({ data: DRAFT })
  api.patch.mockResolvedValue({ data: DRAFT })
})

// Safety net: restore real timers after every test so a leaked vi.useFakeTimers()
// in one test never disables waitFor/findBy polling in the next.
afterEach(() => { vi.useRealTimers() })

// ── 1. New application renders step 1 ────────────────────────────────────────

describe('New application', () => {
  it('shows step 1 form for /applications/new', async () => {
    render(<Setup />)
    expect(await screen.findByLabelText(/first name/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/last name/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/date of birth/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/gender/i)).toBeInTheDocument()
  })

  it('shows "New Application" heading', async () => {
    render(<Setup />)
    expect(await screen.findByText('New Application')).toBeInTheDocument()
  })

  it('no Previous button on step 1', async () => {
    render(<Setup />)
    await screen.findByLabelText(/first name/i)
    expect(screen.queryByRole('button', { name: /previous/i })).not.toBeInTheDocument()
  })

  it('pre-fills parent email from authenticated user after draft creation', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    await user.type(await screen.findByLabelText(/first name/i), 'Alice')
    await user.type(screen.getByLabelText(/last name/i), 'Smith')
    await user.type(screen.getByLabelText(/date of birth/i), '2017-05-10')
    await user.selectOptions(screen.getByLabelText(/gender/i), 'Female')
    await user.click(screen.getByRole('button', { name: /continue/i }))
    // After draft creation, step 2 is shown with parent email pre-filled
    expect(await screen.findByDisplayValue('mum@test.com')).toBeInTheDocument()
  })
})

// ── 2. Load existing draft ────────────────────────────────────────────────────

describe('Load existing draft', () => {
  beforeEach(() => { makeMock(DRAFT) })

  it('shows "Resume Application" heading for edit route', async () => {
    render(<Setup initialEntries={['/applications/draft-uuid/edit']} />)
    expect(await screen.findByText('Resume Application')).toBeInTheDocument()
  })

  it('populates form with draft data when navigated back to step 1', async () => {
    const user = userEvent.setup()
    render(<Setup initialEntries={['/applications/draft-uuid/edit']} />)
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/admissions/my/draft-uuid'))
    // Inferred step = 5 (all fields filled); navigate back 4 times to step 1
    for (let i = 0; i < 4; i++) {
      await user.click(await screen.findByRole('button', { name: /previous/i }))
    }
    expect(screen.getByDisplayValue('Alice')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Smith')).toBeInTheDocument()
  })
})

// ── 3. Non-draft redirect ─────────────────────────────────────────────────────

describe('Non-draft redirect', () => {
  it('redirects to detail view when draft has non-draft stage', async () => {
    api.get.mockImplementation(url => {
      if (url.includes('/auth/me'))  return Promise.resolve({ data: PARENT_USER })
      if (url.includes('/documents')) return Promise.resolve({ data: [] })
      if (url.includes('/admissions/my/sub-uuid')) {
        return Promise.resolve({ data: { ...DRAFT, id: 'sub-uuid', stage: 'submitted' } })
      }
      return Promise.reject({ response: { status: 404 } })
    })
    render(<Setup initialEntries={['/applications/sub-uuid/edit']} />)
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith(
      '/applications/sub-uuid', { replace: true }
    ))
  })
})

// ── 4. Step 1 validation ──────────────────────────────────────────────────────

describe('Step 1 validation', () => {
  it('requires first name', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    await user.click(await screen.findByRole('button', { name: /continue/i }))
    expect(await screen.findByText(/first name is required/i)).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalledWith('/admissions/my', expect.anything())
  })

  it('requires last name', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    await user.type(await screen.findByLabelText(/first name/i), 'Alice')
    await user.click(screen.getByRole('button', { name: /continue/i }))
    expect(await screen.findByText(/last name is required/i)).toBeInTheDocument()
  })

  it('requires date of birth', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    await user.type(await screen.findByLabelText(/first name/i), 'Alice')
    await user.type(screen.getByLabelText(/last name/i), 'Smith')
    await user.click(screen.getByRole('button', { name: /continue/i }))
    expect(await screen.findByText(/date of birth is required/i)).toBeInTheDocument()
  })

  it('requires gender', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    await user.type(await screen.findByLabelText(/first name/i), 'Alice')
    await user.type(screen.getByLabelText(/last name/i), 'Smith')
    await user.type(screen.getByLabelText(/date of birth/i), '2017-05-10')
    await user.click(screen.getByRole('button', { name: /continue/i }))
    expect(await screen.findByText(/gender is required/i)).toBeInTheDocument()
  })
})

// ── 5. Draft creation on Continue ────────────────────────────────────────────

describe('Draft creation', () => {
  async function fillAndContinueStep1() {
    const user = userEvent.setup()
    render(<Setup />)
    await user.type(await screen.findByLabelText(/first name/i), 'Alice')
    await user.type(screen.getByLabelText(/last name/i), 'Smith')
    await user.type(screen.getByLabelText(/date of birth/i), '2017-05-10')
    await user.selectOptions(screen.getByLabelText(/gender/i), 'Female')
    await user.click(screen.getByRole('button', { name: /continue/i }))
    return user
  }

  it('calls POST /admissions/my on first Continue', async () => {
    await fillAndContinueStep1()
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(
      '/admissions/my',
      expect.objectContaining({ first_name: 'Alice', last_name: 'Smith' }),
    ))
  })

  it('advances to step 2 after draft creation', async () => {
    await fillAndContinueStep1()
    expect(await screen.findByLabelText(/phone number/i)).toBeInTheDocument()
  })

  it('updates URL to /applications/:id/edit after draft creation', async () => {
    await fillAndContinueStep1()
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith(
      `/applications/${DRAFT.id}/edit`, { replace: true }
    ))
  })
})

// ── 6. Duplicate draft (409) ──────────────────────────────────────────────────

describe('Duplicate draft handling', () => {
  it('shows duplicate error and resume link on 409', async () => {
    const user = userEvent.setup()
    api.post.mockRejectedValueOnce({
      response: {
        status: 409,
        data: { error: 'An active application already exists.', existing_id: 'existing-uuid' },
      },
    })
    render(<Setup />)
    await user.type(await screen.findByLabelText(/first name/i), 'Alice')
    await user.type(screen.getByLabelText(/last name/i), 'Smith')
    await user.type(screen.getByLabelText(/date of birth/i), '2017-05-10')
    await user.selectOptions(screen.getByLabelText(/gender/i), 'Female')
    await user.click(screen.getByRole('button', { name: /continue/i }))
    expect(await screen.findByText(/active application.*already exists/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /resume that application/i })).toBeInTheDocument()
  })
})

// ── 7. Step navigation ────────────────────────────────────────────────────────

describe('Step navigation', () => {
  async function getToStep2() {
    const user = userEvent.setup()
    render(<Setup />)
    await user.type(await screen.findByLabelText(/first name/i), 'Alice')
    await user.type(screen.getByLabelText(/last name/i), 'Smith')
    await user.type(screen.getByLabelText(/date of birth/i), '2017-05-10')
    await user.selectOptions(screen.getByLabelText(/gender/i), 'Female')
    await user.click(screen.getByRole('button', { name: /continue/i }))
    await screen.findByLabelText(/phone number/i)
    return user
  }

  it('advances to step 2 after valid step 1', async () => {
    await getToStep2()
    expect(screen.getByLabelText(/phone number/i)).toBeInTheDocument()
  })

  it('shows Previous button from step 2', async () => {
    await getToStep2()
    expect(screen.getByRole('button', { name: /previous/i })).toBeInTheDocument()
  })

  it('going Previous from step 2 returns to step 1', async () => {
    const user = await getToStep2()
    await user.click(screen.getByRole('button', { name: /previous/i }))
    expect(screen.getByLabelText(/first name/i)).toBeInTheDocument()
  })
})

// ── 8. Step 2 validation ──────────────────────────────────────────────────────

describe('Step 2 validation', () => {
  it('requires parent name', async () => {
    const user = userEvent.setup()
    render(<Setup />)
    // Complete step 1
    await user.type(await screen.findByLabelText(/first name/i), 'X')
    await user.type(screen.getByLabelText(/last name/i), 'Y')
    await user.type(screen.getByLabelText(/date of birth/i), '2017-01-01')
    await user.selectOptions(screen.getByLabelText(/gender/i), 'Male')
    await user.click(screen.getByRole('button', { name: /continue/i }))
    // Now on step 2 — clear the auto-filled parent name and try to continue
    await screen.findByLabelText(/phone number/i)
    await user.clear(screen.getByLabelText(/full name/i))
    api.patch.mockResolvedValue({ data: DRAFT })
    await user.click(screen.getByRole('button', { name: /continue/i }))
    expect(await screen.findByText(/parent.*guardian name is required/i)).toBeInTheDocument()
  })
})

// ── 9. Step 3 validation ──────────────────────────────────────────────────────

describe('Step 3 validation', () => {
  it('requires grade_applied', async () => {
    const user = userEvent.setup()
    // Draft with grade_applied empty → inferred step 3
    const incompleteDraft = { ...DRAFT, grade_applied: '', academic_year_target: '' }
    api.get.mockImplementation(url => {
      if (url.includes('/auth/me'))    return Promise.resolve({ data: PARENT_USER })
      if (url.includes('/documents'))  return Promise.resolve({ data: [] })
      if (url.includes('/admissions/my/draft-uuid')) return Promise.resolve({ data: incompleteDraft })
      return Promise.reject({ response: { status: 404 } })
    })
    render(<Setup initialEntries={['/applications/draft-uuid/edit']} />)
    expect(await screen.findByLabelText(/year level/i)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /continue/i }))
    expect(await screen.findByText(/year level is required/i)).toBeInTheDocument()
  })
})

// ── 10. Autosave indicator ────────────────────────────────────────────────────

describe('Autosave', () => {
  it('shows "Unsaved changes" indicator after field change when draft exists', async () => {
    const user = userEvent.setup()
    makeMock(DRAFT)
    render(<Setup initialEntries={['/applications/draft-uuid/edit']} />)
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/admissions/my/draft-uuid'))
    // Start at inferred step 5; navigate back 4 times to step 1
    for (let i = 0; i < 4; i++) {
      await user.click(await screen.findByRole('button', { name: /previous/i }))
    }
    // Type in nationality — draftId exists, scheduleSave fires, status → 'unsaved'
    await user.type(screen.getByLabelText(/nationality/i), 'Z')
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
  })
})

// ── 11. Document file validation ──────────────────────────────────────────────

describe('Document file validation', () => {
  beforeEach(() => { makeMock(DRAFT) })

  it('upload button is disabled until file selected', async () => {
    render(<Setup initialEntries={['/applications/draft-uuid/edit']} />)
    // Inferred step 5 — documents
    expect(await screen.findByRole('button', { name: /upload document/i })).toBeDisabled()
  })

  it('rejects file with unsupported extension', async () => {
    // applyAccept: false in setup bypasses userEvent's accept-filter so onChange fires with the bad file
    const user = userEvent.setup({ applyAccept: false })
    render(<Setup initialEntries={['/applications/draft-uuid/edit']} />)
    await screen.findByLabelText(/file/i)
    const badFile = new File(['content'], 'doc.docx', { type: 'application/vnd.ms-word' })
    await user.upload(screen.getByLabelText(/file/i), badFile)
    expect(await screen.findByText(/only pdf, jpg/i)).toBeInTheDocument()
  })

  it('rejects file over 10 MB', async () => {
    const user = userEvent.setup()
    render(<Setup initialEntries={['/applications/draft-uuid/edit']} />)
    await screen.findByLabelText(/file/i)
    // Build a file whose .size property reports > 10 MB
    const bigContent = new Uint8Array(1)
    const bigFile = new File([bigContent], 'big.pdf', { type: 'application/pdf' })
    Object.defineProperty(bigFile, 'size', { value: 11 * 1024 * 1024, configurable: true })
    await user.upload(screen.getByLabelText(/file/i), bigFile)
    expect(await screen.findByText(/10 mb or smaller/i)).toBeInTheDocument()
  })
})

// ── 12. Document upload success ───────────────────────────────────────────────

describe('Document upload', () => {
  it('shows uploaded document in list after successful upload', async () => {
    const user = userEvent.setup()
    const uploadedDoc = {
      id: 'doc-1', doc_type: 'birth_certificate',
      original_filename: 'birth.pdf', file_size: 102400,
      uploaded_at: '2026-11-23T10:00:00Z',
    }
    api.get.mockImplementation(url => {
      if (url.includes('/auth/me'))    return Promise.resolve({ data: PARENT_USER })
      if (url.includes('/documents'))  return Promise.resolve({ data: [] })
      if (url.includes('/admissions/my/draft-uuid')) return Promise.resolve({ data: DRAFT })
      return Promise.reject({ response: { status: 404 } })
    })
    api.post.mockImplementation(url => {
      if (url.includes('documents')) return Promise.resolve({ data: uploadedDoc })
      return Promise.resolve({ data: DRAFT })
    })
    render(<Setup initialEntries={['/applications/draft-uuid/edit']} />)
    await screen.findByLabelText(/file/i)
    const goodFile = new File(['pdf content'], 'birth.pdf', { type: 'application/pdf' })
    await user.upload(screen.getByLabelText(/file/i), goodFile)
    await user.click(screen.getByRole('button', { name: /upload document/i }))
    expect(await screen.findByText('birth.pdf')).toBeInTheDocument()
  })
})

// ── 13. Upload server error ───────────────────────────────────────────────────

describe('Document upload error', () => {
  it('shows upload error message on API failure', async () => {
    const user = userEvent.setup()
    api.get.mockImplementation(url => {
      if (url.includes('/auth/me'))    return Promise.resolve({ data: PARENT_USER })
      if (url.includes('/documents'))  return Promise.resolve({ data: [] })
      if (url.includes('/admissions/my/draft-uuid')) return Promise.resolve({ data: DRAFT })
      return Promise.reject({ response: { status: 404 } })
    })
    api.post.mockImplementation(url => {
      if (url.includes('documents')) {
        return Promise.reject({
          response: { status: 422, data: { error: 'Unsupported file format.' } },
        })
      }
      return Promise.resolve({ data: DRAFT })
    })
    render(<Setup initialEntries={['/applications/draft-uuid/edit']} />)
    await screen.findByLabelText(/file/i)
    const file = new File(['data'], 'test.pdf', { type: 'application/pdf' })
    await user.upload(screen.getByLabelText(/file/i), file)
    await user.click(screen.getByRole('button', { name: /upload document/i }))
    expect(await screen.findByText(/unsupported file format/i)).toBeInTheDocument()
  })
})

// ── 14-18. Review step and submission ─────────────────────────────────────────

// Shared helper: load an existing fully-filled draft (inferred step 5), advance to step 6
async function getToStep6(draftOverride = {}) {
  const user = userEvent.setup()
  const draftData = { ...DRAFT, ...draftOverride }
  api.get.mockImplementation(url => {
    if (url.includes('/auth/me'))    return Promise.resolve({ data: PARENT_USER })
    if (url.includes('/documents'))  return Promise.resolve({ data: [] })
    if (url.includes(`/admissions/my/${draftData.id}`)) return Promise.resolve({ data: draftData })
    return Promise.reject({ response: { status: 404 } })
  })
  render(<Setup initialEntries={[`/applications/${draftData.id}/edit`]} />)
  // Wait for step 5 to appear, then advance to step 6
  await screen.findByRole('button', { name: /continue/i })
  await user.click(screen.getByRole('button', { name: /continue/i }))
  return user
}

describe('Review step', () => {
  it('shows all four review sections on step 6', async () => {
    await getToStep6()
    expect(await screen.findByText('Child Information')).toBeInTheDocument()
    expect(screen.getByText('Parent / Guardian')).toBeInTheDocument()
    expect(screen.getByText('Academic Preferences')).toBeInTheDocument()
    expect(screen.getByText('Previous Education')).toBeInTheDocument()
  })

  it('shows declaration checkbox on step 6', async () => {
    await getToStep6()
    expect(await screen.findByLabelText(/confirm.*information is accurate/i)).toBeInTheDocument()
  })

  it('shows Edit links for each section', async () => {
    await getToStep6()
    await screen.findByText('Child Information')
    const editLinks = screen.getAllByRole('button', { name: /edit/i })
    expect(editLinks.length).toBeGreaterThanOrEqual(4)
  })

  it('Edit link navigates back to the correct step', async () => {
    const user = await getToStep6()
    await screen.findByText('Child Information')
    // Click the first Edit link (child info = step 1)
    const editButtons = screen.getAllByRole('button', { name: /edit/i })
    await user.click(editButtons[0])
    expect(screen.getByLabelText(/first name/i)).toBeInTheDocument()
  })
})

describe('Submission', () => {
  it('blocks submission without declaration', async () => {
    const user = await getToStep6()
    await screen.findByRole('button', { name: /submit application/i })
    await user.click(screen.getByRole('button', { name: /submit application/i }))
    expect(await screen.findByText(/must accept the declaration/i)).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalledWith(
      expect.stringContaining('submit'), expect.anything()
    )
  })

  it('calls POST /:id/submit with declaration_accepted: "true"', async () => {
    const user = await getToStep6()
    api.post.mockResolvedValueOnce({ data: SUBMITTED })
    await user.click(await screen.findByLabelText(/confirm.*information is accurate/i))
    await user.click(screen.getByRole('button', { name: /submit application/i }))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(
      `/admissions/my/${DRAFT.id}/submit`,
      { declaration_accepted: 'true' },
    ))
  })

  it('shows confirmation screen with reference after successful submission', async () => {
    const user = await getToStep6()
    api.post.mockResolvedValueOnce({ data: SUBMITTED })
    await user.click(await screen.findByLabelText(/confirm.*information is accurate/i))
    await user.click(screen.getByRole('button', { name: /submit application/i }))
    expect(await screen.findByText('Application Submitted!')).toBeInTheDocument()
    expect(screen.getByText('PCI-2027-000042')).toBeInTheDocument()
  })

  it('shows backend error message on failed submission', async () => {
    const user = await getToStep6()
    api.post.mockRejectedValueOnce({
      response: {
        status: 422,
        data: { error: 'Application is missing required fields.', missing: ['date_of_birth'] },
      },
    })
    await user.click(await screen.findByLabelText(/confirm.*information is accurate/i))
    await user.click(screen.getByRole('button', { name: /submit application/i }))
    expect(await screen.findByText(/submission failed/i)).toBeInTheDocument()
    expect(screen.getByText(/missing required fields/i)).toBeInTheDocument()
  })

  it('confirmation screen links to dashboard and applications', async () => {
    const user = await getToStep6()
    api.post.mockResolvedValueOnce({ data: SUBMITTED })
    await user.click(await screen.findByLabelText(/confirm.*information is accurate/i))
    await user.click(screen.getByRole('button', { name: /submit application/i }))
    await screen.findByText('Application Submitted!')
    expect(screen.getByRole('link', { name: /back to dashboard/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /view all applications/i })).toBeInTheDocument()
  })
})

// ── 19. Review step shows no missing-fields callout when draft is complete ────

describe('Missing required fields on review', () => {
  it('shows NO callout when all required fields are present', async () => {
    await getToStep6()
    // All DRAFT fields are filled — the warning callout must be absent
    await screen.findByText('Child Information')
    expect(screen.queryByText(/missing required information/i)).not.toBeInTheDocument()
  })
})

// ── 20–21. Load errors ────────────────────────────────────────────────────────

describe('Load errors', () => {
  it('shows not-found message on 404', async () => {
    // Don't mock any draft data — /admissions/my/bad-id returns 404
    render(<Setup initialEntries={['/applications/bad-id/edit']} />)
    expect(await screen.findByText(/application not found/i)).toBeInTheDocument()
  })

  it('shows server error on 500', async () => {
    api.get.mockImplementation(url => {
      if (url.includes('/auth/me')) return Promise.resolve({ data: PARENT_USER })
      return Promise.reject({ response: { status: 500 } })
    })
    render(<Setup initialEntries={['/applications/err-id/edit']} />)
    expect(await screen.findByText(/could not load this application/i)).toBeInTheDocument()
  })
})

// ── Phase 2.4 Review Regressions ─────────────────────────────────────────────

// ── R1–R5. Failed save guard ──────────────────────────────────────────────────

describe('Failed PATCH guard on step advance', () => {
  // Helper: load draft (infers step 5), navigate back to step 1, set patch to fail,
  // then click Continue to trigger a saveNow failure.
  async function setupFailedContinue() {
    const user = userEvent.setup()
    makeMock(DRAFT)
    render(<Setup initialEntries={['/applications/draft-uuid/edit']} />)
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/admissions/my/draft-uuid'))
    // Navigate back to step 1 (4 Prev clicks from inferred step 5)
    for (let i = 0; i < 4; i++) {
      await user.click(await screen.findByRole('button', { name: /previous/i }))
    }
    // Arm the patch to reject AFTER navigation (can't set it earlier or draft-load fails)
    api.patch.mockRejectedValue({ response: { status: 500 } })
    // Click Continue — triggers saveNow, which rejects
    await user.click(screen.getByRole('button', { name: /continue/i }))
    return user
  }

  it('shows accessible save-failed callout when PATCH rejects on Continue', async () => {
    await setupFailedContinue()
    // findByRole('alert') finds the callout div; its text includes 'could not save'
    const alert = await screen.findByRole('alert', { name: /save failed/i })
    expect(alert).toBeInTheDocument()
    expect(alert.textContent).toMatch(/could not save your progress/i)
  })

  it('stays on the same step after a failed save', async () => {
    await setupFailedContinue()
    await screen.findByRole('alert', { name: /save failed/i })
    // Wizard must NOT have advanced — step 1 form field is still present
    expect(screen.getByLabelText(/first name/i)).toBeInTheDocument()
  })

  it('preserves entered form values after a failed save', async () => {
    await setupFailedContinue()
    await screen.findByRole('alert', { name: /save failed/i })
    expect(screen.getByDisplayValue('Alice')).toBeInTheDocument()
  })

  it('advances after a successful retry', async () => {
    const user = await setupFailedContinue()
    await screen.findByRole('alert', { name: /save failed/i })
    // Restore patch success, click Continue again
    api.patch.mockResolvedValue({ data: DRAFT })
    await user.click(screen.getByRole('button', { name: /continue/i }))
    expect(await screen.findByLabelText(/phone number/i)).toBeInTheDocument()
  })

  it('save-failed callout is dismissed when user edits a field', async () => {
    const user = await setupFailedContinue()
    await screen.findByRole('alert', { name: /save failed/i })
    api.patch.mockResolvedValue({ data: DRAFT })
    await user.type(screen.getByLabelText(/nationality/i), 'Z')
    expect(screen.queryByRole('alert', { name: /save failed/i })).not.toBeInTheDocument()
  })
})

// ── R6. Autosave — no duplicate PATCH ────────────────────────────────────────
// Use a draft with no first_name so inferStartStep returns 1 — no navigation needed.
// Real timers are used; the debounce fires after 1500ms (well under the 5000ms test timeout).

describe('Autosave — no duplicate PATCH', () => {
  it('fires only one PATCH per editing burst via debounce (real timer)', async () => {
    const user = userEvent.setup()
    const draftAtStep1 = { ...DRAFT, first_name: '' }
    api.get.mockImplementation(url => {
      if (url.includes('/auth/me'))    return Promise.resolve({ data: PARENT_USER })
      if (url.includes('/documents'))  return Promise.resolve({ data: [] })
      if (url.includes('/admissions/my/draft-uuid')) return Promise.resolve({ data: draftAtStep1 })
      return Promise.reject({ response: { status: 404 } })
    })
    api.patch.mockResolvedValue({ data: draftAtStep1 })
    render(<Setup initialEntries={['/applications/draft-uuid/edit']} />)
    // inferStartStep returns 1 because first_name is falsy — step 1 form renders
    const natInput = await screen.findByLabelText(/nationality/i)
    api.patch.mockClear()

    // Type 3 characters in rapid succession — each call schedules a new timer,
    // cancelling the previous one (clearTimeout before each setTimeout).
    await user.type(natInput, 'ZAM')

    // Debounce has not fired yet — no PATCH immediately after typing
    expect(api.patch).not.toHaveBeenCalled()
    // SaveStatus badge should show 'Unsaved changes'
    expect(screen.getByText(/unsaved changes/i)).toBeInTheDocument()

    // Wait for the single debounced PATCH (1500ms + render); timeout 3000ms
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1), { timeout: 3000 })
  })
})

// ── R7. Document type sent to upload endpoint ─────────────────────────────────

describe('Document type contract', () => {
  it('sends the selected doc_type in FormData on upload', async () => {
    const user = userEvent.setup()
    const uploadedDoc = {
      id: 'doc-2', doc_type: 'passport', original_filename: 'id.pdf',
      file_size: 50000, uploaded_at: '2026-11-23T10:00:00Z',
    }
    api.get.mockImplementation(url => {
      if (url.includes('/auth/me'))    return Promise.resolve({ data: PARENT_USER })
      if (url.includes('/documents'))  return Promise.resolve({ data: [] })
      if (url.includes('/admissions/my/draft-uuid')) return Promise.resolve({ data: DRAFT })
      return Promise.reject({ response: { status: 404 } })
    })
    api.post.mockImplementation(url => {
      if (url.includes('documents')) return Promise.resolve({ data: uploadedDoc })
      return Promise.resolve({ data: DRAFT })
    })
    render(<Setup initialEntries={['/applications/draft-uuid/edit']} />)
    await screen.findByLabelText(/file/i)
    await user.selectOptions(screen.getByLabelText(/document type/i), 'passport')
    const file = new File(['data'], 'id.pdf', { type: 'application/pdf' })
    await user.upload(screen.getByLabelText(/file/i), file)
    await user.click(screen.getByRole('button', { name: /upload document/i }))
    await screen.findByText('id.pdf')
    // The POST body must include doc_type = 'passport'
    const docCall = api.post.mock.calls.find(c => c[0].includes('documents'))
    expect(docCall).toBeDefined()
    const fd = docCall[1]
    expect(fd.get('doc_type')).toBe('passport')
  })
})

// ── R8. Download failure — visible inline error ───────────────────────────────

describe('Download failure', () => {
  it('shows inline per-document error when download API rejects', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'open').mockReturnValue(null) // simulate blocked popup

    api.get.mockImplementation(url => {
      if (url.includes('/auth/me'))            return Promise.resolve({ data: PARENT_USER })
      if (url.includes('/documents/doc-9/download')) {
        return Promise.reject({ response: { status: 500 } })
      }
      if (url.includes('/documents'))          return Promise.resolve({ data: [
        { id: 'doc-9', doc_type: 'other', original_filename: 'thing.pdf',
          file_size: 10000, uploaded_at: '2026-11-23T10:00:00Z' },
      ]})
      if (url.includes('/admissions/my/draft-uuid')) return Promise.resolve({ data: DRAFT })
      return Promise.reject({ response: { status: 404 } })
    })

    render(<Setup initialEntries={['/applications/draft-uuid/edit']} />)
    await screen.findByRole('button', { name: /download/i })
    await user.click(screen.getByRole('button', { name: /download/i }))
    expect(await screen.findByText(/download failed/i)).toBeInTheDocument()
    window.open.mockRestore()
  })
})

// ── R9. Download — Firebase signed URL (content-type routing) ────────────────

describe('Download — response-type routing', () => {
  it('closes pre-opened window on blob (non-JSON) response', async () => {
    // Local-dev path: response is a direct binary blob, not a JSON signed URL.
    // handleDownload should close the pre-opened blank window and do a programmatic
    // anchor-click download. URL.createObjectURL is not available in jsdom so we mock it.
    const mockWin = { location: { href: '' }, close: vi.fn() }
    vi.spyOn(window, 'open').mockReturnValue(mockWin)
    // jsdom does not define URL.createObjectURL — assign directly
    const mockCreateObjectURL = vi.fn().mockReturnValue('blob:mock-url')
    const mockRevokeObjectURL = vi.fn()
    URL.createObjectURL = mockCreateObjectURL
    URL.revokeObjectURL = mockRevokeObjectURL

    const pdfBlob = new Blob(['%PDF'], { type: 'application/pdf' })
    api.get.mockImplementation(url => {
      if (url.includes('/auth/me'))            return Promise.resolve({ data: PARENT_USER })
      if (url.includes('/documents/doc-b/download')) {
        return Promise.resolve({
          data: pdfBlob,
          headers: { 'content-type': 'application/pdf' },
        })
      }
      if (url.includes('/documents'))          return Promise.resolve({ data: [
        { id: 'doc-b', doc_type: 'passport', original_filename: 'pass.pdf',
          file_size: 50000, uploaded_at: '2026-11-23T10:00:00Z' },
      ]})
      if (url.includes('/admissions/my/draft-uuid')) return Promise.resolve({ data: DRAFT })
      return Promise.reject({ response: { status: 404 } })
    })

    const user = userEvent.setup()
    render(<Setup initialEntries={['/applications/draft-uuid/edit']} />)
    await screen.findByRole('button', { name: /download/i })
    await user.click(screen.getByRole('button', { name: /download/i }))
    // Blob path: pre-opened blank window is closed, createObjectURL is called
    await waitFor(() => expect(mockWin.close).toHaveBeenCalled())
    expect(mockCreateObjectURL).toHaveBeenCalledWith(pdfBlob)
    expect(screen.queryByText(/download failed/i)).not.toBeInTheDocument()

    window.open.mockRestore()
    delete URL.createObjectURL
    delete URL.revokeObjectURL
  })
})

// ── R10. StrictMode safety ────────────────────────────────────────────────────
// React 18 StrictMode invokes effects twice (setup → cleanup → setup). The fix
// sets isMountedRef.current = true inside the cleanup effect's setup function so
// the second setup re-enables async state updates after the first cleanup.

describe('StrictMode safety', () => {
  it('loads existing draft and exits loading state under React 18 StrictMode', async () => {
    // Use a draft with only first_name filled so inferStartStep returns 1,
    // placing the wizard at step 1 where the first_name input is visible.
    const draftAtStep1 = { ...DRAFT, last_name: '', date_of_birth: '', gender: '' }
    makeMock(draftAtStep1)
    render(
      <StrictMode>
        <Setup initialEntries={['/applications/draft-uuid/edit']} />
      </StrictMode>
    )
    // If isMountedRef were permanently false after the first StrictMode cleanup,
    // the draft load callback would bail out and 'Alice' would never appear.
    expect(await screen.findByDisplayValue('Alice')).toBeInTheDocument()
  })
})

// ── R11. Download — Firebase signed-URL success ───────────────────────────────
// window.open('', '_blank') (without noopener) returns a usable WindowProxy.
// handleDownload navigates it to the signed URL after the async API call.

describe('Download — Firebase signed-URL success', () => {
  it('sets pre-opened window href to the Firebase signed URL', async () => {
    const mockWin = { location: { href: '' }, close: vi.fn() }
    vi.spyOn(window, 'open').mockReturnValue(mockWin)

    api.get.mockImplementation(url => {
      if (url.includes('/auth/me'))             return Promise.resolve({ data: PARENT_USER })
      if (url.includes('/documents/doc-f/download')) {
        // Use a plain mock rather than a real Blob to avoid jsdom Blob.text() issues.
        const mockBlob = { text: () => Promise.resolve(JSON.stringify({ url: 'https://storage.googleapis.com/signed?tok=abc', expires_in_seconds: 300 })) }
        return Promise.resolve({ data: mockBlob, headers: { 'content-type': 'application/json' } })
      }
      if (url.includes('/documents')) return Promise.resolve({ data: [
        { id: 'doc-f', doc_type: 'passport', original_filename: 'pass.pdf',
          file_size: 50000, uploaded_at: '2026-11-23T10:00:00Z' },
      ]})
      if (url.includes('/admissions/my/draft-uuid')) return Promise.resolve({ data: DRAFT })
      return Promise.reject({ response: { status: 404 } })
    })

    const user = userEvent.setup()
    render(<Setup initialEntries={['/applications/draft-uuid/edit']} />)
    await screen.findByRole('button', { name: /download/i })
    await user.click(screen.getByRole('button', { name: /download/i }))

    await waitFor(() =>
      expect(mockWin.location.href).toBe('https://storage.googleapis.com/signed?tok=abc')
    )
    // The blank window must NOT be closed on success
    expect(mockWin.close).not.toHaveBeenCalled()
    expect(screen.queryByText(/download failed/i)).not.toBeInTheDocument()

    window.open.mockRestore()
  })

  it('falls back to anchor click when popup is blocked (window.open returns null)', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null) // popup blocked

    // Capture the fallback anchor when click() fires so we can assert on its
    // href, target, and rel attributes as they were set at the moment of click.
    let clickedAnchor = null
    const origCreateElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation(tag => {
      const el = origCreateElement(tag)
      if (tag === 'a') {
        Object.defineProperty(el, 'click', {
          value: vi.fn(() => { clickedAnchor = el }),
          configurable: true,
          writable: true,
        })
      }
      return el
    })

    api.get.mockImplementation(url => {
      if (url.includes('/auth/me'))             return Promise.resolve({ data: PARENT_USER })
      if (url.includes('/documents/doc-g/download')) {
        const mockBlob = { text: () => Promise.resolve(JSON.stringify({ url: 'https://storage.googleapis.com/signed?tok=xyz', expires_in_seconds: 300 })) }
        return Promise.resolve({ data: mockBlob, headers: { 'content-type': 'application/json' } })
      }
      if (url.includes('/documents')) return Promise.resolve({ data: [
        { id: 'doc-g', doc_type: 'birth_certificate', original_filename: 'birth.pdf',
          file_size: 30000, uploaded_at: '2026-11-23T10:00:00Z' },
      ]})
      if (url.includes('/admissions/my/draft-uuid')) return Promise.resolve({ data: DRAFT })
      return Promise.reject({ response: { status: 404 } })
    })

    const user = userEvent.setup()
    render(<Setup initialEntries={['/applications/draft-uuid/edit']} />)
    await screen.findByRole('button', { name: /download/i })
    await user.click(screen.getByRole('button', { name: /download/i }))

    // Fallback anchor must be created and clicked; verify URL, target, and rel
    await waitFor(() => expect(clickedAnchor).not.toBeNull())
    expect(clickedAnchor.href).toBe('https://storage.googleapis.com/signed?tok=xyz')
    expect(clickedAnchor.target).toBe('_blank')
    expect(clickedAnchor.rel).toBe('noopener noreferrer')
    expect(screen.queryByText(/download failed/i)).not.toBeInTheDocument()

    window.open.mockRestore()
    document.createElement.mockRestore()
  })
})
