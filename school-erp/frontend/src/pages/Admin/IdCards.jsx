import { useEffect, useState } from 'react'
import { CreditCard, Users, UserRound, Search, RefreshCw, Printer, ShieldOff } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { resolveMediaUrl } from '../../utils/api'

export default function IdCards() {
  const [type, setType]         = useState('student')
  const [search, setSearch]     = useState('')
  const [people, setPeople]     = useState([])
  const [selected, setSelected] = useState([])
  const [loading, setLoading]   = useState(true)
  const [busy, setBusy]         = useState(false)

  const key = p => p.entity_type + ':' + p.id

  const load = async () => {
    setLoading(true)
    try {
      const r = await api.get('/id-cards', { params: { type, search } })
      setPeople(r.data.people || [])
      setSelected([])
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load records.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [type, search])

  const issueSelected = async () => {
    setBusy(true)
    try {
      const items = selected.map(v => {
        const [entity_type, entity_id] = v.split(':')
        return { entity_type, entity_id }
      })
      const r = await api.post('/id-cards/bulk-issue', { items })
      toast.success(r.data.issued + ' ID card(s) issued.')
      await load()
    } catch (e) {
      toast.error(e.response?.data?.error || 'Issue failed.')
    } finally {
      setBusy(false)
    }
  }

  const issueOne = async p => {
    setBusy(true)
    try {
      await api.post('/id-cards/issue', { entity_type: p.entity_type, entity_id: p.id })
      toast.success('Card issued.')
      await load()
    } catch (e) {
      toast.error(e.response?.data?.error || 'Issue failed.')
    } finally {
      setBusy(false)
    }
  }

  const downloadPdf = async () => {
    setBusy(true)
    try {
      const r = await api.get('/id-cards/print.pdf', {
        params: { ids: selected.join(',') },
        responseType: 'blob',
      })
      const url = URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' }))
      const a = document.createElement('a')
      a.href = url
      a.download = 'pebbles-id-cards.pdf'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1500)
    } catch (e) {
      toast.error('Could not download PDF.')
    } finally {
      setBusy(false)
    }
  }

  const revoke = async p => {
    if (!window.confirm('Revoke ' + p.first_name + ' ' + p.last_name + ' ID card?')) return
    setBusy(true)
    try {
      await api.post('/id-cards/revoke', { entity_type: p.entity_type, entity_id: p.id })
      toast.success('Card revoked.')
      await load()
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not revoke card.')
    } finally {
      setBusy(false)
    }
  }

  const active = people.filter(p => p.card_status === 'active').length

  return (
    <div>
      {/* Header */}
      <div className="page-header flex justify-between items-center" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h1 className="page-title">ID Card Management</h1>
          <p className="page-subtitle">Issue and print portrait ID cards for Pebbles College students and staff.</p>
        </div>
        <button className="btn btn-secondary" onClick={load}>
          <RefreshCw size={15} /> Refresh
        </button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
        <div className="card p-4">
          <div className="text-muted text-sm">Records</div>
          <strong className="text-2xl">{people.length}</strong>
        </div>
        <div className="card p-4">
          <div className="text-muted text-sm">Active cards</div>
          <strong className="text-2xl">{active}</strong>
        </div>
        <div className="card p-4">
          <div className="text-muted text-sm">Not issued</div>
          <strong className="text-2xl">{people.length - active}</strong>
        </div>
      </div>

      {/* Filters */}
      <div className="card mb-4">
        <div className="card-body flex flex-wrap justify-between items-center gap-3">
          <div className="flex gap-2">
            <button
              className={type === 'student' ? 'btn btn-primary' : 'btn btn-secondary'}
              onClick={() => setType('student')}
            >
              <Users size={15} /> Students
            </button>
            <button
              className={type === 'staff' ? 'btn btn-primary' : 'btn btn-secondary'}
              onClick={() => setType('staff')}
            >
              <UserRound size={15} /> Staff
            </button>
          </div>
          <div className="flex items-center gap-2">
            <Search size={16} />
            <input
              className="form-control"
              placeholder="Search name or ID number"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="card">
        <div className="card-header flex flex-wrap justify-between items-center gap-2">
          <span className="card-title">{type === 'student' ? 'Student' : 'Staff'} cards</span>
          <div className="flex gap-2">
            <button className="btn btn-secondary btn-sm" disabled={!selected.length || busy} onClick={issueSelected}>
              <CreditCard size={14} /> Issue selected
            </button>
            <button className="btn btn-primary btn-sm" disabled={!selected.length || busy} onClick={downloadPdf}>
              <Printer size={14} /> Download PDF ({selected.length})
            </button>
          </div>
        </div>

        <div className="table-responsive">
          <table className="table">
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    checked={people.length > 0 && selected.length === people.length}
                    onChange={e => setSelected(e.target.checked ? people.map(key) : [])}
                  />
                </th>
                <th>Person</th>
                <th>ID number</th>
                <th>{type === 'student' ? 'Class' : 'Position'}</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan="6">Loading…</td></tr>
              ) : people.length === 0 ? (
                <tr><td colSpan="6">No records found.</td></tr>
              ) : people.map(p => (
                <tr key={key(p)}>
                  <td>
                    <input
                      type="checkbox"
                      checked={selected.includes(key(p))}
                      onChange={() => setSelected(v =>
                        v.includes(key(p)) ? v.filter(x => x !== key(p)) : [...v, key(p)]
                      )}
                    />
                  </td>
                  <td>
                    <div className="flex items-center gap-2">
                      {p.photo_url
                        ? <img src={resolveMediaUrl(p.photo_url)} alt="" style={{ width: 34, height: 42, objectFit: 'cover', borderRadius: 5 }} />
                        : <UserRound size={20} />}
                      <strong>{p.first_name} {p.last_name}</strong>
                    </div>
                  </td>
                  <td>{p.card_number || '—'}</td>
                  <td>{p.detail || '—'}</td>
                  <td>
                    {p.card_status === 'active'
                      ? <span className="badge badge-green">Active</span>
                      : p.card_status === 'revoked'
                        ? <span className="badge badge-red">Revoked</span>
                        : <span className="badge badge-gray">Not issued</span>}
                  </td>
                  <td>
                    {p.card_status === 'active'
                      ? <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => revoke(p)}>
                          <ShieldOff size={14} /> Revoke
                        </button>
                      : <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => issueOne(p)}>
                          <CreditCard size={14} /> Issue
                        </button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card-body text-xs text-muted">
          Use existing student and staff numbers. Bulk PDF creates one portrait card per page. QR codes verify card status without exposing private records.
        </div>
      </div>
    </div>
  )
}
