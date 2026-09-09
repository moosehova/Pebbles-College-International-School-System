import { useEffect, useState, useRef } from 'react'
import api from '../../services/api'

function timeAgo(dateStr) {
  const secs = Math.floor((Date.now() - new Date(dateStr)) / 1000)
  if (secs < 60) return 'just now'
  const mins = Math.floor(secs / 60)
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.floor(hrs / 24)
  if (days < 30) return `${days}d ago`
  return new Date(dateStr).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

export default function AdminMessages() {
  const [messages, setMessages] = useState([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null) // { original, replies }
  const [replyText, setReplyText] = useState('')
  const [sending, setSending] = useState(false)
  const bottomRef = useRef(null)

  async function loadInbox() {
    try {
      const { data } = await api.get('/portal/messages/school-inbox')
      setMessages(data)
    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { loadInbox() }, [])

  async function openThread(msg) {
    try {
      const { data } = await api.get(`/portal/messages/${msg.id}/thread`)
      setSelected(data)
      setReplyText('')
      setMessages(prev => prev.map(m => m.id === msg.id ? { ...m, is_read: true } : m))
    } catch (err) {
      console.error(err)
    }
  }

  useEffect(() => {
    if (selected) bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [selected])

  async function sendReply(e) {
    e.preventDefault()
    if (!replyText.trim()) return
    setSending(true)
    try {
      await api.post(`/portal/messages/${selected.original.id}/reply`, { body: replyText })
      const { data } = await api.get(`/portal/messages/${selected.original.id}/thread`)
      setSelected(data)
      setReplyText('')
      loadInbox()
    } catch (err) {
      console.error(err)
    } finally {
      setSending(false)
    }
  }

  const unreadCount = messages.filter(m => !m.is_read).length

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Messages</h1>
          <p className="page-sub">Parent messages to the school</p>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: selected ? '340px 1fr' : '1fr', gap: 16, alignItems: 'start' }}>
        {/* Inbox list */}
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontWeight: 700, fontSize: 14 }}>Inbox</span>
            {unreadCount > 0 && (
              <span style={{ background: 'var(--accent)', color: '#fff', borderRadius: 20, fontSize: 11, fontWeight: 700, padding: '1px 7px' }}>{unreadCount}</span>
            )}
          </div>
          {loading ? (
            <div style={{ padding: 32, textAlign: 'center', color: 'var(--muted)', fontSize: 14 }}>Loading…</div>
          ) : messages.length === 0 ? (
            <div style={{ padding: 32, textAlign: 'center', color: 'var(--muted)', fontSize: 14 }}>No messages yet</div>
          ) : (
            <div style={{ maxHeight: 'calc(100vh - 200px)', overflowY: 'auto' }}>
              {messages.map(msg => (
                <button
                  key={msg.id}
                  onClick={() => openThread(msg)}
                  style={{
                    display: 'block', width: '100%', textAlign: 'left', padding: '12px 16px',
                    borderBottom: '1px solid var(--border)', background: selected?.original?.id === msg.id ? 'var(--surface-2)' : 'transparent',
                    border: 'none', cursor: 'pointer', transition: 'background 0.15s',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <span style={{ fontWeight: msg.is_read ? 500 : 700, fontSize: 13, color: 'var(--ink)' }}>
                      {msg.from_first} {msg.from_last}
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap', flexShrink: 0 }}>
                      {timeAgo(msg.created_at)}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: msg.is_read ? 'var(--muted)' : 'var(--ink)', fontWeight: msg.is_read ? 400 : 600, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {msg.subject}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {msg.body}
                  </div>
                  {!msg.is_read && (
                    <span style={{ display: 'inline-block', width: 7, height: 7, borderRadius: '50%', background: 'var(--accent)', marginTop: 4 }} />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Thread view */}
        {selected && (
          <div className="card" style={{ padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>{selected.original.subject}</div>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
                  From: {selected.original.from_first} {selected.original.from_last} ({selected.original.from_email || selected.original.from_role})
                </div>
              </div>
              <button className="btn-icon" onClick={() => setSelected(null)} style={{ fontSize: 20, color: 'var(--muted)' }}>×</button>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 16, maxHeight: 'calc(100vh - 360px)' }}>
              {/* Original message */}
              <MessageBubble
                body={selected.original.body}
                name={`${selected.original.from_first} ${selected.original.from_last}`}
                time={selected.original.created_at}
                isSchool={false}
              />
              {/* Replies */}
              {selected.replies.map(r => (
                <MessageBubble
                  key={r.id}
                  body={r.body}
                  name={`${r.from_first} ${r.from_last}`}
                  time={r.created_at}
                  isSchool={true}
                />
              ))}
              <div ref={bottomRef} />
            </div>

            <form onSubmit={sendReply} style={{ borderTop: '1px solid var(--border)', padding: 16, display: 'flex', gap: 10, alignItems: 'flex-end' }}>
              <textarea
                value={replyText}
                onChange={e => setReplyText(e.target.value)}
                placeholder="Type your reply…"
                rows={3}
                style={{
                  flex: 1, resize: 'vertical', padding: '10px 12px', border: '1px solid var(--border)',
                  borderRadius: 8, fontSize: 13, background: 'var(--surface)', color: 'var(--ink)',
                  fontFamily: 'inherit', outline: 'none',
                }}
                onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) sendReply(e) }}
              />
              <button type="submit" className="btn btn-primary" disabled={sending || !replyText.trim()}>
                {sending ? 'Sending…' : 'Send Reply'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  )
}

function MessageBubble({ body, name, time, isSchool }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: isSchool ? 'flex-end' : 'flex-start' }}>
      <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 4 }}>
        {name} · {timeAgo(time)}
      </div>
      <div style={{
        maxWidth: '75%', padding: '10px 14px', borderRadius: 12,
        background: isSchool ? 'var(--accent)' : 'var(--surface-2)',
        color: isSchool ? '#fff' : 'var(--ink)',
        fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        borderBottomRightRadius: isSchool ? 4 : 12,
        borderBottomLeftRadius: isSchool ? 12 : 4,
      }}>
        {body}
      </div>
    </div>
  )
}
