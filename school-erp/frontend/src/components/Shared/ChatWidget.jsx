import { useState, useEffect, useRef, useCallback } from 'react'
import { MessageSquare, X, Send, ChevronLeft, Search } from 'lucide-react'
import api from '../../utils/api'
import { useAuth } from '../../context/AuthContext'

const STAFF_ROLES = ['admin', 'super_admin', 'finance', 'teacher', 'admin_officer', 'librarian']

function initials(u) {
  if (!u) return '?'
  const f = u.first_name?.[0] || ''
  const l = u.last_name?.[0] || ''
  return (f + l).toUpperCase() || u.email?.[0]?.toUpperCase() || '?'
}
function displayName(u) {
  if (!u) return 'Unknown'
  if (u.first_name || u.last_name) return `${u.first_name || ''} ${u.last_name || ''}`.trim()
  return u.email || 'Unknown'
}
function fmtTime(ts) {
  const d = new Date(ts)
  const now = new Date()
  const diffDays = Math.floor((now - d) / 86400000)
  if (diffDays === 0) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  if (diffDays === 1) return 'Yesterday'
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

const ROLE_COLOR = {
  admin: '#3B82F6', super_admin: '#8B5CF6', teacher: '#10B981',
  finance: '#F59E0B', admin_officer: '#6366F1', librarian: '#EC4899',
}
function roleColor(role) { return ROLE_COLOR[role] || '#64748B' }

export default function ChatWidget() {
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  const [view, setView] = useState('list') // 'list' | 'thread' | 'new'
  const [conversations, setConversations] = useState([])
  const [contacts, setContacts] = useState([])
  const [activeUser, setActiveUser] = useState(null)
  const [messages, setMessages] = useState([])
  const [draft, setDraft] = useState('')
  const [unread, setUnread] = useState(0)
  const [search, setSearch] = useState('')
  const [sending, setSending] = useState(false)
  const bottomRef = useRef(null)
  const pollRef = useRef(null)
  const inputRef = useRef(null)

  if (!STAFF_ROLES.includes(user?.role)) return null

  const loadConversations = useCallback(async () => {
    try {
      const [convRes, unreadRes] = await Promise.all([
        api.get('/chat/conversations'),
        api.get('/chat/unread'),
      ])
      setConversations(convRes.data)
      setUnread(unreadRes.data.count)
    } catch {}
  }, [])

  const loadMessages = useCallback(async (userId) => {
    if (!userId) return
    try {
      const r = await api.get('/chat/messages', { params: { with: userId } })
      setMessages(r.data)
      await api.patch('/chat/read', null, { params: { with: userId } })
      setUnread(u => Math.max(0, u - conversations.find(c => c.user?.id === userId)?.unread || 0))
      loadConversations()
    } catch {}
  }, [conversations, loadConversations])

  useEffect(() => {
    if (!open) return
    loadConversations()
    api.get('/chat/contacts').then(r => setContacts(r.data)).catch(() => {})
    pollRef.current = setInterval(loadConversations, 4000)
    return () => clearInterval(pollRef.current)
  }, [open, loadConversations])

  useEffect(() => {
    if (view === 'thread' && activeUser) {
      const poll = setInterval(() => loadMessages(activeUser.id), 4000)
      return () => clearInterval(poll)
    }
  }, [view, activeUser, loadMessages])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  useEffect(() => {
    if (view === 'thread') inputRef.current?.focus()
  }, [view])

  // Background unread polling (even when widget closed)
  useEffect(() => {
    const t = setInterval(async () => {
      try { const r = await api.get('/chat/unread'); setUnread(r.data.count) } catch {}
    }, 15000)
    return () => clearInterval(t)
  }, [])

  const openThread = async (u) => {
    setActiveUser(u)
    setView('thread')
    setMessages([])
    setDraft('')
    await loadMessages(u.id)
  }

  const sendMessage = async () => {
    if (!draft.trim() || !activeUser || sending) return
    setSending(true)
    const body = draft.trim()
    setDraft('')
    const temp = { id: `tmp-${Date.now()}`, from_user_id: user.id, to_user_id: activeUser.id, body, created_at: new Date().toISOString() }
    setMessages(m => [...m, temp])
    try {
      await api.post('/chat/messages', { to_user_id: activeUser.id, body })
      await loadMessages(activeUser.id)
    } catch {
      setMessages(m => m.filter(x => x.id !== temp.id))
      setDraft(body)
    } finally {
      setSending(false)
    }
  }

  const filteredContacts = contacts.filter(c => {
    const name = displayName(c).toLowerCase()
    return name.includes(search.toLowerCase()) || c.email?.toLowerCase().includes(search.toLowerCase())
  })

  const panelStyle = {
    position: 'fixed', bottom: 80, right: 24, zIndex: 9000,
    width: 360, height: 520, borderRadius: 16,
    background: 'var(--card)', border: '1px solid var(--border)',
    boxShadow: '0 20px 60px rgba(0,0,0,.18)', display: 'flex', flexDirection: 'column',
    overflow: 'hidden',
  }

  return (
    <>
      {/* Floating button */}
      <button
        onClick={() => { setOpen(o => !o); if (!open) { setView('list'); setSearch('') } }}
        style={{
          position: 'fixed', bottom: 24, right: 24, zIndex: 9001,
          width: 52, height: 52, borderRadius: '50%',
          background: 'linear-gradient(135deg, #1C4ED8, #7C3AED)',
          border: 'none', cursor: 'pointer', color: '#fff',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          boxShadow: '0 4px 20px rgba(28,78,216,.45)',
          transition: 'transform .15s, box-shadow .15s',
        }}
        onMouseEnter={e => { e.currentTarget.style.transform = 'scale(1.08)'; e.currentTarget.style.boxShadow = '0 6px 28px rgba(28,78,216,.55)' }}
        onMouseLeave={e => { e.currentTarget.style.transform = 'scale(1)'; e.currentTarget.style.boxShadow = '0 4px 20px rgba(28,78,216,.45)' }}
        title="Staff Chat"
      >
        {open ? <X size={22} strokeWidth={2.5} /> : <MessageSquare size={22} strokeWidth={2} />}
        {!open && unread > 0 && (
          <span style={{
            position: 'absolute', top: 2, right: 2,
            background: '#EF4444', color: '#fff',
            borderRadius: '50%', fontSize: 10, fontWeight: 800,
            minWidth: 18, height: 18, display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: '0 4px', border: '2px solid var(--card, #fff)',
          }}>
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div style={panelStyle}>
          {/* ── Header ── */}
          <div style={{
            background: 'linear-gradient(135deg, #1E3A8A, #4C1D95)',
            padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0,
          }}>
            {view === 'thread' && (
              <button onClick={() => setView('list')}
                style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,.7)', cursor: 'pointer', padding: 0, display: 'flex' }}>
                <ChevronLeft size={20} strokeWidth={2} />
              </button>
            )}
            <div style={{ flex: 1 }}>
              <div style={{ color: '#fff', fontWeight: 700, fontSize: 14 }}>
                {view === 'thread' ? displayName(activeUser) : 'Staff Chat'}
              </div>
              {view === 'thread' && activeUser && (
                <div style={{ color: 'rgba(255,255,255,.5)', fontSize: 11 }}>
                  {activeUser.role?.replace(/_/g, ' ')}
                </div>
              )}
            </div>
            {view === 'list' && (
              <button onClick={() => setView('new')}
                style={{ background: 'rgba(255,255,255,.15)', border: 'none', color: '#fff', borderRadius: 8, padding: '5px 11px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                + New
              </button>
            )}
          </div>

          {/* ── Conversations list ── */}
          {view === 'list' && (
            <div style={{ flex: 1, overflowY: 'auto' }}>
              {conversations.length === 0 ? (
                <div style={{ padding: 32, textAlign: 'center', color: 'var(--muted)' }}>
                  <MessageSquare size={32} strokeWidth={1.2} style={{ opacity: .3, marginBottom: 8 }} />
                  <div style={{ fontSize: 13, fontWeight: 600 }}>No conversations yet</div>
                  <div style={{ fontSize: 12, marginTop: 4 }}>Tap + New to start chatting</div>
                </div>
              ) : conversations.map(conv => (
                <button key={conv.user?.id} onClick={() => openThread(conv.user)}
                  style={{
                    width: '100%', background: 'none', border: 'none', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', gap: 12, padding: '11px 16px',
                    borderBottom: '1px solid var(--border)', textAlign: 'left',
                    transition: 'background .1s',
                  }}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--surface)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'none'}
                >
                  <div style={{
                    width: 38, height: 38, borderRadius: '50%', flexShrink: 0,
                    background: roleColor(conv.user?.role) + '22',
                    border: `2px solid ${roleColor(conv.user?.role)}55`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 13, fontWeight: 700, color: roleColor(conv.user?.role),
                  }}>{initials(conv.user)}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                      <span style={{ fontWeight: conv.unread > 0 ? 700 : 600, fontSize: 13, color: 'var(--ink)' }}>
                        {displayName(conv.user)}
                      </span>
                      <span style={{ fontSize: 10, color: 'var(--muted)', flexShrink: 0 }}>
                        {fmtTime(conv.last_at)}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 }}>
                      <span style={{
                        fontSize: 12, color: conv.unread > 0 ? 'var(--ink)' : 'var(--muted)',
                        fontWeight: conv.unread > 0 ? 600 : 400,
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1,
                      }}>
                        {conv.last_body}
                      </span>
                      {conv.unread > 0 && (
                        <span style={{
                          background: '#1C4ED8', color: '#fff', borderRadius: 10,
                          fontSize: 10, fontWeight: 800, minWidth: 18, height: 18,
                          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 5px', marginLeft: 6,
                        }}>{conv.unread}</span>
                      )}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* ── New conversation (contact picker) ── */}
          {view === 'new' && (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--surface)', borderRadius: 10, padding: '7px 12px' }}>
                  <Search size={13} strokeWidth={2} style={{ color: 'var(--muted)', flexShrink: 0 }} />
                  <input
                    autoFocus
                    placeholder="Search staff..."
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    style={{ flex: 1, border: 'none', background: 'none', outline: 'none', fontSize: 13, color: 'var(--ink)' }}
                  />
                </div>
              </div>
              <div style={{ flex: 1, overflowY: 'auto' }}>
                {filteredContacts.map(c => (
                  <button key={c.id} onClick={() => { setSearch(''); openThread(c) }}
                    style={{
                      width: '100%', background: 'none', border: 'none', cursor: 'pointer',
                      display: 'flex', alignItems: 'center', gap: 12, padding: '10px 16px',
                      borderBottom: '1px solid var(--border)', textAlign: 'left',
                    }}
                    onMouseEnter={e => e.currentTarget.style.background = 'var(--surface)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'none'}
                  >
                    <div style={{
                      width: 36, height: 36, borderRadius: '50%', flexShrink: 0,
                      background: roleColor(c.role) + '22', border: `2px solid ${roleColor(c.role)}55`,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: 12, fontWeight: 700, color: roleColor(c.role),
                    }}>{initials(c)}</div>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink)' }}>{displayName(c)}</div>
                      <div style={{ fontSize: 11, color: 'var(--muted)' }}>{c.role?.replace(/_/g, ' ')}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* ── Thread ── */}
          {view === 'thread' && (
            <>
              <div style={{ flex: 1, overflowY: 'auto', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                {messages.length === 0 && (
                  <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)', fontSize: 13 }}>
                    Say hello 👋
                  </div>
                )}
                {messages.map((m, i) => {
                  const isMe = m.from_user_id === user.id
                  const prev = messages[i - 1]
                  const showTime = !prev || (new Date(m.created_at) - new Date(prev.created_at)) > 300000
                  return (
                    <div key={m.id}>
                      {showTime && (
                        <div style={{ textAlign: 'center', fontSize: 10, color: 'var(--muted)', margin: '6px 0' }}>
                          {fmtTime(m.created_at)}
                        </div>
                      )}
                      <div style={{ display: 'flex', justifyContent: isMe ? 'flex-end' : 'flex-start' }}>
                        <div style={{
                          maxWidth: '78%', padding: '8px 12px', borderRadius: isMe ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
                          background: isMe ? 'linear-gradient(135deg,#1C4ED8,#7C3AED)' : 'var(--surface)',
                          color: isMe ? '#fff' : 'var(--ink)',
                          border: isMe ? 'none' : '1px solid var(--border)',
                          fontSize: 13, lineHeight: 1.45, wordBreak: 'break-word',
                        }}>
                          {m.body}
                        </div>
                      </div>
                    </div>
                  )
                })}
                <div ref={bottomRef} />
              </div>

              {/* Input bar */}
              <div style={{ padding: '10px 12px', borderTop: '1px solid var(--border)', display: 'flex', gap: 8, flexShrink: 0 }}>
                <input
                  ref={inputRef}
                  value={draft}
                  onChange={e => setDraft(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage() } }}
                  placeholder="Type a message..."
                  style={{
                    flex: 1, border: '1px solid var(--border)', borderRadius: 10,
                    padding: '9px 13px', fontSize: 13, background: 'var(--surface)',
                    color: 'var(--ink)', outline: 'none',
                  }}
                />
                <button
                  onClick={sendMessage}
                  disabled={!draft.trim() || sending}
                  style={{
                    background: draft.trim() ? 'linear-gradient(135deg,#1C4ED8,#7C3AED)' : 'var(--border)',
                    border: 'none', borderRadius: 10, padding: '0 14px',
                    color: '#fff', cursor: draft.trim() ? 'pointer' : 'default',
                    display: 'flex', alignItems: 'center', transition: 'background .15s',
                  }}
                >
                  <Send size={16} strokeWidth={2} />
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </>
  )
}
