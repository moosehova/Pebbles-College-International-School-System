import { useState, useEffect } from 'react'
import api from '../../utils/api'
import { CreditCard, Download } from 'lucide-react'

export default function ParentFees() {
  const [family, setFamily] = useState(null)
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)
  const [detail, setDetail] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)

  useEffect(() => {
    api.get('/fees/family').then(r => {
      setFamily(r.data)
      if (r.data.children?.length === 1) fetchDetail(r.data.children[0].student_id)
    }).catch(() => setFamily({ children: [], family_balance: 0 })).finally(() => setLoading(false))
  }, [])

  const fetchDetail = (studentId) => {
    setSelected(studentId)
    setDetailLoading(true)
    api.get(`/fees/student/${studentId}`).then(r => setDetail(r.data)).catch(() => setDetail(null)).finally(() => setDetailLoading(false))
  }

  if (loading) return <div className="loading">Loading...</div>

  const children = family?.children ?? []
  const currentChild = children.find(c => c.student_id === selected)

  return (
    <div className="fade-up">
      <div className="page-header">
        <h1 className="page-title">Fees</h1>
        <p className="page-subtitle">K {parseFloat(family?.family_balance || 0).toLocaleString()} total balance due</p>
      </div>

      {/* Child selector (if multiple children) */}
      {children.length > 1 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
          {children.map(c => (
            <button key={c.student_id} onClick={() => fetchDetail(c.student_id)}
              className={`btn btn-sm ${selected === c.student_id ? 'btn-primary' : 'btn-ghost'}`}>
              {c.first_name}
            </button>
          ))}
        </div>
      )}

      {/* Summary cards */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 16 }}>
        {children.map(c => (
          <div key={c.student_id} className="card" style={{ padding: 14, cursor: 'pointer', border: selected === c.student_id ? '2px solid var(--teal)' : undefined }}
            onClick={() => fetchDetail(c.student_id)}>
            <div style={{ fontWeight: 600, fontSize: 13 }}>{c.first_name} {c.last_name}</div>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 8 }}>{c.grade}</div>
            <div style={{ fontWeight: 700, fontSize: 18, color: parseFloat(c.balance) > 0 ? 'var(--red)' : 'var(--teal)' }}>
              K {parseFloat(c.balance || 0).toLocaleString()}
            </div>
            <div style={{ fontSize: 11, color: 'var(--muted)' }}>balance due</div>
          </div>
        ))}
      </div>

      {/* Detail view */}
      {selected && (
        <div className="card">
          <div className="card-header">
            <span className="card-title">
              {currentChild ? `${currentChild.first_name}'s Invoices` : 'Invoices'}
            </span>
          </div>
          {detailLoading ? (
            <div className="card-body"><p className="text-muted text-sm">Loading...</p></div>
          ) : !detail ? (
            <div className="card-body"><p className="text-muted text-sm">No invoice data available.</p></div>
          ) : (
            <div>
              {(!detail.invoices || detail.invoices.length === 0) ? (
                <div className="card-body"><p className="text-muted text-sm">No invoices yet.</p></div>
              ) : detail.invoices.map(inv => (
                <div key={inv.id} style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{inv.fee_type || 'School Fees'}</div>
                      <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
                        Due: {inv.due_date ? new Date(inv.due_date).toLocaleDateString() : '—'}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontWeight: 700 }}>K {parseFloat(inv.amount_due).toLocaleString()}</div>
                      <span className={`badge ${inv.status === 'paid' ? 'badge-green' : inv.status === 'partial' ? 'badge-amber' : 'badge-red'}`}
                        style={{ textTransform: 'capitalize' }}>{inv.status}</span>
                    </div>
                  </div>
                  {parseFloat(inv.amount_paid || 0) > 0 && (
                    <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>
                      Paid: K {parseFloat(inv.amount_paid).toLocaleString()} · Outstanding: K {parseFloat(inv.amount_due - inv.amount_paid).toLocaleString()}
                    </div>
                  )}
                </div>
              ))}

              {/* Payments */}
              {detail.payments?.length > 0 && (
                <>
                  <div style={{ padding: '10px 16px 6px', borderTop: '1px solid var(--border)' }}>
                    <div className="card-title">Payment History</div>
                  </div>
                  {detail.payments.map(p => (
                    <div key={p.id} style={{ padding: '10px 16px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 500 }}>{p.payment_method || 'Payment'}</div>
                        <div style={{ fontSize: 11, color: 'var(--muted)' }}>{new Date(p.payment_date).toLocaleDateString()}</div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontWeight: 700, color: 'var(--teal)' }}>K {parseFloat(p.amount).toLocaleString()}</span>
                        {p.receipt_number && (
                          <a href={`/api/fees/payments/${p.id}/receipt`} target="_blank" rel="noreferrer"
                            style={{ color: 'var(--muted)', display: 'flex', alignItems: 'center' }} title="Download receipt">
                            <Download size={14} strokeWidth={2} />
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {children.length === 0 && (
        <div className="empty">
          <CreditCard size={32} strokeWidth={1.5} style={{ marginBottom: 10 }} />
          <div className="empty-title">No children linked</div>
          <p>Contact the school office to link your children to your account.</p>
        </div>
      )}
    </div>
  )
}
