import { useState, useEffect, useRef, useCallback } from 'react'
import api from '../../utils/api'
import { MessageSquare, Send, ChevronLeft, Plus, Users } from 'lucide-react'

function fmtTime(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  const now = new Date()
  const diffDays = Math.floor((now - d) / 86400000)
  if (diffDays === 0) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  if (diffDays === 1) return 'Yesterday'
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

// ── School Message (DM style) ─────────────────────────────────────────────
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
  const isMine = msg.to_user_id === null || msg.from_role !== 'admin'
  const fromLabel = isMine ? 'You' : `${msg.from_first || 'School'} ${msg.from_last || ''}`.trim()
  return (
    <div className="fade-up">
      <button onClick={onBack} style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)', fontSize: 13, marginBottom: 16, padding: 0 }}>
        <ChevronLeft size={16} /> Back
      </button>
      <div className="card">
        <div className="card-header" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
          <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink)' }}>{msg.subject}</div>
          <div style={{ fontSize: 11, color: 'var(--muted)' }}>{fromLabel} · {new Date(msg.created_at).toLocaleString()}</div>
        </div>
        <div className="card-body" style={{ whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.6 }}>{msg.body}</div>
        {!msg.is_read && msg.to_user_id && (
          <div style={{ padding: '8px 16px', background: 'var(--blue-l)', fontSize: 12, color: 'var(--blue)', borderTop: '1px solid var(--border)' }}>
            Unread reply from school
          </div>
        )}
      </div>
    </div>
  )
}

// ── Group Chat Panel ──────────────────────────────────────────────────────
function GroupChat({ group, onBack }) {
  const [messages, setMessages] = useState([])
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [myId, setMyId] = useState(null)
  const bottomRef = useRef(null)
  const inputRef = useRef(null)

  const load = useCallback(async () => {
    try {
      const r = await api.get(`/chat/groups/${group.id}/messages`)
      setMessages(r.data)
      await api.patch(`/chat/groups/${group.id}/read`)
    } catch {}
  }, [group.id])

  useEffect(() => {
    api.get('/portal/profile').then(r => setMyId(r.data.id)).catch(() => {})
    load()
    const poll = setInterval(load, 4000)
    return () => clearInterval(poll)
  }, [load])

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages])
  useEffect(() => { inputRef.current?.focus() }, [])

  const send = async () => {
    if (!draft.trim() || sending) return
    setSending(true)
    const body = draft.trim(); setDraft('')
    const temp = { id: `tmp-${Date.now()}`, from_user_id: myId, body, created_at: new Date().toISOString(), first_name: 'You', last_name: '', role: 'parent' }
    setMessages(m => [...m, temp])
    try {
      await api.post(`/chat/groups/${group.id}/messages`, { body })
      await load()
    } catch { setMessages(m => m.filter(x => x.id !== temp.id)); setDraft(body) }
    finally { setSending(false) }
  }

  return (
    <div className="fade-up" style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 120px)' }}>
      <button onClick={onBack} style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)', fontSize: 13, marginBottom: 12, padding: 0 }}>
        <ChevronLeft size={16} /> Back
      </button>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
        <div style={{ width: 40, height: 40, borderRadius: 10, background: '#0D9488', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Users size={20} color="#fff" strokeWidth={2} />
        </div>
        <div>
          <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink)' }}>{group.name}</div>
          <div style={{ fontSize: 11, color: 'var(--muted)' }}>{group.description}</div>
        </div>
      </div>

      <div className="card" style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        <div style={{ flex: 1, overflowY: 'auto', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {messages.length === 0 && (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)', fontSize: 13 }}>
              Be the first to say something 👋
            </div>
          )}
          {messages.map((m, i) => {
            const isMe = m.from_user_id === myId
            const prev = messages[i - 1]
            const showTime = !prev || (new Date(m.created_at) - new Date(prev.created_at)) > 300000
            const showSender = !isMe && (!prev || prev.from_user_id !== m.from_user_id || showTime)
            const senderName = m.first_name ? `${m.first_name} ${m.last_name || ''}`.trim() : 'Staff'
            return (
              <div key={m.id}>
                {showTime && (
                  <div style={{ textAlign: 'center', fontSize: 10, color: 'var(--muted)', margin: '6px 0' }}>{fmtTime(m.created_at)}</div>
                )}
                {showSender && (
                  <div style={{ fontSize: 10, color: '#0D9488', fontWeight: 700, marginBottom: 2, marginLeft: 2 }}>{senderName}</div>
                )}
                <div style={{ display: 'flex', justifyContent: isMe ? 'flex-end' : 'flex-start' }}>
                  <div style={{
                    maxWidth: '78%', padding: '8px 12px',
                    borderRadius: isMe ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
                    background: isMe ? 'linear-gradient(135deg,#0D9488,#0891B2)' : 'var(--bg)',
                    color: isMe ? '#fff' : 'var(--ink)',
                    border: isMe ? 'none' : '1px solid var(--border)',
                    fontSize: 13, lineHeight: 1.45, wordBreak: 'break-word',
                  }}>{m.body}</div>
                </div>
              </div>
            )
          })}
          <div ref={bottomRef} />
        </div>

        <div style={{ padding: '10px 12px', borderTop: '1px solid var(--border)', display: 'flex', gap: 8 }}>
          <input
            ref={inputRef}
            value={draft}
            onChange={e => setDraft(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
            placeholder="Type a message..."
            style={{
              flex: 1, border: '1px solid var(--border)', borderRadius: 10,
              padding: '9px 13px', fontSize: 13, outline: 'none',
              background: 'var(--bg)', color: 'var(--ink)',
            }}
          />
          <button onClick={send} disabled={!draft.trim() || sending}
            style={{
              background: draft.trim() ? '#0D9488' : 'var(--border)',
              border: 'none', borderRadius: 10, padding: '0 14px',
              color: '#fff', cursor: draft.trim() ? 'pointer' : 'default',
              display: 'flex', alignItems: 'center',
            }}>
            <Send size={16} strokeWidth={2} />
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Main Messages Page ────────────────────────────────────────────────────
export default function ParentMessages() {
  const [tab, setTab] = useState('group') // 'group' | 'school'
  const [messages, setMessages] = useState([])
  const [groups, setGroups] = useState([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)
  const [activeGroup, setActiveGroup] = useState(null)
  const [composing, setComposing] = useState(false)

  const loadMessages = () => {
    setLoading(true)
    api.get('/portal/messages')
      .then(r => setMessages(r.data))
      .catch(() => setMessages([]))
      .finally(() => setLoading(false))
  }

  const loadGroups = () => {
    api.get('/chat/groups').then(r => setGroups(r.data)).catch(() => setGroups([]))
  }

  useEffect(() => { loadMessages(); loadGroups() }, [])

  const handleOpen = (msg) => {
    setSelected(msg)
    if (!msg.is_read && msg.to_user_id) {
      api.patch(`/portal/messages/${msg.id}/read`).catch(() => {})
      setMessages(prev => prev.map(m => m.id === msg.id ? { ...m, is_read: true } : m))
    }
  }

  if (activeGroup) return <GroupChat group={activeGroup} onBack={() => { setActiveGroup(null); loadGroups() }} />
  if (selected) return <MessageDetail msg={selected} onBack={() => setSelected(null)} />

  const schoolUnread = messages.filter(m => !m.is_read && m.to_user_id).length
  const groupUnread = groups.reduce((n, g) => n + (g.unread || 0), 0)

  return (
    <div className="fade-up">
      <div className="page-header" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <div>
          <h1 className="page-title">Messages</h1>
          <p className="page-subtitle">Chat with school staff and groups</p>
        </div>
        {tab === 'school' && (
          <button className="btn btn-primary btn-sm" onClick={() => setComposing(true)} style={{ marginTop: 2 }}>
            <Plus size={14} /> New
          </button>
        )}
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', borderBottom: '2px solid var(--border)', marginBottom: 16 }}>
        {[
          { key: 'group', label: 'Groups', badge: groupUnread },
          { key: 'school', label: 'School Messages', badge: schoolUnread },
        ].map(t => (
          <button key={t.key} onClick={() => setTab(t.key)}
            style={{
              padding: '10px 16px', border: 'none', background: 'none', cursor: 'pointer',
              fontSize: 13, fontWeight: 700,
              color: tab === t.key ? '#0D9488' : 'var(--muted)',
              borderBottom: tab === t.key ? '2px solid #0D9488' : '2px solid transparent',
              marginBottom: -2, display: 'flex', alignItems: 'center', gap: 6,
            }}>
            {t.label}
            {t.badge > 0 && (
              <span style={{
                background: '#EF4444', color: '#fff', borderRadius: 10,
                fontSize: 9, fontWeight: 800, minWidth: 16, height: 16,
                display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px',
              }}>{t.badge}</span>
            )}
          </button>
        ))}
      </div>

      {/* Groups tab */}
      {tab === 'group' && (
        <div>
          {groups.length === 0 ? (
            <div className="empty" style={{ marginTop: 32 }}>
              <Users size={40} strokeWidth={1.2} style={{ marginBottom: 12, opacity: .3 }} />
              <div className="empty-title">No group chats yet</div>
            </div>
          ) : groups.map(g => (
            <div key={g.id} className="card" style={{ marginBottom: 12, cursor: 'pointer' }}
              onClick={() => setActiveGroup(g)}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '14px 16px' }}>
                <div style={{ width: 44, height: 44, borderRadius: 12, background: '#0D9488', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Users size={20} color="#fff" strokeWidth={2} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--ink)' }}>{g.name}</span>
                    {g.last_at && <span style={{ fontSize: 11, color: 'var(--muted)' }}>{fmtTime(g.last_at)}</span>}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 }}>
                    <span style={{ fontSize: 12, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                      {g.last_body || g.description}
                    </span>
                    {g.unread > 0 && (
                      <span style={{
                        background: '#0D9488', color: '#fff', borderRadius: 10,
                        fontSize: 10, fontWeight: 800, minWidth: 18, height: 18,
                        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 5px', marginLeft: 6,
                      }}>{g.unread}</span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* School messages tab */}
      {tab === 'school' && (
        <div>
          {loading ? (
            <div className="loading">Loading…</div>
          ) : messages.length === 0 ? (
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
                  <div key={m.id} onClick={() => handleOpen(m)}
                    style={{
                      padding: '14px 16px',
                      borderBottom: i < messages.length - 1 ? '1px solid var(--border)' : 'none',
                      cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 12,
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
                        {isMine ? 'You → School' : 'School replied'}
                        {isUnread && <span style={{ marginLeft: 6, background: '#6366F1', color: '#fff', borderRadius: 8, padding: '1px 6px', fontSize: 10, fontWeight: 700 }}>New</span>}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {composing && <ComposeModal onSend={() => { setComposing(false); loadMessages() }} onClose={() => setComposing(false)} />}
    </div>
  )
}
