import { useState, useEffect } from 'react'
import { CheckCircle2, XCircle, Loader2 } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

export default function ZraSmartInvoice() {
  const [status, setStatus] = useState(null)
  const [form, setForm] = useState({ vsdcBaseUrl: '', tpin: '', bhfId: '000', dvcSrlNo: '' })
  const [saving, setSaving] = useState(false)
  const [initializing, setInitializing] = useState(false)

  const load = () => {
    api.get('/zra/status').then(r => {
      setStatus(r.data)
      setForm({
        vsdcBaseUrl: r.data.vsdcBaseUrl || '',
        tpin: r.data.tpin || '',
        bhfId: r.data.bhfId || '000',
        dvcSrlNo: r.data.dvcSrlNo || '',
      })
    }).catch(() => {})
  }

  useEffect(() => { load() }, [])

  const handleSave = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.put('/zra/settings', form)
      toast.success('ZRA connection settings saved')
      load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to save settings')
    } finally {
      setSaving(false)
    }
  }

  const handleInitialize = async () => {
    setInitializing(true)
    try {
      await api.post('/zra/initialize')
      toast.success('Device initialized with VSDC')
      load()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Initialization failed')
    } finally {
      setInitializing(false)
    }
  }

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Smart Invoice (ZRA)</h1>
        <p className="page-subtitle">Connect fee receipts to Zambia Revenue Authority's e-invoicing system</p>
      </div>

      <div className="card mb-4">
        <div className="card-header"><span className="card-title">Before you start</span></div>
        <div className="card-body" style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.7 }}>
          <p style={{ marginBottom: 8 }}>
            ZRA Smart Invoice does not work like a normal cloud API. You must first register the school on the{' '}
            <strong>ZRA Smart Invoice Taxpayer Portal</strong> using the school's TPIN. Once approved, ZRA issues a
            <strong> VSDC</strong> (Virtual Sales Data Controller) — a Java program you deploy on a server you control
            (e.g. a small always-on VPS). This backend then talks to <em>that</em> server, not to ZRA directly.
          </p>
          <p>
            Fill in the details below once the VSDC is deployed and reachable at a URL, then click Initialize.
            Until then, fee receipts print normally — they simply won't carry a ZRA signature/QR code yet.
          </p>
        </div>
      </div>

      <div className="grid-2">
        <div className="card mb-4">
          <div className="card-header"><span className="card-title">VSDC Connection</span></div>
          <div className="card-body">
            <form onSubmit={handleSave}>
              <div className="form-group">
                <label className="form-label">VSDC Base URL</label>
                <input className="form-control" placeholder="https://your-vsdc-server:8443" value={form.vsdcBaseUrl} onChange={e => setForm({ ...form, vsdcBaseUrl: e.target.value })} />
              </div>
              <div className="form-row">
                <div className="form-group"><label className="form-label">TPIN</label><input className="form-control" value={form.tpin} onChange={e => setForm({ ...form, tpin: e.target.value })} /></div>
                <div className="form-group"><label className="form-label">Branch ID</label><input className="form-control" value={form.bhfId} onChange={e => setForm({ ...form, bhfId: e.target.value })} /></div>
              </div>
              <div className="form-group">
                <label className="form-label">Device Serial Number</label>
                <input className="form-control" value={form.dvcSrlNo} onChange={e => setForm({ ...form, dvcSrlNo: e.target.value })} />
              </div>
              <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving...' : 'Save settings'}</button>
            </form>
          </div>
        </div>

        <div className="card mb-4">
          <div className="card-header"><span className="card-title">Status</span></div>
          <div className="card-body">
            {!status ? <Loader2 className="spin" size={18} /> : (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                  {status.configured ? <CheckCircle2 size={16} color="var(--green)" /> : <XCircle size={16} color="var(--red)" />}
                  <span>Connection details {status.configured ? 'saved' : 'not saved'}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                  {status.initialized ? <CheckCircle2 size={16} color="var(--green)" /> : <XCircle size={16} color="var(--red)" />}
                  <span>Device {status.initialized ? `initialized (${new Date(status.initializedAt).toLocaleDateString()})` : 'not initialized'}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
                  {status.itemRegistered ? <CheckCircle2 size={16} color="var(--green)" /> : <XCircle size={16} color="var(--red)" />}
                  <span>Fee item registered with ZRA</span>
                </div>
                <button className="btn btn-primary" onClick={handleInitialize} disabled={!status.configured || initializing}>
                  {initializing ? 'Contacting VSDC...' : status.initialized ? 'Re-initialize device' : 'Initialize device'}
                </button>
                <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 10 }}>
                  Once initialized, every fee payment recorded on the Fee Management page is automatically reported to
                  ZRA in the background. If the VSDC is unreachable, the payment still saves — check the Fee
                  Management table for a "ZRA pending" badge and use resync there.
                </p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
