import { useState, useEffect, useRef, useCallback } from 'react'
import api from '../../utils/api'
import { MessageSquare, Send, ChevronLeft, Plus, Users, Paperclip, SmilePlus, CornerUpLeft, X } from 'lucide-react'

const QUICK_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏']
function isImageUrl(url, name) {
  return /\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(url || '') || /\.(jpg|jpeg|png|webp|gif)$/i.test(name || '')
}
function groupReactions(raw, myId) {
  const map = {}
  for (const r of (raw || [])) {
    if (!map[r.emoji]) map[r.emoji] = []
    map[r.emoji].push(r.user_id)
  }
  return Object.entries(map).map(([emoji, users]) => ({ emoji, count: users.length, hasMe: users.includes(myId) }))
}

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
  const [uploading, setUploading] = useState(false)
  const [myId, setMyId] = useState(null)
  const [replyTo, setReplyTo] = useState(null)
  const [attachFile, setAttachFile] = useState(null)
  const [hoverId, setHoverId] = useState(null)
  const [emojiTargetId, setEmojiTargetId] = useState(null)
  const bottomRef = useRef(null)
  const inputRef = useRef(null)
  const fileRef = useRef(null)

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

  const handleFile = (e) => {
    const file = e.target.files[0]
    if (!file) return
    const preview = file.type.startsWith('image/') ? URL.createObjectURL(file) : null
    setAttachFile({ file, preview, name: file.name })
    e.target.value = ''
  }

  const uploadPending = async () => {
    if (!attachFile) return { url: null, name: null }
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', attachFile.file)
      const r = await api.post('/chat/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
      return { url: r.data.url, name: r.data.name }
    } catch { return null } finally { setUploading(false) }
  }

  const toggleReaction = async (messageId, emoji) => {
    try {
      await api.post('/chat/reactions', { message_id: messageId, message_type: 'group', emoji })
      await load()
    } catch {}
  }

  const send = async () => {
    if ((!draft.trim() && !attachFile) || sending || uploading) return
    setSending(true)
    const body = draft.trim(); setDraft('')
    const file = attachFile; setAttachFile(null)
    const reply = replyTo; setReplyTo(null)
    let att = { url: null, name: null }
    if (file) { att = await uploadPending(); if (!att) { setDraft(body); setAttachFile(file); setReplyTo(reply); setSending(false); return } }
    const temp = { id: `tmp-${Date.now()}`, from_user_id: myId, body, attachment_url: att.url, attachment_name: att.name, created_at: new Date().toISOString(), first_name: 'You', last_name: '', role: 'parent', reactions: [] }
    setMessages(m => [...m, temp])
    try {
      await api.post(`/chat/groups/${group.id}/messages`, { body: body || undefined, reply_to_id: reply?.id, attachment_url: att.url, attachment_name: att.name })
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
        <div style={{ flex: 1, overflowY: 'auto', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 2 }}>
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
            const rxns = groupReactions(m.reactions, myId)
            const isHovered = hoverId === m.id
            const showEmojiPicker = emojiTargetId === m.id
            return (
              <div key={m.id} onMouseEnter={() => setHoverId(m.id)} onMouseLeave={() => { setHoverId(null); setEmojiTargetId(null) }}>
                {showTime && (
                  <div style={{ textAlign: 'center', fontSize: 10, color: 'var(--muted)', margin: '8px 0 4px' }}>{fmtTime(m.created_at)}</div>
                )}
                {showSender && (
                  <div style={{ fontSize: 10, color: '#0D9488', fontWeight: 700, marginBottom: 2, marginLeft: 2 }}>{senderName}</div>
                )}
                <div style={{ display: 'flex', justifyContent: isMe ? 'flex-end' : 'flex-start', alignItems: 'flex-end', gap: 4, position: 'relative' }}>
                  {isHovered && !m.id.toString().startsWith('tmp') && (
                    <div style={{ order: isMe ? 0 : 2, display: 'flex', gap: 2, marginBottom: 4 }}>
                      {showEmojiPicker && (
                        <div style={{ position: 'absolute', [isMe ? 'right' : 'left']: 0, bottom: '100%', background: '#fff', border: '1px solid var(--border)', borderRadius: 20, padding: '5px 8px', display: 'flex', gap: 2, boxShadow: '0 4px 16px rgba(0,0,0,.12)', zIndex: 10 }}>
                          {QUICK_EMOJIS.map(e => (
                            <button key={e} onClick={() => { toggleReaction(m.id, e); setEmojiTargetId(null) }}
                              style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 17, padding: '2px 3px', borderRadius: 6, lineHeight: 1 }}>
                              {e}
                            </button>
                          ))}
                        </div>
                      )}
                      <button onClick={() => setEmojiTargetId(showEmojiPicker ? null : m.id)}
                        style={{ background: '#fff', border: '1px solid var(--border)', borderRadius: 8, padding: '3px 6px', cursor: 'pointer', display: 'flex', alignItems: 'center', color: 'var(--muted)' }}>
                        <SmilePlus size={13} strokeWidth={2} />
                      </button>
                      <button onClick={() => { setReplyTo({ id: m.id, body: m.body || (m.attachment_name ? `📎 ${m.attachment_name}` : ''), senderName: isMe ? 'You' : senderName }); inputRef.current?.focus() }}
                        style={{ background: '#fff', border: '1px solid var(--border)', borderRadius: 8, padding: '3px 6px', cursor: 'pointer', display: 'flex', alignItems: 'center', color: 'var(--muted)' }}>
                        <CornerUpLeft size={13} strokeWidth={2} />
                      </button>
                    </div>
                  )}
                  <div style={{ order: 1, maxWidth: '78%' }}>
                    <div style={{
                      padding: '8px 12px',
                      borderRadius: isMe ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
                      background: isMe ? 'linear-gradient(135deg,#0D9488,#0891B2)' : 'var(--bg)',
                      color: isMe ? '#fff' : 'var(--ink)',
                      border: isMe ? 'none' : '1px solid var(--border)',
                      fontSize: 13, lineHeight: 1.45, wordBreak: 'break-word',
                    }}>
                      {m.reply_to_id && m.reply_body && (
                        <div style={{ borderLeft: `3px solid ${isMe ? 'rgba(255,255,255,.45)' : '#0D9488'}`, paddingLeft: 8, marginBottom: 6, fontSize: 11, opacity: .8, lineHeight: 1.3 }}>
                          <div style={{ fontWeight: 700, marginBottom: 1 }}>{m.reply_first_name} {m.reply_last_name}</div>
                          <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 200 }}>{m.reply_body}</div>
                        </div>
                      )}
                      {m.attachment_url && (
                        isImageUrl(m.attachment_url, m.attachment_name)
                          ? <img src={m.attachment_url} alt={m.attachment_name || 'image'} style={{ maxWidth: '100%', borderRadius: 8, display: 'block', marginBottom: m.body ? 6 : 0, cursor: 'pointer' }} onClick={() => window.open(m.attachment_url, '_blank')} />
                          : <a href={m.attachment_url} target="_blank" rel="noopener noreferrer" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 10px', borderRadius: 8, background: isMe ? 'rgba(255,255,255,.15)' : 'var(--bg)', textDecoration: 'none', color: isMe ? '#fff' : 'var(--ink)', fontSize: 12, marginBottom: m.body ? 6 : 0 }}>
                              <span>📎</span><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 160 }}>{m.attachment_name || 'File'}</span>
                            </a>
                      )}
                      {m.body && <span>{m.body}</span>}
                    </div>
                    {rxns.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3, marginTop: 3, justifyContent: isMe ? 'flex-end' : 'flex-start' }}>
                        {rxns.map(r => (
                          <button key={r.emoji} onClick={() => toggleReaction(m.id, r.emoji)}
                            style={{ background: r.hasMe ? '#F0FDFA' : '#fff', border: `1px solid ${r.hasMe ? '#5EEAD4' : 'var(--border)'}`, borderRadius: 10, padding: '2px 7px', cursor: 'pointer', fontSize: 11, display: 'flex', alignItems: 'center', gap: 3, color: r.hasMe ? '#0D9488' : 'var(--muted)' }}>
                            {r.emoji} <span style={{ fontWeight: 700 }}>{r.count}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
          <div ref={bottomRef} />
        </div>

        {replyTo && (
          <div style={{ borderTop: '1px solid var(--border)', padding: '7px 12px', display: 'flex', alignItems: 'center', gap: 8, background: '#F0FDFA' }}>
            <CornerUpLeft size={13} style={{ color: '#0D9488', flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#0D9488' }}>{replyTo.senderName}</div>
              <div style={{ fontSize: 11, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{replyTo.body}</div>
            </div>
            <button onClick={() => setReplyTo(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)', padding: 2, display: 'flex' }}><X size={14} /></button>
          </div>
        )}

        {attachFile && (
          <div style={{ borderTop: '1px solid var(--border)', padding: '7px 12px', display: 'flex', alignItems: 'center', gap: 8, background: '#fff' }}>
            {attachFile.preview
              ? <img src={attachFile.preview} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 6, flexShrink: 0 }} />
              : <div style={{ width: 44, height: 44, borderRadius: 6, background: '#F0FDFA', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, flexShrink: 0 }}>📎</div>
            }
            <div style={{ flex: 1, minWidth: 0, fontSize: 12, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{attachFile.name}</div>
            <button onClick={() => setAttachFile(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)', padding: 2, display: 'flex' }}><X size={14} /></button>
          </div>
        )}

        <div style={{ padding: '10px 12px', borderTop: '1px solid var(--border)', display: 'flex', gap: 6, alignItems: 'flex-end' }}>
          <input type="file" ref={fileRef} accept="image/*,.pdf" style={{ display: 'none' }} onChange={handleFile} />
          <button onClick={() => fileRef.current?.click()}
            style={{ background: 'none', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 9px', cursor: 'pointer', color: 'var(--muted)', flexShrink: 0, display: 'flex', alignItems: 'center' }}>
            <Paperclip size={15} strokeWidth={2} />
          </button>
          <input
            ref={inputRef}
            value={draft}
            onChange={e => setDraft(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
            placeholder="Type a message..."
            style={{ flex: 1, border: '1px solid var(--border)', borderRadius: 10, padding: '9px 13px', fontSize: 13, outline: 'none', background: 'var(--bg)', color: 'var(--ink)' }}
          />
          <button onClick={send} disabled={(!draft.trim() && !attachFile) || sending || uploading}
            style={{ background: (draft.trim() || attachFile) && !sending && !uploading ? '#0D9488' : 'var(--border)', border: 'none', borderRadius: 10, padding: '0 13px', height: 38, color: '#fff', cursor: (draft.trim() || attachFile) && !sending && !uploading ? 'pointer' : 'default', display: 'flex', alignItems: 'center', flexShrink: 0 }}>
            {uploading ? <span style={{ fontSize: 10 }}>⏳</span> : <Send size={16} strokeWidth={2} />}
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
