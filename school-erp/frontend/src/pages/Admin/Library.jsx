import { useState, useEffect } from 'react'
import { BookOpen, Plus, AlertCircle, CheckCircle, BookMarked, Clock, RotateCcw, X } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const FINE_PER_DAY = 2
const REPLACEMENT_FINE = 200
const CATEGORIES = ['All', 'Fiction', 'Early Reader', 'Science', 'Religious Studies', 'Reference']

const CATEGORY_BADGE = {
  'Fiction':           'badge-blue',
  'Early Reader':      'badge-amber',
  'Science':           'badge-green',
  'Religious Studies': 'badge-red',
}
const CONDITION_META = {
  good:    { label: 'Good',    badge: 'badge-green',  desc: 'No damage noted' },
  damaged: { label: 'Damaged', badge: 'badge-amber',  desc: 'Visible wear or damage' },
  lost:    { label: 'Lost',    badge: 'badge-red',    desc: `K ${REPLACEMENT_FINE} replacement fine` },
}

function CategoryBadge({ cat }) {
  if (!cat) return <span style={{ color: 'var(--muted)' }}>—</span>
  return <span className={`badge ${CATEGORY_BADGE[cat] || 'badge-blue'}`}>{cat}</span>
}

function overdueInfo(loan) {
  if (!loan.is_overdue) return null
  const days = Math.max(1, Math.floor((Date.now() - new Date(loan.due_date)) / 86400000))
  return { days, fine: days * FINE_PER_DAY }
}

export default function Library() {
  const [summary, setSummary] = useState(null)
  const [books, setBooks] = useState([])
  const [loans, setLoans] = useState([])
  const [returned, setReturned] = useState([])
  const [students, setStudents] = useState([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [categoryFilter, setCategoryFilter] = useState('All')

  const [showBookForm, setShowBookForm] = useState(false)
  const [bookForm, setBookForm] = useState({ title: '', author: '', isbn: '', category: '', total_copies: 1 })

  const [showCheckoutForm, setShowCheckoutForm] = useState(false)
  const defaultDueDate = new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0]
  const [checkoutForm, setCheckoutForm] = useState({ book_id: '', student_id: '', due_date: defaultDueDate })

  // { loanId, bookTitle, studentName, daysOverdue, condition }
  const [checkinModal, setCheckinModal] = useState(null)

  const load = () => {
    api.get('/library/summary').then(r => setSummary(r.data)).catch(() => {})
    api.get('/library/books', { params: { search } })
      .then(r => setBooks(r.data)).catch(() => setBooks([])).finally(() => setLoading(false))
    api.get('/library/loans', { params: { status: 'issued' } })
      .then(r => setLoans(r.data)).catch(() => setLoans([]))
    api.get('/library/loans', { params: { status: 'returned', limit: 5 } })
      .then(r => setReturned(r.data)).catch(() => setReturned([]))
  }

  useEffect(() => { load() }, [search])
  useEffect(() => {
    api.get('/students', { params: { limit: 500 } })
      .then(r => setStudents(r.data.students)).catch(() => setStudents([]))
  }, [])

  const handleAddBook = async (e) => {
    e.preventDefault()
    try {
      await api.post('/library/books', bookForm)
      toast.success('Book added to catalog')
      setShowBookForm(false)
      setBookForm({ title: '', author: '', isbn: '', category: '', total_copies: 1 })
      load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to add book')
    }
  }

  const handleCheckout = async (e) => {
    e.preventDefault()
    try {
      await api.post('/library/checkout', checkoutForm)
      toast.success('Book checked out')
      setShowCheckoutForm(false)
      setCheckoutForm({ book_id: '', student_id: '', due_date: defaultDueDate })
      load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Checkout failed')
    }
  }

  const openCheckin = (loan) => {
    const od = overdueInfo(loan)
    setCheckinModal({
      loanId: loan.id,
      bookTitle: loan.book_title,
      studentName: loan.student_name,
      daysOverdue: od?.days || 0,
      condition: 'good',
    })
  }

  const handleCheckin = async () => {
    if (!checkinModal) return
    try {
      const res = await api.post(`/library/checkin/${checkinModal.loanId}`, { condition: checkinModal.condition })
      const fine = parseFloat(res.data.fine_amount)
      if (checkinModal.condition === 'lost') {
        toast.success(`Marked as lost — K ${fine.toFixed(2)} replacement fine recorded`)
      } else {
        toast.success(fine > 0 ? `Returned — K ${fine.toFixed(2)} overdue fine` : 'Book returned successfully')
      }
      setCheckinModal(null)
      load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Check-in failed')
    }
  }

  // Overdue loans bubble to the top, then sorted by earliest due date
  const sortedLoans = [...loans].sort((a, b) => {
    if (a.is_overdue !== b.is_overdue) return a.is_overdue ? -1 : 1
    return new Date(a.due_date) - new Date(b.due_date)
  })

  const filteredBooks = categoryFilter === 'All'
    ? books
    : books.filter(b => b.category === categoryFilter)

  const overdueCount = loans.filter(l => l.is_overdue).length

  return (
    <div>
      {/* ── Header ── */}
      <div className="page-header flex justify-between items-center" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 className="page-title">Library</h1>
          <p className="page-subtitle">Catalog, checkout & returns</p>
        </div>
        <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" onClick={() => setShowCheckoutForm(!showCheckoutForm)}>
            <BookOpen size={15} strokeWidth={2} /> Check out a book
          </button>
          <button className="btn btn-primary" onClick={() => setShowBookForm(!showBookForm)}>
            <Plus size={15} strokeWidth={2} /> Add book
          </button>
        </div>
      </div>

      {/* ── Stat cards ── */}
      <div className="stat-grid">
        <div className="stat-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
            <div className="stat-label">Titles</div>
            <BookMarked size={16} strokeWidth={1.75} style={{ color: 'var(--primary)', opacity: 0.55, flexShrink: 0 }} />
          </div>
          <div className="stat-value">{summary?.total_titles ?? '—'}</div>
        </div>
        <div className="stat-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
            <div className="stat-label">Total Copies</div>
            <BookOpen size={16} strokeWidth={1.75} style={{ color: 'var(--muted)', opacity: 0.55, flexShrink: 0 }} />
          </div>
          <div className="stat-value">{summary?.total_copies ?? '—'}</div>
        </div>
        <div className="stat-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
            <div className="stat-label">Available</div>
            <CheckCircle size={16} strokeWidth={1.75} style={{ color: 'var(--green)', opacity: 0.55, flexShrink: 0 }} />
          </div>
          <div className="stat-value" style={{ color: 'var(--green)' }}>{summary?.available_copies ?? '—'}</div>
        </div>
        <div className="stat-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
            <div className="stat-label">Overdue</div>
            <AlertCircle size={16} strokeWidth={1.75} style={{ color: 'var(--red)', opacity: 0.55, flexShrink: 0 }} />
          </div>
          <div className="stat-value" style={{ color: summary?.overdue_count > 0 ? 'var(--red)' : undefined }}>
            {summary?.overdue_count ?? '—'}
          </div>
        </div>
      </div>

      {/* ── Checkout form ── */}
      {showCheckoutForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Check out a book</span></div>
          <div className="card-body">
            <form onSubmit={handleCheckout}>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Book *</label>
                  <select className="form-control" required value={checkoutForm.book_id}
                    onChange={e => setCheckoutForm({ ...checkoutForm, book_id: e.target.value })}>
                    <option value="">Select a book</option>
                    {books.filter(b => b.available_copies > 0).map(b => (
                      <option key={b.id} value={b.id}>{b.title} ({b.available_copies} available)</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Student *</label>
                  <select className="form-control" required value={checkoutForm.student_id}
                    onChange={e => setCheckoutForm({ ...checkoutForm, student_id: e.target.value })}>
                    <option value="">Select a student</option>
                    {students.map(s => (
                      <option key={s.id} value={s.id}>{s.first_name} {s.last_name} ({s.student_number})</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="form-group" style={{ maxWidth: 220 }}>
                <label className="form-label">Due date *</label>
                <input className="form-control" type="date" required value={checkoutForm.due_date}
                  onChange={e => setCheckoutForm({ ...checkoutForm, due_date: e.target.value })} />
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary" disabled={!checkoutForm.book_id || !checkoutForm.student_id}>Check out</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowCheckoutForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Add book form ── */}
      {showBookForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Add a book</span></div>
          <div className="card-body">
            <form onSubmit={handleAddBook}>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Title *</label>
                  <input className="form-control" required value={bookForm.title}
                    onChange={e => setBookForm({ ...bookForm, title: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Author</label>
                  <input className="form-control" value={bookForm.author}
                    onChange={e => setBookForm({ ...bookForm, author: e.target.value })} />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">ISBN</label>
                  <input className="form-control" value={bookForm.isbn}
                    onChange={e => setBookForm({ ...bookForm, isbn: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">Category</label>
                  <select className="form-control" value={bookForm.category}
                    onChange={e => setBookForm({ ...bookForm, category: e.target.value })}>
                    <option value="">— select —</option>
                    {CATEGORIES.filter(c => c !== 'All').map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
              </div>
              <div className="form-group" style={{ maxWidth: 160 }}>
                <label className="form-label">Copies</label>
                <input className="form-control" type="number" min={1} value={bookForm.total_copies}
                  onChange={e => setBookForm({ ...bookForm, total_copies: e.target.value })} />
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Add book</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowBookForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Category filter pills + search ── */}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {CATEGORIES.map(cat => {
          const count = cat === 'All' ? books.length : books.filter(b => b.category === cat).length
          const active = categoryFilter === cat
          return (
            <button key={cat} onClick={() => setCategoryFilter(cat)} style={{
              padding: '4px 13px', borderRadius: 20, border: '1.5px solid', cursor: 'pointer',
              fontSize: 12, fontWeight: 500, lineHeight: '20px',
              background: active ? 'var(--primary)' : 'transparent',
              color: active ? '#fff' : 'var(--muted)',
              borderColor: active ? 'var(--primary)' : 'var(--border)',
              transition: 'all .15s',
            }}>
              {cat}{count > 0 && <span style={{ marginLeft: 5, opacity: active ? 0.75 : 0.6 }}>({count})</span>}
            </button>
          )
        })}
      </div>
      <div className="flex gap-2 mb-4" style={{ flexWrap: 'wrap' }}>
        <input className="form-control" placeholder="Search by title, author or ISBN…"
          style={{ maxWidth: 340, flex: 1 }} value={search} onChange={e => setSearch(e.target.value)} />
      </div>

      {/* ── Catalog table ── */}
      <div className="card mb-4">
        <div className="card-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span className="card-title">Catalog</span>
          {!loading && filteredBooks.length > 0 && (
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
              {filteredBooks.length} title{filteredBooks.length !== 1 ? 's' : ''}
            </span>
          )}
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Title</th><th>Author</th><th>Category</th><th>ISBN</th><th>Copies</th></tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={5} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading…</td></tr>
              ) : filteredBooks.length === 0 ? (
                <tr><td colSpan={5}>
                  <div style={{ textAlign: 'center', padding: '40px 24px' }}>
                    <BookOpen size={36} strokeWidth={1.5} style={{ opacity: 0.2, display: 'block', margin: '0 auto 12px' }} />
                    <div style={{ fontWeight: 600, color: 'var(--ink)', marginBottom: 4 }}>
                      {books.length === 0 ? 'No books in the catalog' : `No ${categoryFilter} books`}
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--muted)' }}>
                      {books.length === 0
                        ? 'Click "Add book" above to start building the library collection.'
                        : `Try a different category or clear the filter.`}
                    </div>
                  </div>
                </td></tr>
              ) : filteredBooks.map(b => (
                <tr key={b.id}>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{b.title}</td>
                  <td style={{ color: 'var(--muted)' }}>{b.author || '—'}</td>
                  <td><CategoryBadge cat={b.category} /></td>
                  <td style={{ fontFamily: 'monospace', fontSize: 11, color: 'var(--muted)' }}>{b.isbn || '—'}</td>
                  <td>
                    {b.available_copies > 0
                      ? <span className="badge badge-green">{b.available_copies} / {b.total_copies} available</span>
                      : <span className="badge badge-red">All {b.total_copies} out</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Active Loans table ── */}
      <div className="card mb-4">
        <div className="card-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span className="card-title">Active Loans</span>
          {overdueCount > 0 && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--red)', fontWeight: 500 }}>
              <AlertCircle size={13} strokeWidth={2} />
              {overdueCount} overdue
            </span>
          )}
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Book</th><th>Student</th><th>Issued</th><th>Due</th><th>Status</th><th></th></tr>
            </thead>
            <tbody>
              {sortedLoans.length === 0 ? (
                <tr><td colSpan={6}>
                  <div style={{ textAlign: 'center', padding: '40px 24px' }}>
                    <Clock size={36} strokeWidth={1.5} style={{ opacity: 0.2, display: 'block', margin: '0 auto 12px' }} />
                    <div style={{ fontWeight: 600, color: 'var(--ink)', marginBottom: 4 }}>No books currently on loan</div>
                    <div style={{ fontSize: 13, color: 'var(--muted)' }}>Use "Check out a book" to issue a book to a student.</div>
                  </div>
                </td></tr>
              ) : sortedLoans.map(l => {
                const od = overdueInfo(l)
                return (
                  <tr key={l.id}>
                    <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{l.book_title}</td>
                    <td>
                      {l.student_name}{' '}
                      <span style={{ fontFamily: 'monospace', fontSize: 11, color: '#1C4ED8' }}>({l.student_number})</span>
                    </td>
                    <td style={{ fontSize: 12, color: 'var(--muted)' }}>{new Date(l.issued_date).toLocaleDateString()}</td>
                    <td style={{ fontSize: 12, color: od ? 'var(--red)' : 'var(--muted)', fontWeight: od ? 600 : undefined }}>
                      {new Date(l.due_date).toLocaleDateString()}
                    </td>
                    <td>
                      {od
                        ? <span className="badge badge-red" title={`K ${od.fine.toFixed(2)} estimated fine`}>
                            Overdue · {od.days}d
                          </span>
                        : <span className="badge badge-amber">Issued</span>}
                    </td>
                    <td>
                      <button className="btn btn-secondary btn-sm" onClick={() => openCheckin(l)}>
                        Check in
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Recently Returned ── */}
      {returned.length > 0 && (
        <div className="card">
          <div className="card-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <RotateCcw size={14} strokeWidth={2} style={{ opacity: 0.5 }} />
              Recently Returned
            </span>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>Last {returned.length}</span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Book</th><th>Student</th><th>Returned</th><th>Condition</th><th>Fine</th></tr>
              </thead>
              <tbody>
                {returned.map(r => {
                  const meta = CONDITION_META[r.returned_condition || 'good']
                  const fine = parseFloat(r.fine_amount || 0)
                  return (
                    <tr key={r.id}>
                      <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{r.book_title}</td>
                      <td style={{ color: 'var(--muted)' }}>
                        {r.student_name}{' '}
                        <span style={{ fontFamily: 'monospace', fontSize: 11 }}>({r.student_number})</span>
                      </td>
                      <td style={{ fontSize: 12, color: 'var(--muted)' }}>
                        {r.returned_date ? new Date(r.returned_date).toLocaleDateString() : '—'}
                      </td>
                      <td><span className={`badge ${meta.badge}`}>{meta.label}</span></td>
                      <td style={{ fontSize: 13, color: fine > 0 ? 'var(--red)' : 'var(--muted)', fontWeight: fine > 0 ? 600 : undefined }}>
                        {fine > 0 ? `K ${fine.toFixed(2)}` : '—'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Check-in condition modal ── */}
      {checkinModal && (
        <div
          style={{
            position: 'fixed', inset: 0, zIndex: 1000,
            background: 'rgba(0,0,0,.45)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
          }}
          onClick={e => { if (e.target === e.currentTarget) setCheckinModal(null) }}
        >
          <div className="card" style={{ width: '100%', maxWidth: 440, padding: 0, margin: 0 }}>
            <div className="card-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span className="card-title">Return Book</span>
              <button onClick={() => setCheckinModal(null)} style={{
                background: 'none', border: 'none', cursor: 'pointer',
                color: 'var(--muted)', display: 'flex', padding: 2,
              }}>
                <X size={16} strokeWidth={2} />
              </button>
            </div>
            <div className="card-body">
              {/* Book + borrower context */}
              <div style={{
                padding: '10px 14px', borderRadius: 8, marginBottom: 16,
                background: 'var(--surface-raised, rgba(0,0,0,.03))',
                border: '1px solid var(--border)',
              }}>
                <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--ink)', marginBottom: 2 }}>
                  {checkinModal.bookTitle}
                </div>
                <div style={{ fontSize: 13, color: 'var(--muted)' }}>
                  Borrower: {checkinModal.studentName}
                </div>
                {checkinModal.daysOverdue > 0 && (
                  <div style={{ fontSize: 13, color: 'var(--red)', marginTop: 6, fontWeight: 500 }}>
                    {checkinModal.daysOverdue}d overdue — K {(checkinModal.daysOverdue * FINE_PER_DAY).toFixed(2)} fine due
                  </div>
                )}
              </div>

              {/* Condition selector */}
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Book condition</label>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {Object.entries(CONDITION_META).map(([value, meta]) => {
                    const active = checkinModal.condition === value
                    const borderColor = active
                      ? (value === 'good' ? 'var(--green)' : value === 'damaged' ? '#d97706' : 'var(--red)')
                      : 'var(--border)'
                    const bg = active
                      ? (value === 'good' ? 'rgba(34,197,94,.08)' : value === 'damaged' ? 'rgba(217,119,6,.08)' : 'rgba(239,68,68,.08)')
                      : 'transparent'
                    return (
                      <button key={value} type="button"
                        onClick={() => setCheckinModal({ ...checkinModal, condition: value })}
                        style={{
                          flex: 1, minWidth: 110, padding: '10px 12px', borderRadius: 8,
                          border: `2px solid ${borderColor}`, background: bg,
                          cursor: 'pointer', textAlign: 'left', transition: 'all .12s',
                        }}>
                        <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink)' }}>{meta.label}</div>
                        <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>{meta.desc}</div>
                      </button>
                    )
                  })}
                </div>
              </div>

              {checkinModal.condition === 'lost' && (
                <div style={{
                  marginTop: 12, padding: '10px 14px', borderRadius: 8, fontSize: 13,
                  color: 'var(--red)', background: 'rgba(239,68,68,.07)',
                  border: '1px solid rgba(239,68,68,.2)',
                }}>
                  This copy will be removed from the catalog. A K{REPLACEMENT_FINE.toFixed(2)} replacement fine will be recorded.
                </div>
              )}

              <div className="flex gap-2" style={{ marginTop: 16 }}>
                <button className="btn btn-primary" onClick={handleCheckin}>
                  Confirm {checkinModal.condition === 'lost' ? 'Lost' : 'Return'}
                </button>
                <button className="btn btn-ghost" onClick={() => setCheckinModal(null)}>Cancel</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
