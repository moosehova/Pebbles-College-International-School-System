import { useState, useEffect } from 'react'
import { Plus, X, Megaphone } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const DEMO = [
  { id:'1', title:'End of term exam schedule — July 2026', body:'End of term examinations will commence on 14 July 2026. The timetable is available at the school office. All fees must be cleared before students sit exams.', priority:'urgent', audience:'all', posted_by_email:'principal@pebblescollege.edu.zm', created_at:'2026-06-24' },
  { id:'2', title:'Sports day — 5 July 2026', body:'Annual sports day will be held on 5 July 2026 at the school grounds. Parents are welcome to attend. Students should wear house colours.', priority:'normal', audience:'students', posted_by_email:'mr.tembo@pebblescollege.edu.zm', created_at:'2026-06-20' },
  { id:'3', title:'Staff development workshop', body:'All teaching staff are required to attend the pedagogy workshop on 28 June 2026 from 14:00 in the staff room. Attendance is compulsory.', priority:'high', audience:'staff', posted_by_email:'admin@pebblescollege.edu.zm', created_at:'2026-06-18' },
]

const priorityBadge = { urgent:'badge-red', high:'badge-amber', normal:'badge-blue', low:'badge-gray' }

export default function Notices() {
  const [notices, setNotices] = useState([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ title:'', body:'', priority:'normal', audience:'all' })

  useEffect(() => {
    api.get('/notices').then(r => setNotices(r.data)).catch(() => setNotices(DEMO)).finally(() => setLoading(false))
  }, [])

  const handleCreate = async (e) => {
    e.preventDefault()
    try {
      const res = await api.post('/notices', form)
      setNotices(prev => [res.data, ...prev])
      setShowForm(false)
      setForm({ title:'', body:'', priority:'normal', audience:'all' })
      toast.success('Notice posted')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to post notice')
    }
  }

  const handleDelete = async (id) => {
    try {
      await api.delete(`/notices/${id}`)
      setNotices(prev => prev.filter(n => n.id !== id))
      toast.success('Notice removed')
    } catch {
      toast.error('Failed to remove notice')
    }
  }

  return (
    <div>
      <div className="page-header flex justify-between items-center">
        <div><h1 className="page-title">Notice Board</h1><p className="page-subtitle">School-wide announcements</p></div>
        <button className="btn btn-primary" onClick={() => setShowForm(!showForm)}><Plus size={15} strokeWidth={2} /> Post notice</button>
      </div>

      {showForm && (
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">New Notice</span></div>
          <div className="card-body">
            <form onSubmit={handleCreate}>
              <div className="form-group"><label className="form-label">Title *</label><input className="form-control" required value={form.title} onChange={e=>setForm({...form,title:e.target.value})} /></div>
              <div className="form-group"><label className="form-label">Message *</label><textarea className="form-control" rows={4} required value={form.body} onChange={e=>setForm({...form,body:e.target.value})} style={{ resize:'vertical' }} /></div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">Priority</label>
                  <select className="form-control" value={form.priority} onChange={e=>setForm({...form,priority:e.target.value})}>
                    <option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option>
                  </select>
                </div>
                <div className="form-group"><label className="form-label">Audience</label>
                  <select className="form-control" value={form.audience} onChange={e=>setForm({...form,audience:e.target.value})}>
                    <option value="all">Everyone</option><option value="students">Students only</option><option value="parents">Parents only</option><option value="staff">Staff only</option>
                  </select>
                </div>
              </div>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">Post notice</button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {loading ? (
        <div className="card"><div className="card-body" style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Loading...</div></div>
      ) : notices.length === 0 ? (
        <div className="empty">
          <div className="empty-icon" style={{ display: 'flex', justifyContent: 'center' }}><Megaphone size={32} strokeWidth={1.5} /></div>
          <div className="empty-title">No notices posted yet</div>
        </div>
      ) : notices.map(n => (
        <div key={n.id} className="card mb-4">
          <div style={{ padding:'14px 20px' }}>
            <div className="flex justify-between items-center" style={{ marginBottom:8 }}>
              <div>
                <div style={{ fontWeight:700, fontSize:15, color:'var(--ink)' }}>{n.title}</div>
                <div style={{ fontSize:11, color:'var(--muted)', marginTop:3 }}>Posted by {n.posted_by_email} · {new Date(n.created_at).toLocaleDateString()}</div>
              </div>
              <div className="flex gap-2 items-center">
                <span className={`badge ${priorityBadge[n.priority]}`} style={{ textTransform:'capitalize' }}>{n.priority}</span>
                <button className="btn btn-ghost btn-sm" onClick={() => handleDelete(n.id)}><X size={13} strokeWidth={2} /></button>
              </div>
            </div>
            <p style={{ fontSize:13, color:'#475569', lineHeight:1.7 }}>{n.body}</p>
            <div style={{ marginTop:10 }}>
              <span className="badge badge-blue" style={{ textTransform:'capitalize', fontSize:11, display: 'inline-flex', alignItems: 'center', gap: 5 }}><Megaphone size={11} strokeWidth={2} /> {n.audience === 'all' ? 'Everyone' : n.audience}</span>
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}
