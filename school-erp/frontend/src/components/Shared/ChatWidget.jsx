import { useState, useEffect, useRef, useCallback } from 'react'
import { MessageSquare, X, Send, ChevronLeft, Search, Users, Paperclip, SmilePlus, CornerUpLeft } from 'lucide-react'
import api from '../../utils/api'
import { useAuth } from '../../context/AuthContext'

const STAFF_ROLES = ['admin', 'super_admin', 'finance', 'teacher', 'admin_officer', 'librarian']
const QUICK_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏']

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
function isImageUrl(url, name) {
  return /\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(url || '') || /\.(jpg|jpeg|png|webp|gif)$/i.test(name || '')
}
function groupReactions(raw, myId) {
  const map = {}
  for (const r of (raw || [])) {
    if (!map[r.emoji]) map[r.emoji] = []
    map[r.emoji].push(r.user_id)
  }
  return Object.entries(map).map(([emoji, users]) => ({
    emoji, count: users.length, hasMe: users.includes(myId),
  }))
}

const ROLE_COLOR = {
  admin: '#3B82F6', super_admin: '#8B5CF6', teacher: '#10B981',
  finance: '#F59E0B', admin_officer: '#6366F1', librarian: '#EC4899', parent: '#14B8A6',
}
function roleColor(role) { return ROLE_COLOR[role] || '#64748B' }

function useMobile() {
  const [isMobile, setIsMobile] = useState(() => window.innerWidth < 768)
  useEffect(() => {
    const h = () => setIsMobile(window.innerWidth < 768)
    window.addEventListener('resize', h)
    return () => window.removeEventListener('resize', h)
  }, [])
  return isMobile
}

export default function ChatWidget() {
  const { user } = useAuth()
  const isMobile = useMobile()
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState('groups')
  const [view, setView] = useState('list')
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
  const [uploading, setUploading] = useState(false)
  const [replyTo, setReplyTo] = useState(null)
  const [attachFile, setAttachFile] = useState(null)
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
    const poll = setInterval(() => { loadGroups(); loadConversations(); loadUnread() }, 4000)
    return () => clearInterval(poll)
  }, [open, loadGroups, loadConversations, loadUnread])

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
  useEffect(() => { const t = setInterval(loadUnread, 15000); return () => clearInterval(t) }, [loadUnread])

  const openGroup = async (g) => {
    setActiveGroup(g); setView('group'); setGroupMessages([]); setDraft(''); setReplyTo(null); setAttachFile(null)
    await loadGroupMessages(g.id)
  }
  const openThread = async (u) => {
    setActiveUser(u); setView('thread'); setMessages([]); setDraft(''); setReplyTo(null); setAttachFile(null)
    await loadMessages(u.id)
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

  const sendDM = async () => {
    if ((!draft.trim() && !attachFile) || !activeUser || sending || uploading) return
    setSending(true)
    const body = draft.trim(); setDraft('')
    const file = attachFile; setAttachFile(null)
    const reply = replyTo; setReplyTo(null)
    let att = { url: null, name: null }
    if (file) { att = await uploadPending(); if (!att) { setDraft(body); setAttachFile(file); setReplyTo(reply); setSending(false); return } }
    const temp = { id: `tmp-${Date.now()}`, from_user_id: user.id, body, attachment_url: att.url, attachment_name: att.name, created_at: new Date().toISOString(), reactions: [] }
    setMessages(m => [...m, temp])
    try {
      await api.post('/chat/messages', { to_user_id: activeUser.id, body: body || undefined, reply_to_id: reply?.id, attachment_url: att.url, attachment_name: att.name })
      await loadMessages(activeUser.id)
    } catch { setMessages(m => m.filter(x => x.id !== temp.id)); setDraft(body) }
    finally { setSending(false) }
  }

  const sendGroupMsg = async () => {
    if ((!draft.trim() && !attachFile) || !activeGroup || sending || uploading) return
    setSending(true)
    const body = draft.trim(); setDraft('')
    const file = attachFile; setAttachFile(null)
    const reply = replyTo; setReplyTo(null)
    let att = { url: null, name: null }
    if (file) { att = await uploadPending(); if (!att) { setDraft(body); setAttachFile(file); setReplyTo(reply); setSending(false); return } }
    const temp = { id: `tmp-${Date.now()}`, from_user_id: user.id, body, attachment_url: att.url, attachment_name: att.name, created_at: new Date().toISOString(), first_name: user.first_name, last_name: user.last_name, role: user.role, reactions: [] }
    setGroupMessages(m => [...m, temp])
    try {
      await api.post(`/chat/groups/${activeGroup.id}/messages`, { body: body || undefined, reply_to_id: reply?.id, attachment_url: att.url, attachment_name: att.name })
      await loadGroupMessages(activeGroup.id)
    } catch { setGroupMessages(m => m.filter(x => x.id !== temp.id)); setDraft(body) }
    finally { setSending(false) }
  }

  const toggleReaction = async (messageId, messageType, emoji) => {
    try {
      await api.post('/chat/reactions', { message_id: messageId, message_type: messageType, emoji })
      if (messageType === 'group') loadGroupMessages(activeGroup.id)
      else loadMessages(activeUser.id)
    } catch {}
  }

  const filteredContacts = contacts.filter(c =>
    displayName(c).toLowerCase().includes(search.toLowerCase()) ||
    c.email?.toLowerCase().includes(search.toLowerCase())
  )

  const dmUnread = conversations.reduce((n, c) => n + (c.unread || 0), 0)
  const groupUnread = groups.reduce((n, g) => n + (g.unread || 0), 0)

  const panelStyle = isMobile ? {
    position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 9000,
    height: '90dvh', borderRadius: '20px 20px 0 0',
    background: 'var(--card)', border: '1px solid var(--border)',
    boxShadow: '0 -8px 40px rgba(0,0,0,.22)', display: 'flex', flexDirection: 'column', overflow: 'hidden',
  } : {
    position: 'fixed', bottom: 80, right: 24, zIndex: 9000,
    width: 370, height: 560, borderRadius: 16,
    background: 'var(--card)', border: '1px solid var(--border)',
    boxShadow: '0 20px 60px rgba(0,0,0,.18)', display: 'flex', flexDirection: 'column', overflow: 'hidden',
  }

  const headerTitle = view === 'thread' ? displayName(activeUser)
    : view === 'group' ? activeGroup?.name
    : 'Messages'

  const isGroupView = view === 'group'
  const onSend = isGroupView ? sendGroupMsg : sendDM
  const threadMessages = isGroupView ? groupMessages : messages
  const msgType = isGroupView ? 'group' : 'dm'

  return (
    <>
      {/* FAB — hidden on mobile when panel is open (panel fills screen) */}
      {(!isMobile || !open) && (
        <button
          className="staff-chat-fab"
          onClick={() => { setOpen(o => !o); if (!open) { setView('list'); setSearch('') } }}
          style={{
            position: 'fixed',
            bottom: isMobile ? 84 : 24,
            right: isMobile ? 16 : 24,
            zIndex: 9001,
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
      )}

      {open && (
        <div className="staff-chat-panel" style={panelStyle}>
          {/* Header */}
          <div style={{
            background: 'linear-gradient(135deg, #1E3A8A, #4C1D95)',
            padding: isMobile ? '10px 16px 14px' : '14px 16px',
            display: 'flex', flexDirection: 'column', flexShrink: 0,
          }}>
            {/* Mobile drag handle */}
            {isMobile && (
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 10 }}>
                <div style={{ width: 40, height: 4, borderRadius: 2, background: 'rgba(255,255,255,.3)' }} />
              </div>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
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
              {/* Mobile-only close button (FAB is hidden when panel is open) */}
              {isMobile && (
                <button onClick={() => setOpen(false)}
                  style={{ background: 'rgba(255,255,255,.15)', border: 'none', color: '#fff', borderRadius: '50%', width: 30, height: 30, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <X size={17} strokeWidth={2.5} />
                </button>
              )}
            </div>
          </div>

          {/* Tabs */}
          {view === 'list' && (
            <div style={{ display: 'flex', borderBottom: '1px solid var(--border)', background: 'var(--surface)', flexShrink: 0 }}>
              {[{ key: 'groups', label: 'Groups', badge: groupUnread }, { key: 'direct', label: 'Direct', badge: dmUnread }].map(t => (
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
                    <span style={{ background: '#EF4444', color: '#fff', borderRadius: 10, fontSize: 9, fontWeight: 800, minWidth: 16, height: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px' }}>{t.badge}</span>
                  )}
                </button>
              ))}
            </div>
          )}

          {/* Groups list */}
          {view === 'list' && tab === 'groups' && (
            <div style={{ flex: 1, overflowY: 'auto' }}>
              {groups.map(g => (
                <button key={g.id} onClick={() => openGroup(g)}
                  style={{ width: '100%', background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 12, padding: '13px 16px', borderBottom: '1px solid var(--border)', textAlign: 'left' }}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--surface)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'none'}
                >
                  <div style={{ width: 40, height: 40, borderRadius: 12, flexShrink: 0, background: g.access === 'staff_parents' ? '#0D9488' : '#1C4ED8', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Users size={18} strokeWidth={2} color="#fff" />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                      <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--ink)' }}>{g.name}</span>
                      {g.last_at && <span style={{ fontSize: 10, color: 'var(--muted)' }}>{fmtTime(g.last_at)}</span>}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 }}>
                      <span style={{ fontSize: 12, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>{g.last_body || g.description}</span>
                      {g.unread > 0 && (
                        <span style={{ background: '#1C4ED8', color: '#fff', borderRadius: 10, fontSize: 10, fontWeight: 800, minWidth: 18, height: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 5px', marginLeft: 6 }}>{g.unread}</span>
                      )}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* Direct conversations list */}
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
                  style={{ width: '100%', background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 12, padding: '11px 16px', borderBottom: '1px solid var(--border)', textAlign: 'left' }}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--surface)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'none'}
                >
                  <div style={{ width: 38, height: 38, borderRadius: '50%', flexShrink: 0, background: roleColor(conv.user?.role) + '22', border: `2px solid ${roleColor(conv.user?.role)}55`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700, color: roleColor(conv.user?.role) }}>{initials(conv.user)}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                      <span style={{ fontWeight: conv.unread > 0 ? 700 : 600, fontSize: 13, color: 'var(--ink)' }}>{displayName(conv.user)}</span>
                      <span style={{ fontSize: 10, color: 'var(--muted)' }}>{fmtTime(conv.last_at)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 }}>
                      <span style={{ fontSize: 12, color: conv.unread > 0 ? 'var(--ink)' : 'var(--muted)', fontWeight: conv.unread > 0 ? 600 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>{conv.last_body}</span>
                      {conv.unread > 0 && <span style={{ background: '#1C4ED8', color: '#fff', borderRadius: 10, fontSize: 10, fontWeight: 800, minWidth: 18, height: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 5px', marginLeft: 6 }}>{conv.unread}</span>}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* New DM contact picker */}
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
                    style={{ width: '100%', background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 12, padding: '10px 16px', borderBottom: '1px solid var(--border)', textAlign: 'left' }}
                    onMouseEnter={e => e.currentTarget.style.background = 'var(--surface)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'none'}
                  >
                    <div style={{ width: 36, height: 36, borderRadius: '50%', flexShrink: 0, background: roleColor(c.role) + '22', border: `2px solid ${roleColor(c.role)}55`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700, color: roleColor(c.role) }}>{initials(c)}</div>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink)' }}>{displayName(c)}</div>
                      <div style={{ fontSize: 11, color: 'var(--muted)' }}>{c.role?.replace(/_/g, ' ')}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Thread view (group or DM) */}
          {(view === 'group' || view === 'thread') && (
            <MessageThread
              messages={threadMessages}
              myId={user.id}
              draft={draft}
              setDraft={setDraft}
              onSend={onSend}
              sending={sending}
              uploading={uploading}
              inputRef={inputRef}
              bottomRef={bottomRef}
              isGroup={isGroupView}
              messageType={msgType}
              replyTo={replyTo}
              setReplyTo={setReplyTo}
              attachFile={attachFile}
              setAttachFile={setAttachFile}
              onReact={(msgId, emoji) => toggleReaction(msgId, msgType, emoji)}
            />
          )}
        </div>
      )}
    </>
  )
}

function MessageThread({ messages, myId, draft, setDraft, onSend, sending, uploading,
                         inputRef, bottomRef, isGroup, messageType, onReact,
                         replyTo, setReplyTo, attachFile, setAttachFile }) {
  const [hoverId, setHoverId] = useState(null)
  const [emojiTargetId, setEmojiTargetId] = useState(null)
  const fileRef = useRef(null)

  const handleFile = (e) => {
    const file = e.target.files[0]
    if (!file) return
    const preview = file.type.startsWith('image/') ? URL.createObjectURL(file) : null
    setAttachFile({ file, preview, name: file.name })
    e.target.value = ''
  }

  return (
    <>
      <div style={{ flex: 1, overflowY: 'auto', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 2 }}>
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
          const rxns = groupReactions(m.reactions, myId)
          const isHovered = hoverId === m.id
          const showEmojiPicker = emojiTargetId === m.id
          return (
            <div key={m.id} onMouseEnter={() => setHoverId(m.id)} onMouseLeave={() => { setHoverId(null); setEmojiTargetId(null) }}>
              {showTime && (
                <div style={{ textAlign: 'center', fontSize: 10, color: 'var(--muted)', margin: '8px 0 4px' }}>{fmtTime(m.created_at)}</div>
              )}
              {showSender && (
                <div style={{ fontSize: 10, color: roleColor(m.role), fontWeight: 700, marginBottom: 2, marginLeft: 2 }}>{senderName}</div>
              )}

              <div style={{ display: 'flex', justifyContent: isMe ? 'flex-end' : 'flex-start', alignItems: 'flex-end', gap: 4, position: 'relative' }}>
                {/* Action buttons (left side for my messages, right side for others) */}
                {isHovered && !m.id.toString().startsWith('tmp') && (
                  <div style={{
                    order: isMe ? 0 : 2,
                    display: 'flex', gap: 2, marginBottom: 4,
                  }}>
                    {showEmojiPicker && (
                      <div style={{
                        position: 'absolute', [isMe ? 'right' : 'left']: 0, bottom: '100%',
                        background: 'var(--card)', border: '1px solid var(--border)',
                        borderRadius: 20, padding: '5px 8px', display: 'flex', gap: 2,
                        boxShadow: '0 4px 16px rgba(0,0,0,.12)', zIndex: 10,
                      }}>
                        {QUICK_EMOJIS.map(e => (
                          <button key={e} onClick={() => { onReact(m.id, e); setEmojiTargetId(null) }}
                            style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 17, padding: '2px 3px', borderRadius: 6, lineHeight: 1 }}
                            onMouseEnter={ev => ev.currentTarget.style.background = 'var(--surface)'}
                            onMouseLeave={ev => ev.currentTarget.style.background = 'none'}>
                            {e}
                          </button>
                        ))}
                      </div>
                    )}
                    <button onClick={() => setEmojiTargetId(showEmojiPicker ? null : m.id)}
                      style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, padding: '3px 6px', cursor: 'pointer', display: 'flex', alignItems: 'center', color: 'var(--muted)' }}
                      title="React">
                      <SmilePlus size={13} strokeWidth={2} />
                    </button>
                    <button onClick={() => { setReplyTo({ id: m.id, body: m.body || (m.attachment_name ? `📎 ${m.attachment_name}` : ''), senderName: isMe ? 'You' : senderName }); inputRef.current?.focus() }}
                      style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, padding: '3px 6px', cursor: 'pointer', display: 'flex', alignItems: 'center', color: 'var(--muted)' }}
                      title="Reply">
                      <CornerUpLeft size={13} strokeWidth={2} />
                    </button>
                  </div>
                )}

                {/* Bubble */}
                <div style={{ order: 1, maxWidth: '76%' }}>
                  <div style={{
                    padding: '8px 12px',
                    borderRadius: isMe ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
                    background: isMe ? 'linear-gradient(135deg,#1C4ED8,#7C3AED)' : 'var(--surface)',
                    color: isMe ? '#fff' : 'var(--ink)',
                    border: isMe ? 'none' : '1px solid var(--border)',
                    fontSize: 13, lineHeight: 1.45, wordBreak: 'break-word',
                  }}>
                    {/* Reply quote */}
                    {m.reply_to_id && m.reply_body && (
                      <div style={{
                        borderLeft: `3px solid ${isMe ? 'rgba(255,255,255,.45)' : '#1C4ED8'}`,
                        paddingLeft: 8, marginBottom: 6, fontSize: 11,
                        opacity: .8, lineHeight: 1.3, borderRadius: 2,
                      }}>
                        <div style={{ fontWeight: 700, marginBottom: 1 }}>
                          {m.reply_first_name} {m.reply_last_name}
                        </div>
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 200 }}>
                          {m.reply_body}
                        </div>
                      </div>
                    )}

                    {/* Attachment */}
                    {m.attachment_url && (
                      isImageUrl(m.attachment_url, m.attachment_name)
                        ? <img src={m.attachment_url} alt={m.attachment_name || 'image'}
                            style={{ maxWidth: '100%', borderRadius: 8, display: 'block', marginBottom: m.body ? 6 : 0, cursor: 'pointer' }}
                            onClick={() => window.open(m.attachment_url, '_blank')} />
                        : <a href={m.attachment_url} target="_blank" rel="noopener noreferrer"
                            style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 10px', borderRadius: 8, background: isMe ? 'rgba(255,255,255,.15)' : 'var(--bg)', textDecoration: 'none', color: isMe ? '#fff' : 'var(--ink)', fontSize: 12, marginBottom: m.body ? 6 : 0 }}>
                            <span>📎</span>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 160 }}>{m.attachment_name || 'File'}</span>
                          </a>
                    )}

                    {m.body && <span>{m.body}</span>}
                  </div>

                  {/* Reactions */}
                  {rxns.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3, marginTop: 3, justifyContent: isMe ? 'flex-end' : 'flex-start' }}>
                      {rxns.map(r => (
                        <button key={r.emoji} onClick={() => onReact(m.id, r.emoji)}
                          style={{
                            background: r.hasMe ? '#EFF6FF' : 'var(--surface)',
                            border: `1px solid ${r.hasMe ? '#BFDBFE' : 'var(--border)'}`,
                            borderRadius: 10, padding: '2px 7px', cursor: 'pointer',
                            fontSize: 11, display: 'flex', alignItems: 'center', gap: 3,
                            color: r.hasMe ? '#1C4ED8' : 'var(--muted)',
                          }}>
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

      {/* Reply banner */}
      {replyTo && (
        <div style={{
          borderTop: '1px solid var(--border)', padding: '7px 12px',
          display: 'flex', alignItems: 'center', gap: 8, background: '#EFF6FF', flexShrink: 0,
        }}>
          <CornerUpLeft size={13} style={{ color: '#1C4ED8', flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#1C4ED8' }}>{replyTo.senderName}</div>
            <div style={{ fontSize: 11, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{replyTo.body}</div>
          </div>
          <button onClick={() => setReplyTo(null)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)', padding: 2, display: 'flex' }}>
            <X size={14} />
          </button>
        </div>
      )}

      {/* File preview */}
      {attachFile && (
        <div style={{
          borderTop: '1px solid var(--border)', padding: '7px 12px',
          display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0,
          background: 'var(--surface)',
        }}>
          {attachFile.preview
            ? <img src={attachFile.preview} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 6, flexShrink: 0 }} />
            : <div style={{ width: 44, height: 44, borderRadius: 6, background: '#EFF6FF', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, flexShrink: 0 }}>📎</div>
          }
          <div style={{ flex: 1, minWidth: 0, fontSize: 12, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{attachFile.name}</div>
          <button onClick={() => setAttachFile(null)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)', padding: 2, display: 'flex' }}>
            <X size={14} />
          </button>
        </div>
      )}

      {/* Input bar */}
      <div style={{ padding: '10px 12px', borderTop: '1px solid var(--border)', display: 'flex', gap: 6, flexShrink: 0, alignItems: 'flex-end' }}>
        <input type="file" ref={fileRef} accept="image/*,.pdf" style={{ display: 'none' }} onChange={handleFile} />
        <button onClick={() => fileRef.current?.click()} title="Attach file"
          style={{ background: 'none', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 9px', cursor: 'pointer', color: 'var(--muted)', flexShrink: 0, display: 'flex', alignItems: 'center' }}>
          <Paperclip size={15} strokeWidth={2} />
        </button>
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
        <button onClick={onSend} disabled={(!draft.trim() && !attachFile) || sending || uploading}
          style={{
            background: (draft.trim() || attachFile) && !sending && !uploading ? 'linear-gradient(135deg,#1C4ED8,#7C3AED)' : 'var(--border)',
            border: 'none', borderRadius: 10, padding: '0 13px', height: 38,
            color: '#fff', cursor: (draft.trim() || attachFile) && !sending && !uploading ? 'pointer' : 'default',
            display: 'flex', alignItems: 'center', flexShrink: 0,
          }}>
          {uploading ? <span style={{ fontSize: 10 }}>⏳</span> : <Send size={16} strokeWidth={2} />}
        </button>
      </div>
    </>
  )
}
