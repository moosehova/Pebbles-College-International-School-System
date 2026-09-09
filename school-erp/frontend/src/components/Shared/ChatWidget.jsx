import { useState, useEffect, useRef, useCallback } from 'react'
import { MessageSquare, X, Send, ChevronLeft, Search, Users } from 'lucide-react'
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
  if (!ts) return ''
  const d = new Date(ts)
  const now = new Date()
  const diffDays = Math.floor((now - d) / 86400000)
  if (diffDays === 0) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  if (diffDays === 1) return 'Yesterday'
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

const ROLE_COLOR = {
  admin: '#3B82F6', super_admin: '#8B5CF6', teacher: '#10B981',
  finance: '#F59E0B', admin_officer: '#6366F1', librarian: '#EC4899', parent: '#14B8A6',
}
function roleColor(role) { return ROLE_COLOR[role] || '#64748B' }

export default function ChatWidget() {
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState('groups') // 'groups' | 'direct'
  const [view, setView] = useState('list') // 'list' | 'thread' | 'group' | 'new'
  const [conversations, setConversations] = useState([])
  const [groups, setGroups] = useState([])
  const [contacts, setContacts] = useState([])
  const [activeUser, setActiveUser] = useState(null)
  const [activeGroup, setActiveGroup] = useState(null)
  const [messages, setMessages] = useState([])
  const [groupMessages, setGroupMessages] = useState([])
  const [draft, setDraft] = useState('')
  const [unread, setUnread] = useState(0)
  const [search, setSearch] = useState('')
  const [sending, setSending] = useState(false)
  const bottomRef = useRef(null)
  const inputRef = useRef(null)

  if (!STAFF_ROLES.includes(user?.role)) return null

  const loadGroups = useCallback(async () => {
    try { const r = await api.get('/chat/groups'); setGroups(r.data) } catch {}
  }, [])

  const loadConversations = useCallback(async () => {
    try { const r = await api.get('/chat/conversations'); setConversations(r.data) } catch {}
  }, [])

  const loadUnread = useCallback(async () => {
    try { const r = await api.get('/chat/unread'); setUnread(r.data.count) } catch {}
  }, [])

  const loadGroupMessages = useCallback(async (groupId) => {
    if (!groupId) return
    try {
      const r = await api.get(`/chat/groups/${groupId}/messages`)
      setGroupMessages(r.data)
      await api.patch(`/chat/groups/${groupId}/read`)
      loadGroups(); loadUnread()
    } catch {}
  }, [loadGroups, loadUnread])

  const loadMessages = useCallback(async (userId) => {
    if (!userId) return
    try {
      const r = await api.get('/chat/messages', { params: { with: userId } })
      setMessages(r.data)
      await api.patch('/chat/read', null, { params: { with: userId } })
      loadConversations(); loadUnread()
    } catch {}
  }, [loadConversations, loadUnread])

  useEffect(() => {
    if (!open) return
    loadGroups(); loadConversations(); loadUnread()
    api.get('/chat/contacts').then(r => setContacts(r.data)).catch(() => {})
    const poll = setInterval(() => {
      loadGroups(); loadConversations(); loadUnread()
    }, 4000)
    return () => clearInterval(poll)
  }, [open, loadGroups, loadConversations, loadUnread])

  // Poll active thread
  useEffect(() => {
    if (view === 'group' && activeGroup) {
      const poll = setInterval(() => loadGroupMessages(activeGroup.id), 4000)
      return () => clearInterval(poll)
    }
    if (view === 'thread' && activeUser) {
      const poll = setInterval(() => loadMessages(activeUser.id), 4000)
      return () => clearInterval(poll)
    }
  }, [view, activeGroup, activeUser, loadGroupMessages, loadMessages])

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages, groupMessages])
  useEffect(() => { if (view !== 'list') inputRef.current?.focus() }, [view])

  // Background badge poll
  useEffect(() => {
    const t = setInterval(loadUnread, 15000)
    return () => clearInterval(t)
  }, [loadUnread])

  const openGroup = async (g) => {
    setActiveGroup(g); setView('group'); setGroupMessages([]); setDraft('')
    await loadGroupMessages(g.id)
  }

  const openThread = async (u) => {
    setActiveUser(u); setView('thread'); setMessages([]); setDraft('')
    await loadMessages(u.id)
  }

  const sendDM = async () => {
    if (!draft.trim() || !activeUser || sending) return
    setSending(true)
    const body = draft.trim(); setDraft('')
    const temp = { id: `tmp-${Date.now()}`, from_user_id: user.id, body, created_at: new Date().toISOString() }
    setMessages(m => [...m, temp])
    try {
      await api.post('/chat/messages', { to_user_id: activeUser.id, body })
      await loadMessages(activeUser.id)
    } catch { setMessages(m => m.filter(x => x.id !== temp.id)); setDraft(body) }
    finally { setSending(false) }
  }

  const sendGroupMsg = async () => {
    if (!draft.trim() || !activeGroup || sending) return
    setSending(true)
    const body = draft.trim(); setDraft('')
    const temp = {
      id: `tmp-${Date.now()}`, from_user_id: user.id, body, created_at: new Date().toISOString(),
      first_name: user.first_name, last_name: user.last_name, role: user.role,
    }
    setGroupMessages(m => [...m, temp])
    try {
      await api.post(`/chat/groups/${activeGroup.id}/messages`, { body })
      await loadGroupMessages(activeGroup.id)
    } catch { setGroupMessages(m => m.filter(x => x.id !== temp.id)); setDraft(body) }
    finally { setSending(false) }
  }

  const filteredContacts = contacts.filter(c =>
    displayName(c).toLowerCase().includes(search.toLowerCase()) ||
    c.email?.toLowerCase().includes(search.toLowerCase())
  )

  const dmUnread = conversations.reduce((n, c) => n + (c.unread || 0), 0)
  const groupUnread = groups.reduce((n, g) => n + (g.unread || 0), 0)

  const panelStyle = {
    position: 'fixed', bottom: 80, right: 24, zIndex: 9000,
    width: 370, height: 540, borderRadius: 16,
    background: 'var(--card)', border: '1px solid var(--border)',
    boxShadow: '0 20px 60px rgba(0,0,0,.18)', display: 'flex', flexDirection: 'column', overflow: 'hidden',
  }

  const headerTitle = view === 'thread' ? displayName(activeUser)
    : view === 'group' ? activeGroup?.name
    : 'Messages'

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
        onMouseEnter={e => { e.currentTarget.style.transform = 'scale(1.08)' }}
        onMouseLeave={e => { e.currentTarget.style.transform = 'scale(1)' }}
        title="Staff Chat"
      >
        {open ? <X size={22} strokeWidth={2.5} /> : <MessageSquare size={22} strokeWidth={2} />}
        {!open && unread > 0 && (
          <span style={{
            position: 'absolute', top: 2, right: 2,
            background: '#EF4444', color: '#fff', borderRadius: '50%',
            fontSize: 10, fontWeight: 800, minWidth: 18, height: 18,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: '0 4px', border: '2px solid #fff',
          }}>{unread > 99 ? '99+' : unread}</span>
        )}
      </button>

      {open && (
        <div style={panelStyle}>
          {/* Header */}
          <div style={{
            background: 'linear-gradient(135deg, #1E3A8A, #4C1D95)',
            padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0,
          }}>
            {(view === 'thread' || view === 'group' || view === 'new') && (
              <button onClick={() => setView('list')}
                style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,.7)', cursor: 'pointer', padding: 0, display: 'flex' }}>
                <ChevronLeft size={20} strokeWidth={2} />
              </button>
            )}
            <div style={{ flex: 1 }}>
              <div style={{ color: '#fff', fontWeight: 700, fontSize: 14 }}>{headerTitle}</div>
              {view === 'group' && activeGroup && (
                <div style={{ color: 'rgba(255,255,255,.5)', fontSize: 11 }}>{activeGroup.description}</div>
              )}
              {view === 'thread' && activeUser && (
                <div style={{ color: 'rgba(255,255,255,.5)', fontSize: 11 }}>{activeUser.role?.replace(/_/g, ' ')}</div>
              )}
            </div>
            {view === 'list' && tab === 'direct' && (
              <button onClick={() => setView('new')}
                style={{ background: 'rgba(255,255,255,.15)', border: 'none', color: '#fff', borderRadius: 8, padding: '5px 11px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                + New
              </button>
            )}
          </div>

          {/* Tabs (only on list view) */}
          {view === 'list' && (
            <div style={{ display: 'flex', borderBottom: '1px solid var(--border)', background: 'var(--surface)', flexShrink: 0 }}>
              {[
                { key: 'groups', label: 'Groups', badge: groupUnread },
                { key: 'direct', label: 'Direct', badge: dmUnread },
              ].map(t => (
                <button key={t.key} onClick={() => setTab(t.key)}
                  style={{
                    flex: 1, padding: '10px 0', border: 'none', background: 'none', cursor: 'pointer',
                    fontSize: 12, fontWeight: 700,
                    color: tab === t.key ? '#1C4ED8' : 'var(--muted)',
                    borderBottom: tab === t.key ? '2px solid #1C4ED8' : '2px solid transparent',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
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
          )}

          {/* ── Groups list ── */}
          {view === 'list' && tab === 'groups' && (
            <div style={{ flex: 1, overflowY: 'auto' }}>
              {groups.map(g => (
                <button key={g.id} onClick={() => openGroup(g)}
                  style={{
                    width: '100%', background: 'none', border: 'none', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', gap: 12, padding: '13px 16px',
                    borderBottom: '1px solid var(--border)', textAlign: 'left',
                  }}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--surface)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'none'}
                >
                  <div style={{
                    width: 40, height: 40, borderRadius: 12, flexShrink: 0,
                    background: g.access === 'staff_parents' ? '#0D9488' : '#1C4ED8',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    <Users size={18} strokeWidth={2} color="#fff" />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                      <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--ink)' }}>{g.name}</span>
                      {g.last_at && <span style={{ fontSize: 10, color: 'var(--muted)' }}>{fmtTime(g.last_at)}</span>}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 }}>
                      <span style={{ fontSize: 12, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                        {g.last_body || g.description}
                      </span>
                      {g.unread > 0 && (
                        <span style={{
                          background: '#1C4ED8', color: '#fff', borderRadius: 10,
                          fontSize: 10, fontWeight: 800, minWidth: 18, height: 18,
                          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 5px', marginLeft: 6,
                        }}>{g.unread}</span>
                      )}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* ── Direct conversations list ── */}
          {view === 'list' && tab === 'direct' && (
            <div style={{ flex: 1, overflowY: 'auto' }}>
              {conversations.length === 0 ? (
                <div style={{ padding: 32, textAlign: 'center', color: 'var(--muted)' }}>
                  <MessageSquare size={32} strokeWidth={1.2} style={{ opacity: .3, marginBottom: 8 }} />
                  <div style={{ fontSize: 13, fontWeight: 600 }}>No direct messages yet</div>
                  <div style={{ fontSize: 12, marginTop: 4 }}>Tap + New to start chatting</div>
                </div>
              ) : conversations.map(conv => (
                <button key={conv.user?.id} onClick={() => openThread(conv.user)}
                  style={{
                    width: '100%', background: 'none', border: 'none', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', gap: 12, padding: '11px 16px',
                    borderBottom: '1px solid var(--border)', textAlign: 'left',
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
                      <span style={{ fontWeight: conv.unread > 0 ? 700 : 600, fontSize: 13, color: 'var(--ink)' }}>{displayName(conv.user)}</span>
                      <span style={{ fontSize: 10, color: 'var(--muted)' }}>{fmtTime(conv.last_at)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 }}>
                      <span style={{
                        fontSize: 12, color: conv.unread > 0 ? 'var(--ink)' : 'var(--muted)',
                        fontWeight: conv.unread > 0 ? 600 : 400,
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1,
                      }}>{conv.last_body}</span>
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

          {/* ── New DM contact picker ── */}
          {view === 'new' && (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--surface)', borderRadius: 10, padding: '7px 12px' }}>
                  <Search size={13} strokeWidth={2} style={{ color: 'var(--muted)', flexShrink: 0 }} />
                  <input autoFocus placeholder="Search staff..." value={search} onChange={e => setSearch(e.target.value)}
                    style={{ flex: 1, border: 'none', background: 'none', outline: 'none', fontSize: 13, color: 'var(--ink)' }} />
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

          {/* ── Group thread ── */}
          {view === 'group' && <MessageThread messages={groupMessages} myId={user.id} draft={draft} setDraft={setDraft} onSend={sendGroupMsg} sending={sending} inputRef={inputRef} bottomRef={bottomRef} isGroup />}

          {/* ── DM thread ── */}
          {view === 'thread' && <MessageThread messages={messages} myId={user.id} draft={draft} setDraft={setDraft} onSend={sendDM} sending={sending} inputRef={inputRef} bottomRef={bottomRef} />}
        </div>
      )}
    </>
  )
}

function MessageThread({ messages, myId, draft, setDraft, onSend, sending, inputRef, bottomRef, isGroup }) {
  return (
    <>
      <div style={{ flex: 1, overflowY: 'auto', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 4 }}>
        {messages.length === 0 && (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)', fontSize: 13 }}>
            {isGroup ? 'Be the first to say something 👋' : 'Say hello 👋'}
          </div>
        )}
        {messages.map((m, i) => {
          const isMe = m.from_user_id === myId
          const prev = messages[i - 1]
          const showTime = !prev || (new Date(m.created_at) - new Date(prev.created_at)) > 300000
          const showSender = isGroup && !isMe && (!prev || prev.from_user_id !== m.from_user_id || showTime)
          const senderName = m.first_name ? `${m.first_name} ${m.last_name || ''}`.trim() : 'Unknown'
          return (
            <div key={m.id}>
              {showTime && (
                <div style={{ textAlign: 'center', fontSize: 10, color: 'var(--muted)', margin: '6px 0' }}>
                  {fmtTime(m.created_at)}
                </div>
              )}
              {showSender && (
                <div style={{ fontSize: 10, color: roleColor(m.role), fontWeight: 700, marginBottom: 2, marginLeft: 2 }}>
                  {senderName}
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: isMe ? 'flex-end' : 'flex-start' }}>
                <div style={{
                  maxWidth: '78%', padding: '8px 12px',
                  borderRadius: isMe ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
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
      <div style={{ padding: '10px 12px', borderTop: '1px solid var(--border)', display: 'flex', gap: 8, flexShrink: 0 }}>
        <input
          ref={inputRef}
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSend() } }}
          placeholder="Type a message..."
          style={{
            flex: 1, border: '1px solid var(--border)', borderRadius: 10,
            padding: '9px 13px', fontSize: 13, background: 'var(--surface)',
            color: 'var(--ink)', outline: 'none',
          }}
        />
        <button onClick={onSend} disabled={!draft.trim() || sending}
          style={{
            background: draft.trim() ? 'linear-gradient(135deg,#1C4ED8,#7C3AED)' : 'var(--border)',
            border: 'none', borderRadius: 10, padding: '0 14px',
            color: '#fff', cursor: draft.trim() ? 'pointer' : 'default',
            display: 'flex', alignItems: 'center',
          }}>
          <Send size={16} strokeWidth={2} />
        </button>
      </div>
    </>
  )
}
