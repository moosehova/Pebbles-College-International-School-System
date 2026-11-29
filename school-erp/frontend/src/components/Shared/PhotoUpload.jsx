import { useState } from 'react'
import { User } from 'lucide-react'
import api, { resolveMediaUrl } from '../../utils/api'
import toast from 'react-hot-toast'

export default function PhotoUpload({ value, onChange }) {
  const [uploading, setUploading] = useState(false)

  const handleFile = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    const formData = new FormData()
    formData.append('photo', file)
    setUploading(true)
    try {
      const res = await api.post('/uploads/photo', formData, { headers: { 'Content-Type': 'multipart/form-data' } })
      onChange(res.data.url)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Upload failed')
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  return (
    <div className="form-group">
      <label className="form-label">Photo</label>
      <div className="flex items-center gap-3 photo-upload-row">
        <div style={{ width: 48, height: 48, borderRadius: '50%', overflow: 'hidden', background: '#F1F5F9', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)' }}>
          {value ? <img src={resolveMediaUrl(value)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <User size={20} strokeWidth={1.75} />}
        </div>
        <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
          {uploading ? 'Uploading...' : value ? 'Change photo' : 'Upload photo'}
          <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleFile} disabled={uploading} style={{ display: 'none' }} />
        </label>
      </div>
    </div>
  )
}
