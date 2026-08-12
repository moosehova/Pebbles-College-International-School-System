import { useState, useEffect } from 'react'
import { BookOpen, Plus, AlertCircle, CheckCircle, BookMarked, Clock } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const CATEGORY_BADGE = {
  'Fiction': 'badge-blue',
  'Early Reader': 'badge-amber',
  'Science': 'badge-green',
  'Religious Studies': 'badge-red',
}
function CategoryBadge({ cat }) {
  if (!cat) return <span style={{ color: 'var(--muted)' }}>—</span>
  const cls = CATEGORY_BADGE[cat] || 'badge-blue'
  return <span className={`badge ${cls}`}>{cat}</span>
}

function overdueInfo(loan) {
  if (!loan.is_overdue) return null
  const days = Math.max(1, Math.floor((Date.now() - new Date(loan.due_date)) / 86400000))
  return { days, fine: days * 2 }
}

export default function Library() {
  const [summary, setSummary] = useState(null)
  const [books, setBooks] = useState([])
  const [loans, setLoans] = useState([])
  const [students, setStudents] = useState([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)

  const [showBookForm, setShowBookForm] = useState(false)
  const [bookForm, setBookForm] = useState({ title: '', author: '', isbn: '', category: '', total_copies: 1 })

  const [showCheckoutForm, setShowCheckoutForm] = useState(false)
  const defaultDueDate = new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0]
  const [checkoutForm, setCheckoutForm] = useState({ book_id: '', student_id: '', due_date: defaultDueDate })

  const load = () => {
    api.get('/library/summary').then(r => setSummary(r.data)).catch(() => {})
    api.get('/library/books', { params: { search } }).then(r => setBooks(r.data)).catch(() => setBooks([])).finally(() => setLoading(false))
    api.get('/library/loans', { params: { status: 'issued' } }).then(r => setLoans(r.data)).catch(() => setLoans([]))
  }

  useEffect(() => { load() }, [search])
  useEffect(() => { api.get('/students', { params: { limit: 500 } }).then(r => setStudents(r.data.students)).catch(() => setStudents([])) }, [])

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

  const handleCheckin = async (loanId) => {
    try {
      const res = await api.post(`/library/checkin/${loanId}`)
      const fine = parseFloat(res.data.fine_amount)
      toast.success(fine > 0 ? `Book returned — K ${fine.toFixed(2)} overdue fine` : 'Book returned')
      load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Check-in failed')
    }
  }

  const overdueCount = loans.filter(l => l.is_overdue).length

  return (
    <div>
      <div className="page-header flex justify-between items-center" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 className="page-title">Library</h1>
          <p className="page-subtitle">Catalog, checkout & returns</p>
        </div>
        <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" onClick={() => setShowCheckoutForm(!showCheckoutForm)}><BookOpen size={15} strokeWidth={2} /> Check out a book</button>
          <button className="btn btn-primary" onClick={() => setShowBookForm(!showBookForm)}><Plus size={15} strokeWidth={2} /> Add book</button>
        </div>
      </div>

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

      {showCheckoutForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Check out a book</span></div>
          <div className="card-body">
            <form onSubmit={handleCheckout}>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Book *</label>
                  <select className="form-control" required value={checkoutForm.book_id} onChange={e => setCheckoutForm({ ...checkoutForm, book_id: e.target.value })}>
                    <option value="">Select a book</option>
                    {books.filter(b => b.available_copies > 0).map(b => (
                      <option key={b.id} value={b.id}>{b.title} ({b.available_copies} available)</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Student *</label>
                  <select className="form-control" required value={checkoutForm.student_id} onChange={e => setCheckoutForm({ ...checkoutForm, student_id: e.target.value })}>
                    <option value="">Select a student</option>
                    {students.map(s => (
                      <option key={s.id} value={s.id}>{s.first_name} {s.last_name} ({s.student_number})</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="form-group" style={{ maxWidth: 220 }}>
                <label className="form-label">Due date *</label>
                <input className="form-control" type="date" required value={checkoutForm.due_date} onChange={e => setCheckoutForm({ ...checkoutForm, due_date: e.target.value })} />
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Check out</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowCheckoutForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showBookForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Add a book</span></div>
          <div className="card-body">
            <form onSubmit={handleAddBook}>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Title *</label><input className="form-control" required value={bookForm.title} onChange={e => setBookForm({ ...bookForm, title: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Author</label><input className="form-control" value={bookForm.author} onChange={e => setBookForm({ ...bookForm, author: e.target.value })} /></div>
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">ISBN</label><input className="form-control" value={bookForm.isbn} onChange={e => setBookForm({ ...bookForm, isbn: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Category</label><input className="form-control" placeholder="Fiction, Science, Early Reader…" value={bookForm.category} onChange={e => setBookForm({ ...bookForm, category: e.target.value })} /></div>
              </div>
              <div className="form-group" style={{ maxWidth: 160 }}>
                <label className="form-label">Copies</label>
                <input className="form-control" type="number" min={1} value={bookForm.total_copies} onChange={e => setBookForm({ ...bookForm, total_copies: e.target.value })} />
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Add book</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowBookForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="flex gap-2 mb-4" style={{ flexWrap: 'wrap' }}>
        <input
          className="form-control"
          placeholder="Search by title, author or ISBN..."
          style={{ maxWidth: 340, flex: 1 }}
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </div>

      <div className="card mb-4">
        <div className="card-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span className="card-title">Catalog</span>
          {!loading && books.length > 0 && (
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>{books.length} title{books.length !== 1 ? 's' : ''}</span>
          )}
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Title</th><th>Author</th><th>Category</th><th>ISBN</th><th>Copies</th></tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={5} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</td></tr>
              ) : books.length === 0 ? (
                <tr><td colSpan={5}>
                  <div style={{ textAlign: 'center', padding: '40px 24px' }}>
                    <BookOpen size={36} strokeWidth={1.5} style={{ opacity: 0.2, display: 'block', margin: '0 auto 12px' }} />
                    <div style={{ fontWeight: 600, color: 'var(--ink)', marginBottom: 4 }}>No books in the catalog</div>
                    <div style={{ fontSize: 13, color: 'var(--muted)' }}>Click "Add book" above to start building the library collection.</div>
                  </div>
                </td></tr>
              ) : books.map(b => (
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

      <div className="card">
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
            <thead><tr><th>Book</th><th>Student</th><th>Issued</th><th>Due</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {loans.length === 0 ? (
                <tr><td colSpan={6}>
                  <div style={{ textAlign: 'center', padding: '40px 24px' }}>
                    <Clock size={36} strokeWidth={1.5} style={{ opacity: 0.2, display: 'block', margin: '0 auto 12px' }} />
                    <div style={{ fontWeight: 600, color: 'var(--ink)', marginBottom: 4 }}>No books currently on loan</div>
                    <div style={{ fontSize: 13, color: 'var(--muted)' }}>Use "Check out a book" to issue a book to a student.</div>
                  </div>
                </td></tr>
              ) : loans.map(l => {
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
                    <td><button className="btn btn-secondary btn-sm" onClick={() => handleCheckin(l.id)}>Check in</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
