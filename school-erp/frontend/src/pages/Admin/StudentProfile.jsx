import { useState, useEffect } from 'react'
import { useParams, Link } from 'react-router-dom'
import { ArrowLeft, Download, Plus, Trash2, User, Bus } from 'lucide-react'
import api, { resolveMediaUrl } from '../../utils/api'
import toast from 'react-hot-toast'
import { usePdfPreview } from '../../context/PdfPreviewContext'
import { useAuth } from '../../context/AuthContext'

export default function StudentProfile() {
  const { id } = useParams()
  const { user } = useAuth()
  const basePath = user?.role === 'receptionist' ? '/receptionist' : user?.role === 'librarian' ? '/librarian' : '/admin'
  const { previewPdf } = usePdfPreview()
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [showLinkForm, setShowLinkForm] = useState(false)
  const [linkForm, setLinkForm] = useState({ email: '', first_name: '', last_name: '', phone: '', relationship: 'guardian', password: '' })

  const load = () => {
    api.get(`/students/${id}/profile`).then(r => setProfile(r.data)).catch(() => setProfile(null)).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [id])

  const handleLinkParent = async (e) => {
    e.preventDefault()
    try {
      await api.post(`/students/${id}/link-parent`, linkForm)
      toast.success('Guardian linked')
      setShowLinkForm(false)
      setLinkForm({ email: '', first_name: '', last_name: '', phone: '', relationship: 'guardian', password: '' })
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Failed to link guardian') }
  }

  const handleUnlink = async (parentId) => {
    try { await api.delete(`/students/${id}/link-parent/${parentId}`); toast.success('Guardian unlinked'); load() }
    catch { toast.error('Failed to unlink guardian') }
  }

  const handleReportCard = () => previewPdf(`/grades/student/${id}/report-card.pdf`, `report-card-${profile.student.student_number}.pdf`)

  if (loading) return <div className="loading">Loading...</div>
  if (!profile) return <div className="empty"><div className="empty-title">Student not found</div></div>

  const { student, parents, attendance, grades, fees, transport } = profile
  const overall = grades.filter(g => g.average !== null)
  const overallAvg = overall.length ? Math.round(overall.reduce((a, b) => a + parseFloat(b.average), 0) / overall.length * 10) / 10 : null

  return (
    <div>
      <Link to={`${basePath}/students`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--muted)', textDecoration: 'none', marginBottom: 14 }}>
        <ArrowLeft size={14} strokeWidth={2} /> Back to Students
      </Link>

      <div className="page-header flex justify-between items-center">
        <div className="flex items-center gap-3">
          <div style={{ width: 56, height: 56, borderRadius: '50%', overflow: 'hidden', background: '#F1F5F9', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)' }}>
            {student.photo_url ? <img src={resolveMediaUrl(student.photo_url)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <User size={26} strokeWidth={1.5} />}
          </div>
          <div>
            <h1 className="page-title">{student.first_name} {student.last_name}</h1>
            <p className="page-subtitle">
              <span style={{ fontFamily: 'monospace', color: '#1C4ED8' }}>{student.student_number}</span>
              {' · '}{student.class_name || 'No class'} {student.grade_name ? `(${student.grade_name})` : ''}
              {' · '}<span className={`badge ${student.is_active ? 'badge-green' : 'badge-gray'}`}>{student.is_active ? 'Active' : 'Inactive'}</span>
            </p>
          </div>
        </div>
        <button className="btn btn-secondary" onClick={handleReportCard}><Download size={14} strokeWidth={2} /> Report card</button>
      </div>

      <div className="stat-grid">
        <div className="stat-card"><div className="stat-label">Attendance Rate</div><div className="stat-value" style={{ color: 'var(--green)' }}>{attendance.rate ?? '—'}%</div></div>
        <div className="stat-card"><div className="stat-label">Overall Average</div><div className="stat-value">{overallAvg !== null ? `${overallAvg}%` : '—'}</div></div>
        <div className="stat-card"><div className="stat-label">Fee Balance</div><div className="stat-value" style={{ color: fees.balance > 0 ? 'var(--red)' : 'var(--green)' }}>K {fees.balance.toLocaleString()}</div></div>
        <div className="stat-card"><div className="stat-label">Subjects Graded</div><div className="stat-value">{grades.length}</div></div>
      </div>

      <div className="grid-2">
        <div className="card mb-4">
          <div className="card-header">
            <span className="card-title">Guardians</span>
            <button className="btn btn-ghost btn-sm" onClick={() => setShowLinkForm(!showLinkForm)}><Plus size={13} strokeWidth={2} /> Link guardian</button>
          </div>
          <div className="card-body">
            {showLinkForm && (
              <form onSubmit={handleLinkParent} className="mb-4" style={{ paddingBottom: 16, borderBottom: '1px solid var(--border)' }}>
                <div className="form-row">
                  <div className="form-group"><label className="form-label">First Name *</label><input className="form-control" required value={linkForm.first_name} onChange={e => setLinkForm({ ...linkForm, first_name: e.target.value })} /></div>
                  <div className="form-group"><label className="form-label">Last Name *</label><input className="form-control" required value={linkForm.last_name} onChange={e => setLinkForm({ ...linkForm, last_name: e.target.value })} /></div>
                </div>
                <div className="form-row">
                  <div className="form-group"><label className="form-label">Email *</label><input className="form-control" type="email" required value={linkForm.email} onChange={e => setLinkForm({ ...linkForm, email: e.target.value })} /></div>
                  <div className="form-group"><label className="form-label">Phone</label><input className="form-control" value={linkForm.phone} onChange={e => setLinkForm({ ...linkForm, phone: e.target.value })} /></div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label className="form-label">Relationship</label>
                    <select className="form-control" value={linkForm.relationship} onChange={e => setLinkForm({ ...linkForm, relationship: e.target.value })}>
                      <option value="mother">Mother</option><option value="father">Father</option><option value="guardian">Guardian</option>
                    </select>
                  </div>
                  <div className="form-group"><label className="form-label">Portal Password (optional)</label><input className="form-control" type="password" placeholder="Leave blank for no portal access" value={linkForm.password} onChange={e => setLinkForm({ ...linkForm, password: e.target.value })} /></div>
                </div>
                <p className="text-muted text-sm mb-4">If an email matches an existing guardian, they'll be linked to this student instead of creating a duplicate.</p>
                <div className="flex gap-2">
                  <button type="submit" className="btn btn-primary btn-sm">Link guardian</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowLinkForm(false)}>Cancel</button>
                </div>
              </form>
            )}
            {parents.length === 0 ? (
              <p className="text-muted text-sm">No guardians linked yet</p>
            ) : parents.map(p => (
              <div key={p.id} className="flex justify-between items-center" style={{ padding: '8px 0', borderBottom: '1px solid #F1F5F9' }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{p.first_name} {p.last_name} <span className="badge badge-blue" style={{ textTransform: 'capitalize', marginLeft: 4 }}>{p.relationship}</span></div>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>{p.email} {p.phone ? `· ${p.phone}` : ''} {p.user_id ? '· Has portal access' : '· No portal access'}</div>
                </div>
                <button className="btn btn-ghost btn-sm" onClick={() => handleUnlink(p.id)}><Trash2 size={13} strokeWidth={2} /></button>
              </div>
            ))}
          </div>
        </div>

        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Transport</span></div>
          <div className="card-body">
            {!transport ? (
              <p className="text-muted text-sm flex items-center gap-2"><Bus size={14} strokeWidth={2} /> Not assigned to a bus route</p>
            ) : (
              <div style={{ fontSize: 13 }}>
                <div><strong>{transport.route_name}</strong></div>
                <div style={{ color: 'var(--muted)', fontSize: 12, marginTop: 4 }}>Stop: {transport.stop_name || '—'} · Vehicle: {transport.plate_number || '—'}</div>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="card mb-4">
        <div className="card-header"><span className="card-title">Subject Performance</span></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Subject</th><th>Assessments</th><th>Average</th></tr></thead>
            <tbody>
              {grades.length === 0 ? (
                <tr><td colSpan={3} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No grades recorded yet</td></tr>
              ) : grades.map(g => (
                <tr key={g.subject}>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{g.subject}</td>
                  <td>{g.assessment_count}</td>
                  <td>{g.average !== null ? `${g.average}%` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><span className="card-title">Fee Invoices</span></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Fee Type</th><th>Due</th><th>Paid</th><th>Status</th></tr></thead>
            <tbody>
              {fees.invoices.length === 0 ? (
                <tr><td colSpan={4} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No invoices yet</td></tr>
              ) : fees.invoices.map(inv => (
                <tr key={inv.id}>
                  <td style={{ fontWeight: 600, color: 'var(--ink)' }}>{inv.fee_type}</td>
                  <td>K {parseFloat(inv.amount_due).toLocaleString()}</td>
                  <td>K {parseFloat(inv.amount_paid).toLocaleString()}</td>
                  <td><span className={`badge ${inv.status === 'paid' ? 'badge-green' : inv.status === 'partial' ? 'badge-amber' : 'badge-red'}`}>{inv.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
