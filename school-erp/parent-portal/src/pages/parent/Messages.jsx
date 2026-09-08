import { useState, useEffect } from 'react'
import api from '../../utils/api'
import { MessageSquare, Send, ChevronLeft, Plus } from 'lucide-react'

function ComposeModal({ onSend, onClose }) {
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [sending, setSending] = useState(false)

  const handleSend = async () => {
    if (!subject.trim() || !body.trim()) return
    setSending(true)
    try {
      await api.post('/portal/messages', { subject, body })
      onSend()
    } catch {
      alert('Failed to send. Please try again.')
    } finally {
      setSending(false)
    }
  }

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 100,
      background: 'rgba(0,0,0,.5)', display: 'flex', alignItems: 'flex-end',
    }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{
        width: '100%', background: '#fff', borderRadius: '20px 20px 0 0',
        padding: '20px 16px 32px', maxHeight: '90vh', overflowY: 'auto',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700 }}>New Message to School</h2>
          <button onClick={onClose} style={{ background: 'none', border: 'none', fontSize: 22, cursor: 'pointer', color: 'var(--muted)', lineHeight: 1 }}>×</button>
        </div>

        <div className="form-group">
          <label className="form-label">Subject</label>
          <input className="form-control" value={subject} onChange={e => setSubject(e.target.value)}
            placeholder="e.g. Question about school fees" />
        </div>
        <div className="form-group">
          <label className="form-label">Message</label>
          <textarea className="form-control" value={body} onChange={e => setBody(e.target.value)}
            placeholder="Write your message here…" rows={5}
            style={{ resize: 'vertical', fontFamily: 'inherit' }} />
        </div>
        <button className="btn btn-primary btn-block" onClick={handleSend} disabled={sending || !subject.trim() || !body.trim()}>
          <Send size={14} /> {sending ? 'Sending…' : 'Send Message'}
        </button>
      </div>
    </div>
  )
}

function MessageDetail({ msg, onBack }) {
  const isFromMe = msg.to_user_id === null || msg.from_role !== 'admin'
  const fromLabel = isFromMe ? 'You' : `${msg.from_first || 'School'} ${msg.from_last || ''}`.trim()

  return (
    <div className="fade-up">
      <button onClick={onBack} style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)', fontSize: 13, marginBottom: 16, padding: 0 }}>
        <ChevronLeft size={16} /> Back
      </button>
      <div className="card">
        <div className="card-header" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
          <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink)' }}>{msg.subject}</div>
          <div style={{ fontSize: 11, color: 'var(--muted)' }}>
            {fromLabel} · {new Date(msg.created_at).toLocaleString()}
          </div>
        </div>
        <div className="card-body" style={{ whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.6 }}>
          {msg.body}
        </div>
        {!msg.is_read && msg.to_user_id && (
          <div style={{ padding: '8px 16px', background: 'var(--blue-l)', fontSize: 12, color: 'var(--blue)', borderTop: '1px solid var(--border)' }}>
            Unread reply from school
          </div>
        )}
      </div>
    </div>
  )
}

export default function ParentMessages() {
  const [messages, setMessages] = useState([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)
  const [composing, setComposing] = useState(false)

  const load = () => {
    setLoading(true)
    api.get('/portal/messages')
      .then(r => setMessages(r.data))
      .catch(() => setMessages([]))
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [])

  const handleOpen = (msg) => {
    setSelected(msg)
    if (!msg.is_read && msg.to_user_id) {
      api.patch(`/portal/messages/${msg.id}/read`).catch(() => {})
      setMessages(prev => prev.map(m => m.id === msg.id ? { ...m, is_read: true } : m))
    }
  }

  const handleSent = () => {
    setComposing(false)
    load()
  }

  if (loading) return <div className="loading">Loading…</div>

  if (selected) return <MessageDetail msg={selected} onBack={() => setSelected(null)} />

  const unread = messages.filter(m => !m.is_read && m.to_user_id).length

  return (
    <div className="fade-up">
      <div className="page-header" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <div>
          <h1 className="page-title">Messages</h1>
          <p className="page-subtitle">
            {unread > 0 ? `${unread} unread reply` : 'Your conversations with the school'}
          </p>
        </div>
        <button className="btn btn-primary btn-sm" onClick={() => setComposing(true)} style={{ marginTop: 2 }}>
          <Plus size={14} /> New
        </button>
      </div>

      {messages.length === 0 ? (
        <div className="empty" style={{ marginTop: 32 }}>
          <MessageSquare size={40} strokeWidth={1.2} style={{ marginBottom: 12, opacity: .3 }} />
          <div className="empty-title">No messages yet</div>
          <p style={{ marginBottom: 16 }}>Send the school a message and they'll reply here.</p>
          <button className="btn btn-primary" onClick={() => setComposing(true)}>
            <Plus size={14} /> Send first message
          </button>
        </div>
      ) : (
        <div className="card">
          {messages.map((m, i) => {
            const isMine = !m.to_user_id
            const isUnread = !m.is_read && m.to_user_id
            return (
              <div key={m.id}
                onClick={() => handleOpen(m)}
                style={{
                  padding: '14px 16px',
                  borderBottom: i < messages.length - 1 ? '1px solid var(--border)' : 'none',
                  cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 12,
                  transition: 'background .1s',
                }}
                onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
                onMouseLeave={e => e.currentTarget.style.background = ''}
              >
                <div style={{
                  width: 40, height: 40, borderRadius: '50%', flexShrink: 0,
                  background: isMine ? '#EEF2FF' : '#F0FDF4',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  <MessageSquare size={17} color={isMine ? '#6366F1' : '#059669'} strokeWidth={1.75} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ fontWeight: isUnread ? 700 : 600, fontSize: 13, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '65%' }}>
                      {m.subject}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--muted)', flexShrink: 0 }}>
                      {new Date(m.created_at).toLocaleDateString()}
                    </div>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {isMine ? 'You → School' : `School replied`}{isUnread && <span style={{ marginLeft: 6, background: '#6366F1', color: '#fff', borderRadius: 8, padding: '1px 6px', fontSize: 10, fontWeight: 700 }}>New</span>}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {composing && <ComposeModal onSend={handleSent} onClose={() => setComposing(false)} />}
    </div>
  )
}
