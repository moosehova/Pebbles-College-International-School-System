import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import api from '../../utils/api';
import {
  Plus, Search, ChevronRight, XCircle, PauseCircle, PlayCircle,
  ArrowDownCircle, DollarSign, RefreshCw, Pencil, X,
} from 'lucide-react';

const STATUS_BADGE = {
  pending_disbursement: 'badge badge-amber',
  active:               'badge badge-green',
  completed:            'badge badge-blue',
  suspended:            'badge badge-gray',
  cancelled:            'badge badge-red',
};

const STATUS_LABELS = {
  pending_disbursement: 'Pending',
  active:               'Active',
  completed:            'Completed',
  suspended:            'Suspended',
  cancelled:            'Cancelled',
};

const ENTRY_BADGE = {
  disbursement: 'badge badge-green',
  repayment:    'badge badge-blue',
  reversal:     'badge badge-amber',
};

const fmtK = (n) =>
  `K ${parseFloat(n || 0).toLocaleString('en-ZM', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ── Modal ─────────────────────────────────────────────────────────────────────

function Modal({ title, onClose, children }) {
  return (
    <div
      className="loans-modal-overlay"
      style={{ position:'fixed', inset:0, zIndex:1000, display:'flex', alignItems:'center', justifyContent:'center', background:'rgba(0,0,0,.4)' }}
      onClick={e => e.target === e.currentTarget && onClose()}
    >
      <div className="loans-modal-card" style={{ background:'var(--card)', borderRadius:12, width:'100%', maxWidth:520, margin:'0 16px', boxShadow:'0 20px 60px rgba(0,0,0,.25)', maxHeight:'90vh', display:'flex', flexDirection:'column' }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', padding:'14px 20px', borderBottom:'1px solid var(--border)', flexShrink:0 }}>
          <h2 style={{ fontWeight:600, fontSize:14, color:'var(--ink)', margin:0 }}>{title}</h2>
          <button className="btn btn-ghost btn-sm btn-icon" onClick={onClose}><X size={16} /></button>
        </div>
        <div style={{ padding:'16px 20px', overflowY:'auto', flex:1 }}>{children}</div>
      </div>
    </div>
  );
}

// ── Form field wrapper ────────────────────────────────────────────────────────

function Field({ label, children }) {
  return (
    <div className="form-group">
      <label className="form-label">{label}</label>
      {children}
    </div>
  );
}

// ── Create / Edit loan form ───────────────────────────────────────────────────

function LoanForm({ staff, initial, onSave, onClose }) {
  const [form, setForm] = useState({
    staff_id:              initial?.staff_id || '',
    loan_type:             initial?.loan_type || 'loan',
    purpose:               initial?.purpose || '',
    principal_amount:      initial?.principal_amount || '',
    installment_amount:    initial?.installment_amount || '',
    repayment_start_year:  initial?.repayment_start_year || new Date().getFullYear(),
    repayment_start_month: initial?.repayment_start_month || new Date().getMonth() + 1,
    authorization_ref:     initial?.authorization_ref || '',
    notes:                 initial?.notes || '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError]   = useState('');

  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));

  const handleSave = async () => {
    if (!form.staff_id || !form.principal_amount || !form.installment_amount) {
      setError('Staff, principal amount and installment are required.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(form);
      onClose();
    } catch (e) {
      setError(e.response?.data?.error || 'Save failed');
      setSaving(false);
    }
  };

  return (
    <>
      {!initial && (
        <Field label="Staff member *">
          <select className="form-control" value={form.staff_id} onChange={set('staff_id')}>
            <option value="">Select staff…</option>
            {staff.map(s => (
              <option key={s.id} value={s.id}>{s.first_name} {s.last_name} — {s.staff_number}</option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Type">
        <select className="form-control" value={form.loan_type} onChange={set('loan_type')}>
          <option value="loan">Staff Loan</option>
          <option value="salary_advance">Salary Advance</option>
        </select>
      </Field>
      <Field label="Purpose / Description">
        <input className="form-control" value={form.purpose} onChange={set('purpose')} placeholder="e.g. School fees, medical…" />
      </Field>
      <div className="form-row">
        <Field label="Principal Amount (K) *">
          <input type="number" className="form-control" value={form.principal_amount} onChange={set('principal_amount')} min="0" step="0.01" />
        </Field>
        <Field label="Monthly Installment (K) *">
          <input type="number" className="form-control" value={form.installment_amount} onChange={set('installment_amount')} min="0" step="0.01" />
        </Field>
      </div>
      <div className="form-row">
        <Field label="Repayment Start Year">
          <input type="number" className="form-control" value={form.repayment_start_year} onChange={set('repayment_start_year')} min="2020" max="2040" />
        </Field>
        <Field label="Repayment Start Month">
          <select className="form-control" value={form.repayment_start_month} onChange={set('repayment_start_month')}>
            {['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].map((m,i) => (
              <option key={i+1} value={i+1}>{m}</option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Authorization Reference">
        <input className="form-control" value={form.authorization_ref} onChange={set('authorization_ref')} placeholder="Board minute, HR ref…" />
      </Field>
      <Field label="Notes">
        <textarea className="form-control" rows={2} value={form.notes} onChange={set('notes')} style={{ resize:'vertical' }} />
      </Field>
      {error && <div className="alert alert-warn" style={{ marginBottom:8 }}>{error}</div>}
      <div style={{ display:'flex', justifyContent:'flex-end', gap:8, marginTop:16 }}>
        <button onClick={onClose} className="btn btn-ghost">Cancel</button>
        <button onClick={handleSave} disabled={saving} className="btn btn-primary">
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </>
  );
}

// ── Action modal (disburse / repay / adjust / cancel) ─────────────────────────

function ActionModal({ title, fields, onConfirm, onClose }) {
  const [form, setForm]     = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError]   = useState('');
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));

  const handleConfirm = async () => {
    setSaving(true);
    setError('');
    try {
      await onConfirm(form);
      onClose();
    } catch (e) {
      setError(e.response?.data?.error || 'Action failed');
      setSaving(false);
    }
  };

  return (
    <Modal title={title} onClose={onClose}>
      {fields.map(f => (
        <Field key={f.key} label={f.label}>
          {f.type === 'textarea' ? (
            <textarea className="form-control" rows={2} value={form[f.key] || ''} onChange={set(f.key)} style={{ resize:'vertical' }} />
          ) : (
            <input type={f.type || 'text'} className="form-control"
              value={form[f.key] !== undefined ? form[f.key] : (f.default || '')} onChange={set(f.key)}
              placeholder={f.placeholder} min={f.min} step={f.step} />
          )}
        </Field>
      ))}
      {error && <div className="alert alert-warn" style={{ marginBottom:8 }}>{error}</div>}
      <div style={{ display:'flex', justifyContent:'flex-end', gap:8, marginTop:16 }}>
        <button onClick={onClose} className="btn btn-ghost">Cancel</button>
        <button onClick={handleConfirm} disabled={saving} className="btn btn-primary">
          {saving ? 'Processing…' : 'Confirm'}
        </button>
      </div>
    </Modal>
  );
}

// ── Loan detail panel ─────────────────────────────────────────────────────────

function LoanDetail({ loanId, onClose, onRefresh }) {
  const [loan, setLoan]       = useState(null);
  const [loading, setLoading] = useState(true);
  const [modal, setModal]     = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.get(`/loans/${loanId}`);
      setLoan(r.data);
    } finally {
      setLoading(false);
    }
  }, [loanId]);

  useEffect(() => { load(); }, [load]);

  const action = async (path, body = {}) => {
    await api.post(`/loans/${loanId}/${path}`, body);
    await load();
    onRefresh();
  };

  if (loading) return (
    <Modal title="Loan Detail" onClose={onClose}>
      <p style={{ color:'var(--muted)', fontSize:13 }}>Loading…</p>
    </Modal>
  );
  if (!loan) return null;

  const { ledger = [], ...l } = loan;

  return (
    <Modal title={`${l.loan_type === 'salary_advance' ? 'Salary Advance' : 'Staff Loan'} — ${l.staff_name || ''}`} onClose={onClose}>
      {/* Summary amounts */}
      <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:10, marginBottom:14 }}>
        {[
          ['Principal',   fmtK(l.principal_amount)],
          ['Outstanding', fmtK(l.outstanding_balance)],
          ['Repaid',      fmtK(l.total_repaid)],
        ].map(([lbl, val]) => (
          <div key={lbl} style={{ background:'var(--surface-alt)', borderRadius:8, padding:'10px 12px', textAlign:'center' }}>
            <p style={{ fontSize:11, color:'var(--muted)', marginBottom:3 }}>{lbl}</p>
            <p style={{ fontSize:13, fontWeight:600, color:'var(--ink)', margin:0 }}>{val}</p>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-2 mb-4">
        <span className={STATUS_BADGE[l.status] || 'badge badge-gray'}>{STATUS_LABELS[l.status] || l.status}</span>
        <span style={{ fontSize:12, color:'var(--muted)' }}>Installment: {fmtK(l.installment_amount)}/month</span>
        {l.purpose && <span style={{ fontSize:12, color:'var(--muted)' }}>· {l.purpose}</span>}
      </div>

      {/* Action buttons */}
      <div style={{ display:'flex', flexWrap:'wrap', gap:8, marginBottom:14 }}>
        {l.status === 'pending_disbursement' && (
          <button onClick={() => setModal('disburse')} className="btn btn-sm" style={{ background:'var(--green)', color:'#fff', border:'none' }}>
            <ArrowDownCircle size={13} /> Disburse
          </button>
        )}
        {l.status === 'active' && (
          <>
            <button onClick={() => setModal('repay')} className="btn btn-sm btn-primary">
              <DollarSign size={13} /> Manual Repayment
            </button>
            <button onClick={() => setModal('adjust')} className="btn btn-sm" style={{ background:'var(--purple)', color:'#fff', border:'none' }}>
              <Pencil size={13} /> Adjust Balance
            </button>
            <button onClick={() => action('suspend')} className="btn btn-sm" style={{ background:'var(--amber)', color:'#fff', border:'none' }}>
              <PauseCircle size={13} /> Suspend
            </button>
          </>
        )}
        {l.status === 'suspended' && (
          <button onClick={() => action('reinstate')} className="btn btn-sm" style={{ background:'var(--green)', color:'#fff', border:'none' }}>
            <PlayCircle size={13} /> Reinstate
          </button>
        )}
        {['pending_disbursement','active','suspended'].includes(l.status) && (
          <button onClick={() => setModal('cancel')} className="btn btn-sm btn-danger">
            <XCircle size={13} /> Cancel
          </button>
        )}
      </div>

      {/* Transaction ledger */}
      <h3 style={{ fontSize:11, fontWeight:600, color:'var(--muted)', textTransform:'uppercase', letterSpacing:'.06em', marginBottom:8 }}>Transaction Ledger</h3>
      <div className="card" style={{ overflow:'hidden' }}>
        <div className="table-wrap loans-table-wrap"><table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Type</th>
              <th style={{ textAlign:'right' }}>Amount</th>
              <th style={{ textAlign:'right' }}>Balance After</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {ledger.length === 0 ? (
              <tr><td colSpan={5} style={{ textAlign:'center', color:'var(--muted)', padding:16 }}>No entries yet</td></tr>
            ) : ledger.map(e => (
              <tr key={e.id}>
                <td>{new Date(e.created_at).toLocaleDateString('en-ZM')}</td>
                <td><span className={ENTRY_BADGE[e.entry_type] || 'badge badge-purple'}>{e.entry_type}</span></td>
                <td style={{ textAlign:'right', fontWeight:500 }}>{fmtK(e.amount)}</td>
                <td style={{ textAlign:'right' }}>{fmtK(e.balance_after)}</td>
                <td style={{ maxWidth:120, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{e.notes || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </div>

      {/* Action sub-modals */}
      {modal === 'disburse' && (
        <ActionModal title="Disburse Loan"
          fields={[
            { key:'disbursed_amount',  label:'Disbursed Amount (K)', type:'number', default:l.principal_amount, min:0, step:'0.01' },
            { key:'disbursement_date', label:'Disbursement Date',    type:'date',   default:new Date().toISOString().slice(0,10) },
            { key:'notes',             label:'Notes',                type:'textarea' },
          ]}
          onConfirm={form => action('disburse', form)}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'repay' && (
        <ActionModal title="Record Manual Repayment"
          fields={[
            { key:'amount', label:'Amount (K)', type:'number', min:0.01, step:'0.01' },
            { key:'notes',  label:'Notes / Reference', type:'textarea' },
          ]}
          onConfirm={form => action('repay', form)}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'adjust' && (
        <ActionModal title="Adjust Outstanding Balance"
          fields={[
            { key:'amount', label:'Signed Amount (K) — negative to reduce', type:'number', step:'0.01', placeholder:'e.g. -500 to reduce by K500' },
            { key:'notes',  label:'Reason (required)', type:'textarea' },
          ]}
          onConfirm={form => action('adjust', form)}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'cancel' && (
        <ActionModal title="Cancel Loan"
          fields={[
            { key:'notes', label:'Reason for cancellation', type:'textarea' },
          ]}
          onConfirm={form => action('cancel', form)}
          onClose={() => setModal(null)}
        />
      )}
    </Modal>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function Loans() {
  const { user } = useAuth();
  const [loans, setLoans]       = useState([]);
  const [staff, setStaff]       = useState([]);
  const [loading, setLoading]   = useState(true);
  const [search, setSearch]     = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterType,   setFilterType]   = useState('');
  const [showCreate,   setShowCreate]   = useState(false);
  const [detailId,     setDetailId]     = useState(null);

  const loadLoans = useCallback(async () => {
    setLoading(true);
    try {
      const params = {};
      if (filterStatus) params.status = filterStatus;
      if (filterType)   params.type   = filterType;
      const r = await api.get('/loans', { params });
      setLoans(r.data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, [filterStatus, filterType]);

  const loadStaff = useCallback(async () => {
    try {
      const r = await api.get('/staff');
      setStaff(r.data || []);
    } catch (_) {}
  }, []);

  useEffect(() => { loadLoans(); }, [loadLoans]);
  useEffect(() => { loadStaff(); }, [loadStaff]);

  const handleCreate = async (form) => {
    await api.post('/loans', form);
    await loadLoans();
  };

  const filtered = loans.filter(l => {
    if (!search) return true;
    const q = search.toLowerCase();
    return (l.staff_name   || '').toLowerCase().includes(q)
        || (l.staff_number || '').toLowerCase().includes(q)
        || (l.purpose      || '').toLowerCase().includes(q);
  });

  const totalOutstanding = loans.filter(l => l.status === 'active')
    .reduce((s, l) => s + parseFloat(l.outstanding_balance || 0), 0);
  const totalDisbursed = loans.filter(l => l.status !== 'cancelled')
    .reduce((s, l) => s + parseFloat(l.disbursed_amount || l.principal_amount || 0), 0);
  const activeCount  = loans.filter(l => l.status === 'active').length;
  const pendingCount = loans.filter(l => l.status === 'pending_disbursement').length;

  return (
    <div>
      {/* Header */}
      <div className="page-header flex items-center justify-between">
        <div>
          <h1 className="page-title">Staff Loans & Advances</h1>
          <p className="page-subtitle">Loans and salary advances with payroll integration</p>
        </div>
        <button onClick={() => setShowCreate(true)} className="btn btn-primary">
          <Plus size={16} /> New Loan
        </button>
      </div>

      {/* Summary cards */}
      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-label">Total Outstanding</div>
          <div className="stat-value" style={{ color:'var(--blue)' }}>{fmtK(totalOutstanding)}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Total Disbursed</div>
          <div className="stat-value">{fmtK(totalDisbursed)}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Active Loans</div>
          <div className="stat-value" style={{ color:'var(--green)' }}>{activeCount}</div>
          <div className="stat-sub">{activeCount} active</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Pending Disbursement</div>
          <div className="stat-value" style={{ color:'var(--amber)' }}>{pendingCount}</div>
          <div className="stat-sub">{pendingCount} to disburse</div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-3 mb-4">
        <div style={{ position:'relative', flex:1, maxWidth:280 }}>
          <Search size={15} style={{ position:'absolute', left:10, top:'50%', transform:'translateY(-50%)', color:'var(--muted)', pointerEvents:'none' }} />
          <input
            className="form-control"
            style={{ paddingLeft:32 }}
            placeholder="Search staff or purpose…"
            value={search} onChange={e => setSearch(e.target.value)}
          />
        </div>
        <select className="form-control" style={{ width:'auto' }}
          value={filterStatus} onChange={e => setFilterStatus(e.target.value)}>
          <option value="">All statuses</option>
          {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select className="form-control" style={{ width:'auto' }}
          value={filterType} onChange={e => setFilterType(e.target.value)}>
          <option value="">All types</option>
          <option value="loan">Staff Loan</option>
          <option value="salary_advance">Salary Advance</option>
        </select>
        <button onClick={loadLoans} className="btn btn-ghost btn-sm btn-icon">
          <RefreshCw size={15} />
        </button>
      </div>

      {/* Table */}
      <div className="card" style={{ overflow:'hidden' }}>
        <div className="table-wrap loans-table-wrap"><table>
          <thead>
            <tr>
              <th>Staff</th>
              <th>Type</th>
              <th>Purpose</th>
              <th style={{ textAlign:'right' }}>Principal</th>
              <th style={{ textAlign:'right' }}>Outstanding</th>
              <th style={{ textAlign:'right' }}>Installment</th>
              <th style={{ textAlign:'center' }}>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={8} className="loading">Loading…</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={8} style={{ textAlign:'center', padding:'32px 16px', color:'var(--muted)' }}>No loans found</td></tr>
            ) : filtered.map(loan => (
              <tr key={loan.id} style={{ cursor:'pointer' }} onClick={() => setDetailId(loan.id)}>
                <td>
                  <div style={{ fontWeight:500 }}>{loan.staff_name || '—'}</div>
                  <div style={{ fontSize:11, color:'var(--muted)' }}>{loan.staff_number}</div>
                </td>
                <td>{loan.loan_type === 'salary_advance' ? 'Salary Advance' : 'Staff Loan'}</td>
                <td style={{ maxWidth:160, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{loan.purpose || '—'}</td>
                <td style={{ textAlign:'right' }}>{fmtK(loan.principal_amount)}</td>
                <td style={{ textAlign:'right', fontWeight:500, color:'var(--blue)' }}>{fmtK(loan.outstanding_balance)}</td>
                <td style={{ textAlign:'right' }}>{fmtK(loan.installment_amount)}</td>
                <td style={{ textAlign:'center' }}>
                  <span className={STATUS_BADGE[loan.status] || 'badge badge-gray'}>{STATUS_LABELS[loan.status] || loan.status}</span>
                </td>
                <td>
                  <ChevronRight size={15} style={{ color:'var(--muted)' }} />
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </div>

      {/* Modals */}
      {showCreate && (
        <Modal title="New Staff Loan / Advance" onClose={() => setShowCreate(false)}>
          <LoanForm staff={staff} onSave={handleCreate} onClose={() => setShowCreate(false)} />
        </Modal>
      )}
      {detailId && (
        <LoanDetail loanId={detailId} onClose={() => setDetailId(null)} onRefresh={loadLoans} />
      )}
    </div>
  );
}
