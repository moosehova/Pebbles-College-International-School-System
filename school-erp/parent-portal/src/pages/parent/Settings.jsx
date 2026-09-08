import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { User, Lock, Bus, Bell, LogOut, ChevronRight, Check, CalendarDays, CreditCard } from 'lucide-react'

function Section({ title, children }) {
  return (
    <div style={{ marginBottom: 20 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 8, paddingLeft: 4 }}>
        {title}
      </div>
      <div className="card">{children}</div>
    </div>
  )
}

function Row({ icon: Icon, label, sublabel, onClick, danger, last }) {
  return (
    <div onClick={onClick} style={{
      display: 'flex', alignItems: 'center', gap: 12,
      padding: '13px 16px',
      borderBottom: last ? 'none' : '1px solid var(--border)',
      cursor: onClick ? 'pointer' : 'default',
      transition: 'background .1s',
    }}
      onMouseEnter={e => onClick && (e.currentTarget.style.background = 'var(--bg)')}
      onMouseLeave={e => (e.currentTarget.style.background = '')}
    >
      <div style={{ width: 34, height: 34, borderRadius: 9, background: danger ? '#FEF2F2' : 'var(--bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
        <Icon size={16} color={danger ? 'var(--red)' : 'var(--muted)'} strokeWidth={1.75} />
      </div>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 14, fontWeight: 500, color: danger ? 'var(--red)' : 'var(--ink)' }}>{label}</div>
        {sublabel && <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 1 }}>{sublabel}</div>}
      </div>
      {onClick && !danger && <ChevronRight size={15} color="var(--muted)" />}
    </div>
  )
}

export default function Settings() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [profile, setProfile] = useState(null)
  const [editMode, setEditMode] = useState(false)
  const [form, setForm] = useState({ first_name: '', last_name: '', phone: '' })
  const [saving, setSaving] = useState(false)

  const [pwForm, setPwForm] = useState({ current_password: '', new_password: '', confirm: '' })
  const [changingPw, setChangingPw] = useState(false)
  const [pwMode, setPwMode] = useState(false)

  useEffect(() => {
    api.get('/portal/profile').then(r => {
      setProfile(r.data)
      setForm({ first_name: r.data.first_name || '', last_name: r.data.last_name || '', phone: r.data.phone || '' })
    }).catch(() => {})
  }, [])

  const saveProfile = async () => {
    setSaving(true)
    try {
      await api.put('/portal/profile', form)
      setProfile(p => ({ ...p, ...form }))
      setEditMode(false)
      toast.success('Profile updated')
    } catch {
      toast.error('Failed to update profile')
    } finally {
      setSaving(false)
    }
  }

  const changePassword = async () => {
    if (pwForm.new_password !== pwForm.confirm) return toast.error('Passwords do not match')
    if (pwForm.new_password.length < 8) return toast.error('Password must be at least 8 characters')
    setChangingPw(true)
    try {
      await api.post('/auth/change-password', { current_password: pwForm.current_password, new_password: pwForm.new_password })
      toast.success('Password changed')
      setPwMode(false)
      setPwForm({ current_password: '', new_password: '', confirm: '' })
    } catch {
      toast.error('Current password incorrect')
    } finally {
      setChangingPw(false)
    }
  }

  const handleLogout = async () => {
    await logout()
    navigate('/login')
  }

  const initials = profile?.first_name
    ? (profile.first_name[0] + (profile.last_name?.[0] || '')).toUpperCase()
    : (user?.email?.slice(0, 2).toUpperCase() || 'U')

  return (
    <div className="fade-up">
      <div className="page-header">
        <h1 className="page-title">Settings</h1>
      </div>

      {/* Avatar + name */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: 24 }}>
        <div style={{ width: 72, height: 72, borderRadius: '50%', background: '#EEF2FF', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 26, fontWeight: 700, color: '#6366F1', marginBottom: 10 }}>
          {initials}
        </div>
        <div style={{ fontWeight: 700, fontSize: 17 }}>{profile?.first_name} {profile?.last_name}</div>
        <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>{profile?.email}</div>
      </div>

      {/* Profile */}
      <Section title="Profile">
        {editMode ? (
          <div style={{ padding: 16 }}>
            <div className="form-group">
              <label className="form-label">First Name</label>
              <input className="form-control" value={form.first_name} onChange={e => setForm(f => ({ ...f, first_name: e.target.value }))} />
            </div>
            <div className="form-group">
              <label className="form-label">Last Name</label>
              <input className="form-control" value={form.last_name} onChange={e => setForm(f => ({ ...f, last_name: e.target.value }))} />
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Phone Number</label>
              <input className="form-control" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} placeholder="+260 97 000 0000" />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <button className="btn btn-ghost btn-sm" onClick={() => setEditMode(false)} style={{ flex: 1 }}>Cancel</button>
              <button className="btn btn-primary btn-sm" onClick={saveProfile} disabled={saving} style={{ flex: 1 }}>
                <Check size={13} /> {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        ) : (
          <Row icon={User} label={`${profile?.first_name || ''} ${profile?.last_name || ''}`.trim() || 'Set your name'}
            sublabel={profile?.phone || 'Add phone number'} onClick={() => setEditMode(true)} last />
        )}
      </Section>

      {/* Password */}
      <Section title="Security">
        {pwMode ? (
          <div style={{ padding: 16 }}>
            <div className="form-group">
              <label className="form-label">Current Password</label>
              <input className="form-control" type="password" value={pwForm.current_password}
                onChange={e => setPwForm(f => ({ ...f, current_password: e.target.value }))} />
            </div>
            <div className="form-group">
              <label className="form-label">New Password</label>
              <input className="form-control" type="password" value={pwForm.new_password}
                onChange={e => setPwForm(f => ({ ...f, new_password: e.target.value }))} />
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Confirm New Password</label>
              <input className="form-control" type="password" value={pwForm.confirm}
                onChange={e => setPwForm(f => ({ ...f, confirm: e.target.value }))} />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <button className="btn btn-ghost btn-sm" onClick={() => setPwMode(false)} style={{ flex: 1 }}>Cancel</button>
              <button className="btn btn-primary btn-sm" onClick={changePassword} disabled={changingPw} style={{ flex: 1 }}>
                {changingPw ? 'Changing…' : 'Change Password'}
              </button>
            </div>
          </div>
        ) : (
          <Row icon={Lock} label="Change Password" sublabel="Update your login password" onClick={() => setPwMode(true)} last />
        )}
      </Section>

      {/* Quick links */}
      <Section title="More">
        <Row icon={CalendarDays} label="School Calendar" sublabel="Events, holidays and dates" onClick={() => navigate('/parent/calendar')} />
        <Row icon={CreditCard} label="Fees & Payments" sublabel="Invoices and payment history" onClick={() => navigate('/parent/fees')} />
        <Row icon={Bus} label="Transport" sublabel="Bus routes and live tracking" onClick={() => navigate('/parent/transport')} />
        <Row icon={Bell} label="Notices" sublabel="School announcements" onClick={() => navigate('/parent/notices')} last />
      </Section>

      {/* Sign out */}
      <Section title="Account">
        <Row icon={LogOut} label="Sign Out" danger onClick={handleLogout} last />
      </Section>

      <div style={{ textAlign: 'center', fontSize: 11, color: 'var(--muted)', marginTop: 8, paddingBottom: 8 }}>
        Pebbles College Parent Portal
      </div>
    </div>
  )
}
