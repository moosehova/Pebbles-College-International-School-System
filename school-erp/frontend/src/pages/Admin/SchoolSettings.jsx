import { useState, useEffect } from 'react'
import { Building2, CreditCard, Save } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const SECTION = { borderBottom: '1px solid var(--border)', paddingBottom: 24, marginBottom: 24 }
const HEADING = { fontSize: 14, fontWeight: 700, color: 'var(--ink)', marginBottom: 4 }
const SUB = { fontSize: 12, color: 'var(--muted)', marginBottom: 16 }

export default function SchoolSettings() {
  const [form, setForm] = useState({
    name: '', address: '', phone: '', email: '',
    bank_name: '', bank_account: '', bank_branch: '', swift_code: '',
    mobile_money: '', payment_instructions: '',
  })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    api.get('/settings').then(r => {
      if (r.data) setForm(f => ({ ...f, ...r.data }))
    }).catch(() => {}).finally(() => setLoading(false))
  }, [])

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const handleSave = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.put('/settings', form)
      toast.success('Settings saved')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to save settings')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <div style={{ padding: 40, textAlign: 'center', color: 'var(--muted)' }}>Loading…</div>

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">School Settings</h1>
        <p className="page-subtitle">School profile, bank details and invoice payment instructions</p>
      </div>

      <form onSubmit={handleSave}>
        {/* ── School profile ── */}
        <div className="card mb-4">
          <div className="card-header">
            <Building2 size={16} strokeWidth={2} style={{ color: 'var(--muted)' }} />
            <span className="card-title">School Profile</span>
          </div>
          <div className="card-body">
            <div style={SECTION}>
              <div style={HEADING}>Basic information</div>
              <div style={SUB}>This appears on invoices, receipts and PDF documents.</div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">School Name *</label>
                  <input className="form-control" required value={form.name || ''} onChange={e => set('name', e.target.value)} placeholder="e.g. Pebbles College International School" />
                </div>
                <div className="form-group">
                  <label className="form-label">Email</label>
                  <input className="form-control" type="email" value={form.email || ''} onChange={e => set('email', e.target.value)} placeholder="admin@school.edu.zm" />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Phone</label>
                  <input className="form-control" value={form.phone || ''} onChange={e => set('phone', e.target.value)} placeholder="+260 977 000 000" />
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">Address</label>
                <textarea className="form-control" rows={2} value={form.address || ''} onChange={e => set('address', e.target.value)} placeholder="e.g. Plot 1234, Cairo Road, Lusaka, Zambia" style={{ resize: 'vertical' }} />
              </div>
            </div>
          </div>
        </div>

        {/* ── Payment & bank details ── */}
        <div className="card mb-4">
          <div className="card-header">
            <CreditCard size={16} strokeWidth={2} style={{ color: 'var(--muted)' }} />
            <span className="card-title">Payment & Bank Details</span>
          </div>
          <div className="card-body">
            <div style={SECTION}>
              <div style={HEADING}>Bank transfer</div>
              <div style={SUB}>These appear in the Payment Details section of every invoice PDF.</div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Bank Name</label>
                  <input className="form-control" value={form.bank_name || ''} onChange={e => set('bank_name', e.target.value)} placeholder="e.g. Zanaco, Stanbic, FNB Zambia" />
                </div>
                <div className="form-group">
                  <label className="form-label">Account Number</label>
                  <input className="form-control" value={form.bank_account || ''} onChange={e => set('bank_account', e.target.value)} placeholder="e.g. 1234567890" />
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Branch</label>
                  <input className="form-control" value={form.bank_branch || ''} onChange={e => set('bank_branch', e.target.value)} placeholder="e.g. Cairo Road" />
                </div>
                <div className="form-group">
                  <label className="form-label">SWIFT / Sort Code <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(optional)</span></label>
                  <input className="form-control" value={form.swift_code || ''} onChange={e => set('swift_code', e.target.value)} placeholder="e.g. ZNCOZMLX" />
                </div>
              </div>
            </div>

            <div style={SECTION}>
              <div style={HEADING}>Mobile money</div>
              <div style={SUB}>Airtel Money, MTN, or any other mobile payment number you accept.</div>
              <div className="form-group" style={{ maxWidth: 380 }}>
                <label className="form-label">Mobile Money Number / Name</label>
                <input className="form-control" value={form.mobile_money || ''} onChange={e => set('mobile_money', e.target.value)} placeholder="e.g. Airtel Money: 0977 000 000" />
              </div>
            </div>

            <div>
              <div style={HEADING}>Payment reference instruction</div>
              <div style={SUB}>Printed at the bottom of the Payment Details section. Tell parents what to put in the reference field so you can match payments easily.</div>
              <div className="form-group">
                <label className="form-label">Instructions</label>
                <textarea
                  className="form-control"
                  rows={3}
                  value={form.payment_instructions || ''}
                  onChange={e => set('payment_instructions', e.target.value)}
                  placeholder={`e.g. Please use your child's full name and student ID as the payment reference.\nExample reference: "Mwape Banda – STU-2026-0001"`}
                  style={{ resize: 'vertical' }}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary" disabled={saving}>
            <Save size={14} strokeWidth={2} />
            {saving ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </form>
    </div>
  )
}
