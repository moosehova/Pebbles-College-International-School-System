import { useCallback, useEffect, useState } from 'react'
import { Inbox, MessageCircle, Mail, RefreshCw, Send, CheckCircle2, Clock3, UserRound, Phone, ChevronRight, ArrowLeft } from 'lucide-react'
import api from '../../utils/api'

const STATUS_LABEL = { new: 'New', in_progress: 'In progress', resolved: 'Resolved' }
const timeLabel = value => value ? new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''

export default function WebsiteInbox() {
  const [tab, setTab] = useState('enquiries')
  const [enquiries, setEnquiries] = useState([])
  const [chats, setChats] = useState([])
  const [selected, setSelected] = useState(null)
  const [messages, setMessages] = useState([])
  const [reply, setReply] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const [e, c] = await Promise.all([
        api.get('/website-inbox/enquiries'),
        api.get('/website-inbox/chats'),
      ])
      setEnquiries(e.data)
      setChats(c.data)
    } catch (err) {
      setError(err.response?.data?.error || 'Could not load the website inbox.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
    const timer = window.setInterval(load, 20000)
    return () => window.clearInterval(timer)
  }, [load])

  useEffect(() => {
    setSelected(null)
    setMessages([])
    setReply('')
  }, [tab])

  useEffect(() => {
    if (tab !== 'chats' || !selected?.id || selected.status === 'closed') return undefined
    let cancelled = false
    const refreshThread = async () => {
      try {
        const { data } = await api.get('/website-inbox/chats/' + selected.id + '/messages')
        if (!cancelled) setMessages(data.messages || [])
      } catch (err) {
        if (!cancelled) setError(err.response?.data?.error || 'Could not refresh the live chat.')
      }
    }
    const timer = window.setInterval(refreshThread, 5000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [tab, selected?.id, selected?.status])

  const openChat = useCallback(async chat => {
    setSelected(chat)
    setReply('')
    try {
      const { data } = await api.get('/website-inbox/chats/' + chat.id + '/messages')
      setMessages(data.messages || [])
      await load()
    } catch (err) {
      setError(err.response?.data?.error || 'Could not open this conversation.')
    }
  }, [load])

  const updateEnquiry = async (status) => {
    if (!selected) return
    try {
      await api.patch('/website-inbox/enquiries/' + selected.id, { status })
      setSelected({ ...selected, status })
      await load()
    } catch (err) {
      setError(err.response?.data?.error || 'Could not update enquiry.')
    }
  }

  const sendReply = async event => {
    event.preventDefault()
    if (!selected || !reply.trim()) return
    setSending(true)
    try {
      const { data } = await api.post('/website-inbox/chats/' + selected.id + '/replies', { body: reply.trim() })
      setMessages(current => [...current, data])
      setReply('')
      await load()
    } catch (err) {
      setError(err.response?.data?.error || 'Could not send your reply.')
    } finally {
      setSending(false)
    }
  }

  const setChatStatus = async status => {
    if (!selected) return
    try {
      await api.patch('/website-inbox/chats/' + selected.id + '/status', { status })
      setSelected({ ...selected, status })
      await load()
    } catch (err) {
      setError(err.response?.data?.error || 'Could not update chat status.')
    }
  }

  const list = tab === 'enquiries' ? enquiries : chats
  const unread = chats.reduce((sum, item) => sum + Number(item.unread || 0), 0)
  const title = tab === 'enquiries' ? 'Website enquiries' : 'Live chat'
  const subtitle = tab === 'enquiries'
    ? 'Messages submitted through the public Pebbles College website.'
    : 'Conversations started by visitors on the public website.'

  return (
    <div className="page">
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <h1 className="page-title">Website Inbox</h1>
          <p className="page-subtitle">Manage enquiries and live conversations from pebbleseducation.com.au</p>
        </div>
        <button className="btn btn-secondary" onClick={load}><RefreshCw size={15}/> Refresh</button>
      </div>

      <div className="website-inbox-stats" style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 12, marginBottom: 18 }}>
        <div className="card" style={{ padding: 16 }}>
          <div style={{ color: 'var(--muted)', fontSize: 12 }}>New enquiries</div>
          <div style={{ fontSize: 25, fontWeight: 800, color: 'var(--ink)' }}>{enquiries.filter(e => e.status === 'new').length}</div>
        </div>
        <div className="card" style={{ padding: 16 }}>
          <div style={{ color: 'var(--muted)', fontSize: 12 }}>Open live chats</div>
          <div style={{ fontSize: 25, fontWeight: 800, color: 'var(--ink)' }}>{chats.filter(c => c.status === 'open').length}</div>
        </div>
        <div className="card" style={{ padding: 16 }}>
          <div style={{ color: 'var(--muted)', fontSize: 12 }}>Unread visitor messages</div>
          <div style={{ fontSize: 25, fontWeight: 800, color: 'var(--ink)' }}>{unread}</div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
        <button className={'btn ' + (tab === 'enquiries' ? 'btn-primary' : 'btn-secondary')} onClick={() => setTab('enquiries')}><Mail size={15}/> Enquiries ({enquiries.length})</button>
        <button className={'btn ' + (tab === 'chats' ? 'btn-primary' : 'btn-secondary')} onClick={() => setTab('chats')}><MessageCircle size={15}/> Live chat ({chats.length})</button>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}

      <div className="website-inbox-layout" style={{ display: 'grid', gridTemplateColumns: selected ? 'minmax(270px,340px) minmax(0,1fr)' : 'minmax(0,1fr)', gap: 14, alignItems: 'start' }}>
        <section className={`website-inbox-list card ${selected ? 'mobile-list-hidden' : ''}`} style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '15px 17px', borderBottom: '1px solid var(--border)' }}>
            <div style={{ fontWeight: 750 }}>{title}</div>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>{subtitle}</div>
          </div>
          {loading ? <div style={{ padding: 30, textAlign: 'center', color: 'var(--muted)' }}>Loading inbox…</div>
            : list.length === 0 ? <div style={{ padding: 32, textAlign: 'center', color: 'var(--muted)' }}>
                <Inbox size={25} style={{ margin: '0 auto 8px' }}/><div>No {tab === 'enquiries' ? 'website enquiries' : 'live chats'} yet.</div>
              </div>
            : <div style={{ maxHeight: 'calc(100vh - 340px)', overflow: 'auto' }}>
              {list.map(item => {
                const active = selected?.id === item.id
                const name = tab === 'enquiries' ? item.full_name : item.visitor_name
                const preview = tab === 'enquiries' ? item.message : item.last_message
                return <button key={item.id} className="website-inbox-item" onClick={() => tab === 'enquiries' ? setSelected(item) : openChat(item)}
                  style={{ width: '100%', display: 'block', textAlign: 'left', padding: '13px 16px', border: 0, borderBottom: '1px solid var(--border)', background: active ? 'var(--surface-2)' : 'transparent', cursor: 'pointer' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <strong style={{ color: 'var(--ink)', fontSize: 13 }}>{name}</strong>
                    <span style={{ color: 'var(--muted)', fontSize: 10, whiteSpace: 'nowrap' }}>{timeLabel(tab === 'enquiries' ? item.created_at : item.last_message_at)}</span>
                  </div>
                  <div style={{ color: 'var(--muted)', fontSize: 11, marginTop: 3 }}>{tab === 'enquiries' ? item.topic : item.visitor_email}</div>
                  <div style={{ color: 'var(--muted)', fontSize: 11, marginTop: 5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{preview}</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 7 }}>
                    <span className="badge">{tab === 'enquiries' ? (STATUS_LABEL[item.status] || item.status) : item.status}</span>
                    {tab === 'chats' && Number(item.unread) > 0 && <span className="badge badge-blue">{item.unread} new</span>}
                  </div>
                  <span className="website-inbox-open-hint">Open {tab === 'enquiries' ? 'enquiry' : 'conversation'} <ChevronRight size={14}/></span>
                </button>
              })}
            </div>}
        </section>

        {selected && tab === 'enquiries' && (
          <section className="website-inbox-detail card" style={{ padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: 18, borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', gap: 14 }}>
              <div><button className="website-inbox-mobile-back btn btn-ghost" onClick={() => setSelected(null)}><ArrowLeft size={15}/> Back to inbox</button><div style={{ fontWeight: 800, fontSize: 16 }}>{selected.topic}</div><div style={{ color: 'var(--muted)', fontSize: 11, marginTop: 4 }}>Received {timeLabel(selected.created_at)}</div></div>
              <button className="btn btn-ghost" onClick={() => setSelected(null)}>Close</button>
            </div>
            <div style={{ padding: 20 }}>
              <div style={{ display: 'grid', gap: 8, fontSize: 13, marginBottom: 18 }}>
                <div><UserRound size={14} style={{ verticalAlign: 'middle', marginRight: 7 }}/>{selected.full_name}</div>
                <div><Mail size={14} style={{ verticalAlign: 'middle', marginRight: 7 }}/><a href={'mailto:' + selected.email}>{selected.email}</a></div>
                {selected.phone && <div><Phone size={14} style={{ verticalAlign: 'middle', marginRight: 7 }}/><a href={'tel:' + selected.phone}>{selected.phone}</a></div>}
              </div>
              <div style={{ background: 'var(--surface-2)', padding: 16, borderRadius: 10, whiteSpace: 'pre-wrap', lineHeight: 1.6, fontSize: 13 }}>{selected.message}</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 18 }}>
                <button className="btn btn-secondary" onClick={() => updateEnquiry('new')}>Mark new</button>
                <button className="btn btn-primary" onClick={() => updateEnquiry('in_progress')}><Clock3 size={14}/> In progress</button>
                <button className="btn btn-secondary" onClick={() => updateEnquiry('resolved')}><CheckCircle2 size={14}/> Resolve</button>
                <a className="btn btn-secondary" href={'mailto:' + selected.email + '?subject=' + encodeURIComponent('Re: ' + selected.topic)}><Mail size={14}/> Reply by email</a>
              </div>
            </div>
          </section>
        )}

        {selected && tab === 'chats' && (
          <section className="website-inbox-detail website-inbox-chat-detail card" style={{ padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 520 }}>
            <div style={{ padding: 16, borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
              <div><button className="website-inbox-mobile-back btn btn-ghost" onClick={() => setSelected(null)}><ArrowLeft size={15}/> Back to inbox</button><strong>{selected.visitor_name}</strong><div style={{ color: 'var(--muted)', fontSize: 11, marginTop: 3 }}>{selected.visitor_email}</div></div>
              <div style={{ display: 'flex', gap: 7 }}>
                <button className="btn btn-secondary" onClick={() => setChatStatus(selected.status === 'open' ? 'closed' : 'open')}>{selected.status === 'open' ? 'Close chat' : 'Reopen chat'}</button>
                <button className="btn btn-ghost" onClick={() => setSelected(null)}>×</button>
              </div>
            </div>
            <div className="website-inbox-chat-messages" style={{ flex: 1, overflowY: 'auto', padding: 18, display: 'flex', flexDirection: 'column', gap: 12, maxHeight: 'calc(100vh - 430px)' }}>
              {messages.map(message => <div key={message.id} style={{ alignSelf: message.sender_type === 'staff' ? 'flex-end' : 'flex-start', maxWidth: '82%' }}>
                <div style={{ fontSize: 10, color: 'var(--muted)', marginBottom: 4 }}>{message.sender_name} · {timeLabel(message.created_at)}</div>
                <div style={{ padding: '10px 13px', borderRadius: 12, background: message.sender_type === 'staff' ? 'var(--accent)' : 'var(--surface-2)', color: message.sender_type === 'staff' ? '#fff' : 'var(--ink)', whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.5 }}>{message.body}</div>
              </div>)}
            </div>
            <form className="website-inbox-chat-form" onSubmit={sendReply} style={{ display: 'flex', gap: 8, padding: 14, borderTop: '1px solid var(--border)' }}>
              <textarea value={reply} onChange={e => setReply(e.target.value)} rows={2} placeholder={selected.status === 'closed' ? 'Reopen this chat to reply.' : 'Write a reply…'} disabled={selected.status === 'closed'} style={{ flex: 1, resize: 'vertical', border: '1px solid var(--border)', borderRadius: 8, padding: 10, background: 'var(--surface)', color: 'var(--ink)' }}/>
              <button className="btn btn-primary" type="submit" disabled={sending || selected.status === 'closed' || !reply.trim()}><Send size={14}/>{sending ? 'Sending…' : 'Send'}</button>
            </form>
          </section>
        )}
      </div>
    </div>
  )
}
