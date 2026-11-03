import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import api from '../../utils/api';
import {
  Plus, Search, ChevronDown, ChevronRight, Eye, CheckCircle,
  XCircle, PauseCircle, PlayCircle, ArrowDownCircle, DollarSign,
  AlertTriangle, RefreshCw, Pencil,
} from 'lucide-react';

const STATUS_COLORS = {
  pending_disbursement: 'bg-yellow-100 text-yellow-800',
  active:               'bg-green-100 text-green-800',
  completed:            'bg-blue-100 text-blue-800',
  suspended:            'bg-orange-100 text-orange-800',
  cancelled:            'bg-red-100 text-red-800',
};

const STATUS_LABELS = {
  pending_disbursement: 'Pending',
  active:               'Active',
  completed:            'Completed',
  suspended:            'Suspended',
  cancelled:            'Cancelled',
};

const fmtK = (n) =>
  `K ${parseFloat(n || 0).toLocaleString('en-ZM', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ── Modal helpers ─────────────────────────────────────────────────────────────

function Modal({ title, onClose, children }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg mx-4 max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b">
          <h2 className="text-base font-semibold text-gray-900">{title}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl leading-none">×</button>
        </div>
        <div className="overflow-y-auto px-6 py-4 flex-1">{children}</div>
      </div>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <div className="mb-4">
      <label className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
      {children}
    </div>
  );
}

const inputCls = 'w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';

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
          <select className={inputCls} value={form.staff_id} onChange={set('staff_id')}>
            <option value="">Select staff…</option>
            {staff.map(s => (
              <option key={s.id} value={s.id}>{s.first_name} {s.last_name} — {s.staff_number}</option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Type">
        <select className={inputCls} value={form.loan_type} onChange={set('loan_type')}>
          <option value="loan">Staff Loan</option>
          <option value="salary_advance">Salary Advance</option>
        </select>
      </Field>
      <Field label="Purpose / Description">
        <input className={inputCls} value={form.purpose} onChange={set('purpose')} placeholder="e.g. School fees, medical…" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Principal Amount (K) *">
          <input type="number" className={inputCls} value={form.principal_amount} onChange={set('principal_amount')} min="0" step="0.01" />
        </Field>
        <Field label="Monthly Installment (K) *">
          <input type="number" className={inputCls} value={form.installment_amount} onChange={set('installment_amount')} min="0" step="0.01" />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Repayment Start Year">
          <input type="number" className={inputCls} value={form.repayment_start_year} onChange={set('repayment_start_year')} min="2020" max="2040" />
        </Field>
        <Field label="Repayment Start Month">
          <select className={inputCls} value={form.repayment_start_month} onChange={set('repayment_start_month')}>
            {['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].map((m,i) => (
              <option key={i+1} value={i+1}>{m}</option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Authorization Reference">
        <input className={inputCls} value={form.authorization_ref} onChange={set('authorization_ref')} placeholder="Board minute, HR ref…" />
      </Field>
      <Field label="Notes">
        <textarea className={inputCls} rows={2} value={form.notes} onChange={set('notes')} />
      </Field>
      {error && <p className="text-red-600 text-sm mb-2">{error}</p>}
      <div className="flex justify-end gap-2 mt-4">
        <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
        <button onClick={handleSave} disabled={saving}
          className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50">
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </>
  );
}

// ── Action modal (disburse / repay / adjust) ──────────────────────────────────

function ActionModal({ title, loan, fields, onConfirm, onClose }) {
  const [form, setForm]   = useState({});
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
            <textarea className={inputCls} rows={2} value={form[f.key] || ''} onChange={set(f.key)} />
          ) : (
            <input type={f.type || 'text'} className={inputCls}
              value={form[f.key] || f.default || ''} onChange={set(f.key)}
              placeholder={f.placeholder} min={f.min} step={f.step} />
          )}
        </Field>
      ))}
      {error && <p className="text-red-600 text-sm mb-2">{error}</p>}
      <div className="flex justify-end gap-2 mt-4">
        <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
        <button onClick={handleConfirm} disabled={saving}
          className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50">
          {saving ? 'Processing…' : 'Confirm'}
        </button>
      </div>
    </Modal>
  );
}

// ── Loan detail panel ─────────────────────────────────────────────────────────

function LoanDetail({ loanId, onClose, onRefresh }) {
  const [loan, setLoan]   = useState(null);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(null);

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
      <p className="text-gray-500 text-sm">Loading…</p>
    </Modal>
  );
  if (!loan) return null;

  const l = loan.loan;
  const ledger = loan.ledger || [];

  return (
    <Modal title={`${l.loan_type === 'salary_advance' ? 'Salary Advance' : 'Staff Loan'} — ${l.staff_name || ''}`} onClose={onClose}>
      {/* Status + amounts */}
      <div className="grid grid-cols-3 gap-3 mb-4">
        {[
          ['Principal', fmtK(l.principal_amount)],
          ['Outstanding', fmtK(l.outstanding_balance)],
          ['Repaid', fmtK(l.total_repaid)],
        ].map(([lbl, val]) => (
          <div key={lbl} className="bg-gray-50 rounded-lg p-3 text-center">
            <p className="text-xs text-gray-500 mb-0.5">{lbl}</p>
            <p className="text-sm font-semibold text-gray-900">{val}</p>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-2 mb-4">
        <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${STATUS_COLORS[l.status]}`}>
          {STATUS_LABELS[l.status]}
        </span>
        <span className="text-xs text-gray-500">Installment: {fmtK(l.installment_amount)}/month</span>
        {l.purpose && <span className="text-xs text-gray-500">· {l.purpose}</span>}
      </div>

      {/* Action buttons */}
      <div className="flex flex-wrap gap-2 mb-4">
        {l.status === 'pending_disbursement' && (
          <button onClick={() => setModal('disburse')}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-green-600 text-white rounded-lg hover:bg-green-700">
            <ArrowDownCircle size={13} /> Disburse
          </button>
        )}
        {l.status === 'active' && (
          <>
            <button onClick={() => setModal('repay')}
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700">
              <DollarSign size={13} /> Manual Repayment
            </button>
            <button onClick={() => setModal('adjust')}
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-purple-600 text-white rounded-lg hover:bg-purple-700">
              <Pencil size={13} /> Adjust Balance
            </button>
            <button onClick={() => action('suspend')}
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-orange-500 text-white rounded-lg hover:bg-orange-600">
              <PauseCircle size={13} /> Suspend
            </button>
          </>
        )}
        {l.status === 'suspended' && (
          <button onClick={() => action('reinstate')}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-green-600 text-white rounded-lg hover:bg-green-700">
            <PlayCircle size={13} /> Reinstate
          </button>
        )}
        {['pending_disbursement','active','suspended'].includes(l.status) && (
          <button onClick={() => setModal('cancel')}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-red-100 text-red-700 rounded-lg hover:bg-red-200">
            <XCircle size={13} /> Cancel
          </button>
        )}
      </div>

      {/* Ledger */}
      <h3 className="text-xs font-semibold text-gray-500 uppercase mb-2">Transaction Ledger</h3>
      <div className="border rounded-lg overflow-hidden">
        <table className="w-full text-xs">
          <thead className="bg-gray-50 text-gray-500">
            <tr>
              <th className="text-left px-3 py-2">Date</th>
              <th className="text-left px-3 py-2">Type</th>
              <th className="text-right px-3 py-2">Amount</th>
              <th className="text-right px-3 py-2">Balance After</th>
              <th className="text-left px-3 py-2">Notes</th>
            </tr>
          </thead>
          <tbody>
            {ledger.length === 0 ? (
              <tr><td colSpan={5} className="px-3 py-4 text-center text-gray-400">No entries yet</td></tr>
            ) : ledger.map((e, i) => (
              <tr key={e.id} className={i % 2 === 0 ? 'bg-white' : 'bg-gray-50'}>
                <td className="px-3 py-2 text-gray-600">{new Date(e.created_at).toLocaleDateString('en-ZM')}</td>
                <td className="px-3 py-2">
                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                    e.entry_type === 'disbursement' ? 'bg-green-100 text-green-800' :
                    e.entry_type === 'repayment'    ? 'bg-blue-100 text-blue-800' :
                    e.entry_type === 'reversal'     ? 'bg-orange-100 text-orange-800' :
                    'bg-purple-100 text-purple-800'
                  }`}>{e.entry_type}</span>
                </td>
                <td className="px-3 py-2 text-right font-medium">{fmtK(e.amount)}</td>
                <td className="px-3 py-2 text-right text-gray-700">{fmtK(e.balance_after)}</td>
                <td className="px-3 py-2 text-gray-500 truncate max-w-[120px]">{e.notes || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Action modals */}
      {modal === 'disburse' && (
        <ActionModal title="Disburse Loan" loan={l}
          fields={[
            { key: 'disbursed_amount', label: 'Disbursed Amount (K)', type: 'number', default: l.principal_amount, min: 0, step: '0.01' },
            { key: 'disbursement_date', label: 'Disbursement Date', type: 'date', default: new Date().toISOString().slice(0,10) },
            { key: 'notes', label: 'Notes', type: 'textarea' },
          ]}
          onConfirm={(form) => action('disburse', form)}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'repay' && (
        <ActionModal title="Record Manual Repayment" loan={l}
          fields={[
            { key: 'amount', label: 'Amount (K)', type: 'number', min: 0.01, step: '0.01' },
            { key: 'notes', label: 'Notes / Reference', type: 'textarea' },
          ]}
          onConfirm={(form) => action('repay', form)}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'adjust' && (
        <ActionModal title="Adjust Outstanding Balance" loan={l}
          fields={[
            { key: 'amount', label: 'Signed Amount (K) — negative to reduce', type: 'number', step: '0.01', placeholder: 'e.g. -500 to reduce by K500' },
            { key: 'notes', label: 'Reason (required)', type: 'textarea' },
          ]}
          onConfirm={(form) => action('adjust', form)}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'cancel' && (
        <ActionModal title="Cancel Loan" loan={l}
          fields={[
            { key: 'notes', label: 'Reason for cancellation', type: 'textarea' },
          ]}
          onConfirm={(form) => action('cancel', form)}
          onClose={() => setModal(null)}
        />
      )}
    </Modal>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function Loans() {
  const { user } = useAuth();
  const [loans, setLoans]   = useState([]);
  const [staff, setStaff]   = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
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
    return (l.staff_name || '').toLowerCase().includes(q)
        || (l.staff_number || '').toLowerCase().includes(q)
        || (l.purpose || '').toLowerCase().includes(q);
  });

  // Summary stats
  const totalOutstanding = loans.filter(l=>l.status==='active')
    .reduce((s,l)=>s+parseFloat(l.outstanding_balance||0),0);
  const totalDisbursed = loans.filter(l=>l.status!=='cancelled')
    .reduce((s,l)=>s+parseFloat(l.disbursed_amount||l.principal_amount||0),0);
  const activeCount     = loans.filter(l=>l.status==='active').length;
  const pendingCount    = loans.filter(l=>l.status==='pending_disbursement').length;

  return (
    <div className="p-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Staff Loans & Advances</h1>
          <p className="text-sm text-gray-500 mt-0.5">Loans and salary advances with payroll integration</p>
        </div>
        <button onClick={() => setShowCreate(true)}
          className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-sm font-medium">
          <Plus size={16} /> New Loan
        </button>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-4 gap-4 mb-6">
        {[
          ['Total Outstanding', fmtK(totalOutstanding), 'text-blue-700'],
          ['Total Disbursed',   fmtK(totalDisbursed),  'text-gray-700'],
          [`Active (${activeCount})`,  `${activeCount} loans`,       'text-green-700'],
          [`Pending (${pendingCount})`, `${pendingCount} to disburse`, 'text-yellow-700'],
        ].map(([lbl, val, cls]) => (
          <div key={lbl} className="bg-white rounded-xl border border-gray-100 p-4 shadow-sm">
            <p className="text-xs text-gray-500 mb-1">{lbl}</p>
            <p className={`text-base font-bold ${cls}`}>{val}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex items-center gap-3 mb-4">
        <div className="relative flex-1 max-w-xs">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            placeholder="Search staff or purpose…"
            value={search} onChange={e => setSearch(e.target.value)}
          />
        </div>
        <select className="text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          value={filterStatus} onChange={e => setFilterStatus(e.target.value)}>
          <option value="">All statuses</option>
          {Object.entries(STATUS_LABELS).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select className="text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          value={filterType} onChange={e => setFilterType(e.target.value)}>
          <option value="">All types</option>
          <option value="loan">Staff Loan</option>
          <option value="salary_advance">Salary Advance</option>
        </select>
        <button onClick={loadLoans} className="p-2 text-gray-500 hover:text-gray-700 rounded-lg hover:bg-gray-100">
          <RefreshCw size={15} />
        </button>
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b border-gray-100">
            <tr>
              <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase">Staff</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase">Type</th>
              <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase">Purpose</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-gray-500 uppercase">Principal</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-gray-500 uppercase">Outstanding</th>
              <th className="text-right px-4 py-3 text-xs font-medium text-gray-500 uppercase">Installment</th>
              <th className="text-center px-4 py-3 text-xs font-medium text-gray-500 uppercase">Status</th>
              <th className="px-4 py-3"></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={8} className="px-4 py-8 text-center text-gray-400">Loading…</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={8} className="px-4 py-8 text-center text-gray-400">No loans found</td></tr>
            ) : filtered.map((loan, i) => (
              <tr key={loan.id} className={`border-t border-gray-50 hover:bg-gray-50 cursor-pointer ${i%2===1?'bg-gray-50/50':''}`}
                onClick={() => setDetailId(loan.id)}>
                <td className="px-4 py-3">
                  <p className="font-medium text-gray-900">{loan.staff_name}</p>
                  <p className="text-xs text-gray-400">{loan.staff_number}</p>
                </td>
                <td className="px-4 py-3 text-gray-600">
                  {loan.loan_type === 'salary_advance' ? 'Salary Advance' : 'Staff Loan'}
                </td>
                <td className="px-4 py-3 text-gray-600 max-w-[160px] truncate">{loan.purpose || '—'}</td>
                <td className="px-4 py-3 text-right font-medium text-gray-900">{fmtK(loan.principal_amount)}</td>
                <td className="px-4 py-3 text-right font-medium text-blue-700">{fmtK(loan.outstanding_balance)}</td>
                <td className="px-4 py-3 text-right text-gray-600">{fmtK(loan.installment_amount)}</td>
                <td className="px-4 py-3 text-center">
                  <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${STATUS_COLORS[loan.status]}`}>
                    {STATUS_LABELS[loan.status]}
                  </span>
                </td>
                <td className="px-4 py-3 text-right">
                  <Eye size={15} className="text-gray-400 inline" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Create modal */}
      {showCreate && (
        <Modal title="New Staff Loan / Advance" onClose={() => setShowCreate(false)}>
          <LoanForm staff={staff} onSave={handleCreate} onClose={() => setShowCreate(false)} />
        </Modal>
      )}

      {/* Detail panel */}
      {detailId && (
        <LoanDetail loanId={detailId} onClose={() => setDetailId(null)} onRefresh={loadLoans} />
      )}
    </div>
  );
}
