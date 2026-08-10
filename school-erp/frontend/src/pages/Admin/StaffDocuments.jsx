import { useState, useEffect } from 'react'
import { Upload, FileText, Trash2 } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const docTypeBadge = { contract: 'badge-blue', certificate: 'badge-green', id: 'badge-purple', other: 'badge-gray' }

export default function StaffDocuments() {
  const [staff, setStaff] = useState([])
  const [staffId, setStaffId] = useState('')
  const [documents, setDocuments] = useState([])
  const [title, setTitle] = useState('')
  const [docType, setDocType] = useState('contract')
  const [file, setFile] = useState(null)
  const [uploading, setUploading] = useState(false)

  useEffect(() => { api.get('/staff').then(r => setStaff(r.data)).catch(() => setStaff([])) }, [])

  const load = () => {
    if (!staffId) { setDocuments([]); return }
    api.get(`/hr/staff/${staffId}/documents`).then(r => setDocuments(r.data)).catch(() => setDocuments([]))
  }
  useEffect(() => { load() }, [staffId])

  const handleUpload = async (e) => {
    e.preventDefault()
    if (!file) return toast.error('Choose a file to upload')
    const formData = new FormData()
    formData.append('file', file)
    formData.append('title', title || file.name)
    formData.append('doc_type', docType)
    setUploading(true)
    try {
      await api.post(`/hr/staff/${staffId}/documents`, formData, { headers: { 'Content-Type': 'multipart/form-data' } })
      toast.success('Document uploaded')
      setTitle(''); setFile(null); setDocType('contract')
      load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Upload failed')
    } finally {
      setUploading(false)
    }
  }

  const handleDelete = async (id) => {
    try { await api.delete(`/hr/documents/${id}`); toast.success('Document removed'); load() }
    catch { toast.error('Failed to remove document') }
  }

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Staff Documents</h1>
        <p className="page-subtitle">Contracts, certificates & ID documents</p>
      </div>

      <div className="flex gap-2 mb-4">
        <select className="form-control" style={{ maxWidth: 260 }} value={staffId} onChange={e => setStaffId(e.target.value)}>
          <option value="">Select a staff member</option>
          {staff.map(s => <option key={s.id} value={s.id}>{s.first_name} {s.last_name} ({s.staff_number})</option>)}
        </select>
      </div>

      {staffId && (
        <>
          <div className="card mb-4">
            <div className="card-header"><span className="card-title">Upload Document</span></div>
            <div className="card-body">
              <form onSubmit={handleUpload}>
                <div className="form-row">
                  <div className="form-group"><label className="form-label">Title</label><input className="form-control" placeholder="e.g. Employment Contract 2026" value={title} onChange={e => setTitle(e.target.value)} /></div>
                  <div className="form-group">
                    <label className="form-label">Type</label>
                    <select className="form-control" value={docType} onChange={e => setDocType(e.target.value)}>
                      <option value="contract">Contract</option><option value="certificate">Certificate</option><option value="id">ID Document</option><option value="other">Other</option>
                    </select>
                  </div>
                </div>
                <div className="form-group">
                  <label className="form-label">File (PDF, Word or image, max 4MB)</label>
                  <input className="form-control" type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" onChange={e => setFile(e.target.files[0])} />
                </div>
                <button type="submit" className="btn btn-primary" disabled={uploading}><Upload size={14} strokeWidth={2} /> {uploading ? 'Uploading...' : 'Upload document'}</button>
              </form>
            </div>
          </div>

          <div className="card">
            <div className="card-header"><span className="card-title">Documents</span></div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Title</th><th>Type</th><th>Uploaded</th><th></th></tr></thead>
                <tbody>
                  {documents.length === 0 ? (
                    <tr><td colSpan={4} style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>No documents uploaded yet</td></tr>
                  ) : documents.map(d => (
                    <tr key={d.id}>
                      <td style={{ fontWeight: 600, color: 'var(--ink)' }}>
                        <a href={d.file_url} target="_blank" rel="noreferrer" style={{ color: 'inherit', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <FileText size={14} strokeWidth={2} /> {d.title}
                        </a>
                      </td>
                      <td><span className={`badge ${docTypeBadge[d.doc_type]}`} style={{ textTransform: 'capitalize' }}>{d.doc_type}</span></td>
                      <td style={{ fontSize: 12 }}>{new Date(d.created_at).toLocaleDateString()}</td>
                      <td><button className="btn btn-ghost btn-sm" onClick={() => handleDelete(d.id)}><Trash2 size={13} strokeWidth={2} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
