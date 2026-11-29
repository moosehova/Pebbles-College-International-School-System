import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Inbox, MessageCircle, Mail, RefreshCw, Send, CheckCircle2, Clock3,
  UserRound, Phone, ChevronRight, ArrowLeft, Paperclip, FileText, Download,
  X, Image as ImageIcon
} from 'lucide-react'
import api from '../../utils/api'

const STATUS_LABEL = { new: 'New', in_progress: 'In progress', resolved: 'Resolved' }
const timeLabel = value => value ? new Date(value).toLocaleString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
}) : ''
const MAX_CHAT_FILE_SIZE = 8 * 1024 * 1024
const CHAT_FILE_ACCEPT = '.jpg,.jpeg,.png,.webp,.gif,.pdf,image/jpeg,image/png,image/webp,image/gif,application/pdf'

export default function WebsiteInbox() {
  const [tab, setTab] = useState('enquiries')
  const [enquiries, setEnquiries] = useState([])
  const [chats, setChats] = useState([])
  const [selected, setSelected] = useState(null)
  const [messages, setMessages] = useState([])
  const [reply, setReply] = useState('')
  const [pendingFile, setPendingFile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const fileInputRef = useRef(null)
  const messageEndRef = useRef(null)

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setError('')
    try {
      const noCache = { params: { _ts: Date.now() }, headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' } }
      const [e, c] = await Promise.all([
        api.get('/website-inbox/enquiries', noCache),
        api.get('/website-inbox/chats', noCache),
      ])
      setEnquiries(e.data)
      setChats(c.data)
    } catch (err) {
      if (!quiet) setError(err.response?.data?.error || 'Could not load the website inbox.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
    const timer = window.setInterval(() => load(true), 10000)
    return () => window.clearInterval(timer)
  }, [load])

  useEffect(() => {
    setSelected(null)
    setMessages([])
    setReply('')
    setPendingFile(null)
    setError('')
  }, [tab])

  useEffect(() => {
    const focused = tab === 'chats' && !!selected
    document.body.classList.toggle('website-inbox-chat-focused', focused)
    return () => document.body.classList.remove('website-inbox-chat-focused')
  }, [tab, selected?.id])

  const refreshThread = useCallback(async (chatId, quiet = true) => {
    try {
      const { data } = await api.get(
        '/website-inbox/chats/' + chatId + '/messages',
        { params: { _ts: Date.now() }, headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' } }
      )
      setMessages(data.messages || [])
      if (data.messages?.length) setNotice('')
    } catch (err) {
      if (!quiet) setError(err.response?.data?.error || 'Could not refresh this conversation.')
    }
  }, [])

  useEffect(() => {
    if (tab !== 'chats' || !selected?.id || selected.status === 'closed') return undefined
    let cancelled = false
    let running = false
    const tick = async () => {
      if (cancelled || running || document.visibilityState === 'hidden') return
      running = true
      await refreshThread(selected.id, true)
      if (!cancelled) await load(true)
      running = false
    }
    tick()
    const timer = window.setInterval(tick, 2500)
    const onVisible = () => { if (document.visibilityState === 'visible') tick() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      running = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [tab, selected?.id, selected?.status, refreshThread, load])

  useEffect(() => {
    messageEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length])

  const openChat = useCallback(async chat => {
    setSelected(chat)
    setReply('')
    setPendingFile(null)
    setError('')
    setMessages([])
    await refreshThread(chat.id, false)
    await load(true)
  }, [refreshThread, load])

  const updateEnquiry = async status => {
    if (!selected) return
    try {
      await api.patch('/website-inbox/enquiries/' + selected.id, { status })
      setSelected({ ...selected, status })
      await load()
    } catch (err) {
      setError(err.response?.data?.error || 'Could not update enquiry.')
    }
  }

  const selectFile = file => {
    if (!file) return
    if (file.size > MAX_CHAT_FILE_SIZE) {
      setError('Files must be 8 MB or smaller.')
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf']
    if (!allowed.includes(file.type)) {
      setError('Please choose a JPG, PNG, WEBP, GIF or PDF file.')
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }
    setError('')
    setPendingFile(file)
  }

  const sendReply = async event => {
    event.preventDefault()
    if (!selected || (!reply.trim() && !pendingFile) || sending || selected.status === 'closed') return
    setSending(true)
    setError('')
    setNotice('')
    try {
      if (pendingFile) {
        const form = new FormData()
        if (reply.trim()) form.append('body', reply.trim())
        form.append('file', pendingFile)
        await api.post('/website-inbox/chats/' + selected.id + '/attachments', form, {
          headers: { 'Content-Type': 'multipart/form-data' }
        })
      } else {
        await api.post('/website-inbox/chats/' + selected.id + '/replies', { body: reply.trim() })
      }
      setReply('')
      setPendingFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      await refreshThread(selected.id, false)
      await load(true)
      setNotice('Message sent.')
    } catch (err) {
      setError(err.response?.data?.error || 'Could not send your message.')
    } finally {
      setSending(false)
    }
  }

  const downloadAttachment = async message => {
    if (!message.attachment_url) return
    try {
      const { data } = await api.get(message.attachment_url, {
        responseType: 'blob',
        params: { _ts: Date.now() },
        headers: { 'Cache-Control': 'no-cache' }
      })
      const url = URL.createObjectURL(data)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = message.attachment_name || 'chat-attachment'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 30000)
    } catch (err) {
      setError(err.response?.data?.error || 'Could not download this attachment.')
    }
  }

  const setChatStatus = async status => {
    if (!selected) return
    try {
      await api.patch('/website-inbox/chats/' + selected.id + '/status', { status })
      setSelected({ ...selected, status })
      await load(true)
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
  const focusedChat = tab === 'chats' && !!selected

  return (
    <div className={`page website-inbox-page${focusedChat ? ' has-selected-chat' : ''}`}>
      <div className="page-header website-inbox-page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <h1 className="page-title">Website Inbox</h1>
          <p className="page-subtitle">Manage enquiries and live conversations from pebbleseducation.com.au</p>
        </div>
        <button className="btn btn-secondary" onClick={() => load()}><RefreshCw size={15}/> Refresh</button>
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

      <div className="website-inbox-tabs" style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
        <button className={'btn ' + (tab === 'enquiries' ? 'btn-primary' : 'btn-secondary')} onClick={() => setTab('enquiries')}><Mail size={15}/> Enquiries ({enquiries.length})</button>
        <button className={'btn ' + (tab === 'chats' ? 'btn-primary' : 'btn-secondary')} onClick={() => setTab('chats')}><MessageCircle size={15}/> Live chat ({chats.length})</button>
      </div>

      {error && <div className="alert alert-error website-inbox-alert" style={{ marginBottom: 14 }}>{error}</div>}
      {notice && <div className="alert alert-success website-inbox-alert" style={{ marginBottom: 14 }}>{notice}</div>}

      <div className="website-inbox-layout" style={{ display: 'grid', gridTemplateColumns: selected ? 'minmax(270px,340px) minmax(0,1fr)' : 'minmax(0,1fr)', gap: 14, alignItems: 'start' }}>
        <section className={`website-inbox-list card${selected ? ' mobile-list-hidden' : ''}`} style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '15px 17px', borderBottom: '1px solid var(--border)' }}>
            <div style={{ fontWeight: 750 }}>{title}</div>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>{subtitle}</div>
          </div>
          {loading ? <div style={{ padding: 30, textAlign: 'center', color: 'var(--muted)' }}>Loading inbox…</div>
            : list.length === 0 ? <div style={{ padding: 32, textAlign: 'center', color: 'var(--muted)' }}>
                <Inbox size={25} style={{ margin: '0 auto 8px' }}/><div>No {tab === 'enquiries' ? 'website enquiries' : 'live chats'} yet.</div>
              </div>
            : <div className="website-inbox-list-scroll" style={{ maxHeight: 'calc(100vh - 340px)', overflow: 'auto' }}>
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
                  <div style={{ color: 'var(--muted)', fontSize: 11, marginTop: 5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{preview || (tab === 'chats' ? 'Attachment' : '')}</div>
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
          <section className="website-inbox-detail website-inbox-chat-detail card">
            <div className="website-inbox-chat-header">
              <div className="website-inbox-chat-identity">
                <button className="website-inbox-mobile-back btn btn-ghost" onClick={() => setSelected(null)}><ArrowLeft size={15}/> Back to inbox</button>
                <strong>{selected.visitor_name}</strong>
                <span>{selected.visitor_email}</span>
              </div>
              <div className="website-inbox-chat-actions">
                <button className="btn btn-secondary" onClick={() => setChatStatus(selected.status === 'open' ? 'closed' : 'open')}>{selected.status === 'open' ? 'Close chat' : 'Reopen chat'}</button>
                <button className="btn btn-ghost website-inbox-close-chat" onClick={() => setSelected(null)} aria-label="Close conversation view"><X size={17}/></button>
              </div>
            </div>
            <div className="website-inbox-chat-messages" aria-live="polite">
              {messages.map(message => (
                <div key={message.id} className={'website-inbox-message ' + (message.sender_type === 'staff' ? 'from-staff' : 'from-visitor')}>
                  <div className="website-inbox-message-meta">{message.sender_name} · {timeLabel(message.created_at)}</div>
                  {message.body && <div className="website-inbox-message-body">{message.body}</div>}
                  {message.attachment_url && (
                    <button type="button" className="website-inbox-attachment" onClick={() => downloadAttachment(message)}>
                      <FileText size={18}/>
                      <span><strong>{message.attachment_name || 'Attachment'}</strong><small>{message.attachment_type || 'File'}{message.attachment_size ? ' · ' + (message.attachment_size / 1024 / 1024).toFixed(1) + ' MB' : ''}</small></span>
                      <Download size={16}/>
                    </button>
                  )}
                </div>
              ))}
              <div ref={messageEndRef}/>
            </div>
            {selected.status !== 'closed' ? (
              <form className="website-inbox-chat-form" onSubmit={sendReply}>
                {pendingFile && (
                  <div className="website-inbox-pending-file">
                    <Paperclip size={15}/>
                    <span>{pendingFile.name}</span>
                    <button type="button" onClick={() => { setPendingFile(null); if (fileInputRef.current) fileInputRef.current.value = '' }} aria-label="Remove attachment"><X size={15}/></button>
                  </div>
                )}
                <div className="website-inbox-compose-row">
                  <input ref={fileInputRef} type="file" accept={CHAT_FILE_ACCEPT} hidden onChange={e => selectFile(e.target.files?.[0])}/>
                  <button type="button" className="website-inbox-attach-button" onClick={() => fileInputRef.current?.click()} disabled={sending} aria-label="Attach file"><Paperclip size={20}/></button>
                  <textarea value={reply} onChange={e => setReply(e.target.value)} rows={2} placeholder="Write a reply…" disabled={sending}/>
                  <button className="btn btn-primary website-inbox-send-button" type="submit" disabled={sending || (!reply.trim() && !pendingFile)}>{sending ? 'Sending…' : <><Send size={16}/><span>Send</span></>}</button>
                </div>
                <div className="website-inbox-upload-help">Attach JPG, PNG, WEBP, GIF or PDF · Maximum 8 MB</div>
              </form>
            ) : (
              <div className="website-inbox-closed-notice">This conversation is closed. Reopen it to reply or attach a file.</div>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
