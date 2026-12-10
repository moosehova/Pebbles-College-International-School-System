import { useState, useEffect, useCallback } from 'react'
import {
  BarChart3, Users, CheckSquare, Award, CreditCard, ClipboardList,
  Wallet, Bus, Printer, TrendingUp, TrendingDown, AlertTriangle, ChevronDown,
} from 'lucide-react'
import api from '../../utils/api'

// ── helpers ────────────────────────────────────────────────────────────────
const fmt = (n) => new Intl.NumberFormat('en-ZM', { minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(n || 0)
const fmtK = (n) => `K ${fmt(n)}`
const pct = (n) => `${n ?? 0}%`
const fmtDate = (d) => d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const fmtTime = (t) => t ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—'

const today = () => new Date().toISOString().split('T')[0]
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().split('T')[0] }
const yearStart = () => `${new Date().getFullYear()}-01-01`

function StatCard({ label, value, sub, accent, icon: Icon }) {
  return (
    <div className="stat-card" style={{ borderTop: accent ? `3px solid ${accent}` : undefined }}>
      <div className="stat-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {Icon && <Icon size={13} strokeWidth={2} />}{label}
      </div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub" style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>{sub}</div>}
    </div>
  )
}

function Table({ headers, rows, empty = 'No data' }) {
  if (!rows || rows.length === 0) return <p style={{ padding: '12px 0', color: 'var(--muted)', fontSize: 13 }}>{empty}</p>
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="table">
        <thead><tr>{headers.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell ?? '—'}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

function RateBadge({ rate }) {
  const n = parseFloat(rate) || 0
  const color = n >= 75 ? '#059669' : n >= 50 ? '#D97706' : '#DC2626'
  return <span style={{ fontWeight: 600, color }}>{n}%</span>
}

function Filters({ children }) {
  return <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16, alignItems: 'flex-end' }}>{children}</div>
}

function FilterGroup({ label, children }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 130 }}>
      <label style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.04em' }}>{label}</label>
      {children}
    </div>
  )
}

// ── tab components ─────────────────────────────────────────────────────────
function OverviewTab({ meta }) {
  const [data, setData] = useState(null)
  useEffect(() => { api.get('/reports/overview').then(r => setData(r.data)).catch(() => {}) }, [])
  if (!data) return <div className="loading" style={{ padding: 32 }}>Loading…</div>

  return (
    <div>
      <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))' }}>
        <StatCard label="Total Students" value={fmt(data.students.total)} sub={`${fmt(data.students.active)} active`} accent="#1C4ED8" icon={Users} />
        <StatCard label="Teaching Staff" value={fmt(data.staff)} accent="#059669" icon={Users} />
        <StatCard label="Fees Collected" value={fmtK(data.fees.collected)} sub={`${data.fees.rate}% of ${fmtK(data.fees.billed)}`} accent="#D97706" icon={CreditCard} />
        <StatCard label="Attendance (30d)" value={pct(data.attendance.rate)} sub={`${fmt(data.attendance.present)} / ${fmt(data.attendance.total)} sessions`} accent="#0891B2" icon={CheckSquare} />
        <StatCard label="Outstanding Fees" value={fmtK(data.fees.outstanding)} accent="#DC2626" icon={TrendingDown} />
        <StatCard label="Pending Admissions" value={fmt(data.admissions.pending)} accent="#7C3AED" icon={ClipboardList} />
      </div>

      <div className="grid-2" style={{ marginTop: 16 }}>
        <div className="card">
          <div className="card-header"><span className="card-title">Students by Year Group</span></div>
          <div className="card-body" style={{ padding: '8px 0 0' }}>
            <Table
              headers={['Year Group', 'Students']}
              rows={data.byGrade.map(g => [g.name, fmt(g.students)])}
            />
          </div>
        </div>
        <div className="card">
          <div className="card-header"><span className="card-title">Admissions Pipeline</span></div>
          <div className="card-body">
            <div className="stat-grid">
              <StatCard label="Approved" value={fmt(data.admissions.approved)} accent="#059669" />
              <StatCard label="Pending" value={fmt(data.admissions.pending)} accent="#D97706" />
              <StatCard label="Waitlisted" value={fmt(data.admissions.waitlisted)} accent="#0891B2" />
              <StatCard label="Rejected" value={fmt(data.admissions.rejected)} accent="#DC2626" />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function AttendanceTab({ meta }) {
  const [filters, setFilters] = useState({ start: daysAgo(30), end: today(), grade_level_id: '' })
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    const params = new URLSearchParams(filters).toString()
    api.get(`/reports/attendance?${params}`).then(r => setData(r.data)).catch(() => {}).finally(() => setLoading(false))
  }, [filters])

  useEffect(() => { load() }, [load])

  const totals = data?.byClass?.reduce((acc, r) => {
    acc.total += parseInt(r.total) || 0
    acc.present += parseInt(r.present) || 0
    acc.absent += parseInt(r.absent) || 0
    acc.late += parseInt(r.late) || 0
    return acc
  }, { total: 0, present: 0, absent: 0, late: 0 }) || {}

  return (
    <div>
      <Filters>
        <FilterGroup label="From"><input type="date" className="form-input" value={filters.start} onChange={e => setFilters(f => ({ ...f, start: e.target.value }))} /></FilterGroup>
        <FilterGroup label="To"><input type="date" className="form-input" value={filters.end} onChange={e => setFilters(f => ({ ...f, end: e.target.value }))} /></FilterGroup>
        <FilterGroup label="Year Group">
          <select className="form-input" value={filters.grade_level_id} onChange={e => setFilters(f => ({ ...f, grade_level_id: e.target.value }))}>
            <option value="">All years</option>
            {meta.grades.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </FilterGroup>
      </Filters>

      {loading ? <div className="loading" style={{ padding: 24 }}>Loading…</div> : (
        <>
          <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))' }}>
            <StatCard label="Total Sessions" value={fmt(totals.total)} accent="#1C4ED8" />
            <StatCard label="Present" value={fmt(totals.present)} accent="#059669" />
            <StatCard label="Absent" value={fmt(totals.absent)} accent="#DC2626" />
            <StatCard label="Late" value={fmt(totals.late)} accent="#D97706" />
            <StatCard label="Attendance Rate" value={totals.total > 0 ? pct(Math.round(totals.present / totals.total * 100)) : '—'} accent="#0891B2" />
          </div>
          <div className="card mt-4">
            <div className="card-header"><span className="card-title">By Class</span></div>
            <div className="card-body" style={{ padding: '8px 0 0' }}>
              <Table
                headers={['Class', 'Year Group', 'Sessions', 'Present', 'Absent', 'Late', 'Rate']}
                rows={(data?.byClass || []).map(r => [
                  r.class_name, r.grade_name, fmt(r.total),
                  fmt(r.present), fmt(r.absent), fmt(r.late),
                  <RateBadge key="rate" rate={r.rate} />,
                ])}
              />
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function AcademicTab({ meta }) {
  const [filters, setFilters] = useState({ grade_level_id: '', term_id: '' })
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    const params = new URLSearchParams(filters).toString()
    api.get(`/reports/academic?${params}`).then(r => setData(r.data)).catch(() => {}).finally(() => setLoading(false))
  }, [filters])

  useEffect(() => { load() }, [load])

  return (
    <div>
      <Filters>
        <FilterGroup label="Year Group">
          <select className="form-input" value={filters.grade_level_id} onChange={e => setFilters(f => ({ ...f, grade_level_id: e.target.value }))}>
            <option value="">All years</option>
            {meta.grades.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </FilterGroup>
        <FilterGroup label="Term">
          <select className="form-input" value={filters.term_id} onChange={e => setFilters(f => ({ ...f, term_id: e.target.value }))}>
            <option value="">All terms</option>
            {meta.terms.map(t => <option key={t.id} value={t.id}>{t.year} — {t.name}</option>)}
          </select>
        </FilterGroup>
      </Filters>

      {loading ? <div className="loading" style={{ padding: 24 }}>Loading…</div> : (
        <div className="grid-2">
          <div className="card">
            <div className="card-header"><span className="card-title">Class Performance</span></div>
            <div className="card-body" style={{ padding: '8px 0 0' }}>
              <Table
                headers={['Class', 'Year', 'Students', 'Avg Score', 'Pass Rate']}
                rows={(data?.byClass || []).map(r => [
                  r.class_name, r.grade_name, fmt(r.students_graded),
                  <RateBadge key="avg" rate={r.avg_pct} />,
                  <RateBadge key="pass" rate={r.total_grades > 0 ? Math.round(parseInt(r.passing || 0) / parseInt(r.total_grades) * 100) : 0} />,
                ])}
                empty="No grades recorded yet"
              />
            </div>
          </div>
          <div className="card">
            <div className="card-header"><span className="card-title">Top Performing Students</span></div>
            <div className="card-body" style={{ padding: '8px 0 0' }}>
              <Table
                headers={['Student', 'Class', 'Average']}
                rows={(data?.topStudents || []).map((r, i) => [
                  <span key="name"><strong>#{i + 1}</strong> {r.first_name} {r.last_name}</span>,
                  r.class_name,
                  <RateBadge key="avg" rate={r.avg_pct} />,
                ])}
                empty="No grades recorded yet"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const PRESETS = [
  { label: 'Today',      from: () => today(), to: () => today() },
  { label: 'This Week',  from: () => daysAgo(new Date().getDay() || 7), to: () => today() },
  { label: 'This Month', from: () => `${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,'0')}-01`, to: () => today() },
  { label: 'This Year',  from: () => yearStart(), to: () => today() },
  { label: 'All Time',   from: () => '2000-01-01', to: () => today() },
  { label: 'Custom',     from: null, to: null },
]

function exportCsv(filename, headers, rows) {
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`
  const lines = [headers.map(esc).join(','), ...rows.map(r => r.map(esc).join(','))]
  const blob = new Blob([lines.join('\n')], { type: 'text/csv' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
}

function FeesTab({ meta }) {
  const [preset, setPreset] = useState('This Month')
  const [customFrom, setCustomFrom] = useState(daysAgo(30))
  const [customTo, setCustomTo] = useState(today())
  const [gradeFilter, setGradeFilter] = useState('')
  const [section, setSection] = useState('collections')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const activePreset = PRESETS.find(p => p.label === preset) || PRESETS[0]
  const from = preset === 'Custom' ? customFrom : (activePreset.from?.() || customFrom)
  const to = preset === 'Custom' ? customTo : (activePreset.to?.() || customTo)

  const load = useCallback(() => {
    if (!from || !to || from > to) {
      setError('Choose a valid date range. The start date must be before the end date.')
      return
    }
    setLoading(true)
    setError('')
    const params = new URLSearchParams({ from, to, ...(gradeFilter ? { grade_level_id: gradeFilter } : {}) }).toString()
    api.get(`/reports/fees?${params}`)
      .then(r => setData(r.data))
      .catch(() => setError('We could not load the fees report. Please try again.'))
      .finally(() => setLoading(false))
  }, [from, to, gradeFilter])

  useEffect(() => { load() }, [load])

  const s = data?.summary || {}
  const billedTotal = parseFloat(s.billed_total) || 0
  const collectedTotal = parseFloat(s.collected_total) || 0
  const collectedPeriod = parseFloat(s.collected_period) || 0
  const outstandingTotal = parseFloat(s.outstanding_total) || 0
  const studentsPaid = parseInt(s.students_paid) || 0
  const studentsOwing = parseInt(s.students_owing) || 0
  const collectionRate = billedTotal > 0 ? Math.round(collectedTotal / billedTotal * 100) : 0
  const periodLabel = `${fmtDate(from)} – ${fmtDate(to)}`

  const sectionTabs = [
    { id: 'collections', label: 'Collections' },
    { id: 'outstanding', label: `Outstanding (${studentsOwing})` },
    { id: 'activity', label: 'Payment Activity' },
  ]

  const exportRows = (filename, headers, rows) => exportCsv(filename, headers, rows)

  return (
    <div>
      <div className="card" style={{ padding: 14, marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 3 }}>Reporting period</div>
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>The date range applies to payments received. Outstanding balances and lifetime totals are shown separately.</div>
          </div>
          <FilterGroup label="Year Group">
            <select className="form-input" value={gradeFilter} onChange={e => setGradeFilter(e.target.value)} style={{ minWidth: 170 }}>
              <option value="">All years</option>
              {meta.grades.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </FilterGroup>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 12, alignItems: 'center' }}>
          {PRESETS.map(p => (
            <button key={p.label} onClick={() => setPreset(p.label)} style={{
              padding: '6px 12px', fontSize: 12, borderRadius: 20, border: '1px solid var(--border)',
              background: preset === p.label ? 'var(--primary)' : 'transparent',
              color: preset === p.label ? '#fff' : 'var(--ink)',
              cursor: 'pointer', fontWeight: preset === p.label ? 600 : 400,
            }}>{p.label}</button>
          ))}
          {preset === 'Custom' && (
            <>
              <input aria-label="From date" type="date" className="form-input" value={customFrom} onChange={e => setCustomFrom(e.target.value)} style={{ maxWidth: 150, fontSize: 12 }} />
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>to</span>
              <input aria-label="To date" type="date" className="form-input" value={customTo} onChange={e => setCustomTo(e.target.value)} style={{ maxWidth: 150, fontSize: 12 }} />
            </>
          )}
        </div>
      </div>

      {error && <div className="alert alert-warning" role="alert" style={{ marginBottom: 14 }}>{error}</div>}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 8 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16 }}>Financial position</h3>
          <p style={{ margin: '3px 0 0', fontSize: 12, color: 'var(--muted)' }}>Lifetime invoice position, with period collections highlighted separately.</p>
        </div>
        <span className="badge badge-gray" style={{ fontSize: 11 }}>Payments: {periodLabel}</span>
      </div>

      {loading && !data ? <div className="loading" style={{ padding: 24 }}>Loading fees report…</div> : (
        <>
          <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', marginBottom: 10 }}>
            <StatCard label="Received in period" value={fmtK(collectedPeriod)} sub={periodLabel} accent="#059669" icon={TrendingUp} />
            <StatCard label="Total billed" value={fmtK(billedTotal)} sub="All recorded invoices" accent="#1C4ED8" icon={CreditCard} />
            <StatCard label="Total received" value={fmtK(collectedTotal)} sub="All recorded invoice payments" accent="#0891B2" icon={Wallet} />
            <StatCard label="Outstanding balance" value={fmtK(outstandingTotal)} sub="Remaining across all invoices" accent="#DC2626" icon={TrendingDown} />
          </div>
          <div className="card" style={{ padding: 16, marginBottom: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700 }}>Lifetime collection rate</div>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 3 }}>Total received ÷ total billed</div>
              </div>
              <div style={{ fontSize: 22, fontWeight: 750, color: '#7C3AED' }}>{pct(collectionRate)}</div>
            </div>
            <div style={{ height: 9, borderRadius: 20, background: 'var(--border)', overflow: 'hidden', marginTop: 10 }}>
              <div style={{ height: '100%', width: `${Math.min(collectionRate, 100)}%`, background: '#7C3AED', borderRadius: 20 }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginTop: 8, fontSize: 12, color: 'var(--muted)' }}>
              <span>{fmtK(collectedTotal)} received</span><span>{fmtK(Math.max(0, billedTotal - collectedTotal))} remaining</span>
            </div>
          </div>

          <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', marginBottom: 18 }}>
            <StatCard label="Fully settled students" value={fmt(studentsPaid)} sub="No outstanding invoice balance" accent="#059669" icon={Users} />
            <StatCard label="Students with balances" value={fmt(studentsOwing)} sub="At least one unpaid balance" accent="#D97706" icon={Users} />
          </div>

          <div style={{ display: 'flex', gap: 2, borderBottom: '2px solid var(--border)', marginBottom: 16 }}>
            {sectionTabs.map(t => (
              <button key={t.id} onClick={() => setSection(t.id)} style={{
                padding: '8px 14px', fontSize: 12, fontWeight: section === t.id ? 600 : 400,
                border: 'none', background: 'none', cursor: 'pointer',
                borderBottom: section === t.id ? '2px solid var(--primary)' : '2px solid transparent',
                color: section === t.id ? 'var(--primary)' : 'var(--muted)', marginBottom: -2,
              }}>{t.label}</button>
            ))}
          </div>

          {loading && <div className="loading" style={{ padding: 10 }}>Updating report…</div>}

          {section === 'collections' && (
            <div>
              <div className="card mb-4">
                <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <div><span className="card-title">Collections by fee category</span><div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>Period received is allocated across invoice items in proportion to their value.</div></div>
                  <button className="btn btn-ghost btn-sm" onClick={() => exportRows('collections-by-category.csv',
                    ['Category', 'Billed (All Time)', 'Received (Period)', 'Received (All Time)', 'Outstanding'],
                    (data?.byCategory || []).map(r => [r.category, r.billed, r.collected_period, r.collected_total, r.outstanding])
                  )}>Export CSV</button>
                </div>
                <div className="card-body" style={{ padding: '8px 0 0' }}>
                  <Table headers={['Fee category', 'Billed', 'Received (period)', 'Received (all time)', 'Outstanding']}
                    rows={(data?.byCategory || []).map(r => [
                      r.category, fmtK(r.billed),
                      <strong key="period" style={{ color: '#059669' }}>{fmtK(r.collected_period)}</strong>,
                      fmtK(r.collected_total),
                      <strong key="outstanding" style={{ color: parseFloat(r.outstanding) > 0 ? '#DC2626' : '#059669' }}>{fmtK(r.outstanding)}</strong>,
                    ])} empty="No fee data found for this filter." />
                </div>
              </div>
              <div className="card">
                <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <div><span className="card-title">Financial position by year group</span><div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>All-time invoice totals for currently enrolled students.</div></div>
                  <button className="btn btn-ghost btn-sm" onClick={() => exportRows('collections-by-year-group.csv',
                    ['Year Group', 'Students', 'Billed', 'Received', 'Outstanding', 'Collection Rate'],
                    (data?.byGrade || []).map(r => [r.grade_name, r.students, r.billed, r.collected, r.outstanding, r.rate])
                  )}>Export CSV</button>
                </div>
                <div className="card-body" style={{ padding: '8px 0 0' }}>
                  <Table headers={['Year group', 'Students', 'Billed', 'Received', 'Outstanding', 'Rate']}
                    rows={(data?.byGrade || []).map(r => [
                      r.grade_name, fmt(r.students), fmtK(r.billed), fmtK(r.collected), fmtK(r.outstanding), <RateBadge key="rate" rate={r.rate} />,
                    ])} empty="No year-group fee data found." />
                </div>
              </div>
            </div>
          )}

          {section === 'outstanding' && (
            <div className="card">
              <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div><span className="card-title">Students with outstanding balances</span><div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>Balances are lifetime invoice balances, not limited to the selected payment period.</div></div>
                <button className="btn btn-ghost btn-sm" onClick={() => exportRows('outstanding-balances.csv',
                  ['Student', 'ID', 'Class', 'Year Group', 'Billed', 'Balance'],
                  (data?.outstanding || []).map(r => [`${r.first_name} ${r.last_name}`, r.student_number, r.class_name, r.grade_name, r.billed, r.balance])
                )}>Export CSV</button>
              </div>
              <div className="card-body" style={{ padding: '8px 0 0' }}>
                <Table headers={['Student', 'Student ID', 'Class', 'Year group', 'Billed', 'Balance']}
                  rows={(data?.outstanding || []).map(r => [
                    `${r.first_name} ${r.last_name}`,
                    <span key="id" style={{ fontFamily: 'monospace', fontSize: 11, color: '#1C4ED8' }}>{r.student_number}</span>,
                    r.class_name, r.grade_name, fmtK(r.billed),
                    <strong key="balance" style={{ color: '#DC2626' }}>{fmtK(r.balance)}</strong>,
                  ])} empty="All student accounts are settled for this filter." />
              </div>
            </div>
          )}

          {section === 'activity' && (
            <div className="card">
              <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div><span className="card-title">Payments received during selected period</span><div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>{periodLabel} · Up to 200 most recent payments</div></div>
                <button className="btn btn-ghost btn-sm" onClick={() => exportRows('payment-activity.csv',
                  ['Date', 'Student', 'Student ID', 'Class', 'Fee Type', 'Amount', 'Method'],
                  (data?.activity || []).map(r => [r.payment_date, `${r.first_name} ${r.last_name}`, r.student_number, r.class_name, r.fee_type, r.amount, r.payment_method])
                )}>Export CSV</button>
              </div>
              <div className="card-body" style={{ padding: '8px 0 0' }}>
                <Table headers={['Date', 'Student', 'Class', 'Fee type', 'Amount', 'Payment method']}
                  rows={(data?.activity || []).map(r => [
                    fmtDate(r.payment_date),
                    <span key="student"><strong>{r.first_name} {r.last_name}</strong><span style={{ display: 'block', fontSize: 11, color: 'var(--muted)' }}>{r.student_number}</span></span>,
                    r.class_name, r.fee_type,
                    <strong key="amount" style={{ color: '#059669' }}>{fmtK(r.amount)}</strong>,
                    r.payment_method || '—',
                  ])} empty="No payments recorded during this period." />
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function AdmissionsTab({ meta }) {
  const [filters, setFilters] = useState({ start: yearStart(), end: today() })
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    const params = new URLSearchParams(filters).toString()
    api.get(`/reports/admissions?${params}`).then(r => setData(r.data)).catch(() => {}).finally(() => setLoading(false))
  }, [filters])

  useEffect(() => { load() }, [load])

  const total = Object.values(data?.totals || {}).reduce((a, b) => a + b, 0)

  return (
    <div>
      <Filters>
        <FilterGroup label="From"><input type="date" className="form-input" value={filters.start} onChange={e => setFilters(f => ({ ...f, start: e.target.value }))} /></FilterGroup>
        <FilterGroup label="To"><input type="date" className="form-input" value={filters.end} onChange={e => setFilters(f => ({ ...f, end: e.target.value }))} /></FilterGroup>
      </Filters>

      {loading ? <div className="loading" style={{ padding: 24 }}>Loading…</div> : (
        <>
          <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))' }}>
            <StatCard label="Total Applications" value={fmt(total)} accent="#1C4ED8" />
            <StatCard label="Approved" value={fmt(data?.totals?.approved)} accent="#059669" />
            <StatCard label="Pending" value={fmt(data?.totals?.pending)} accent="#D97706" />
            <StatCard label="Waitlisted" value={fmt(data?.totals?.waitlisted)} accent="#0891B2" />
            <StatCard label="Rejected" value={fmt(data?.totals?.rejected)} accent="#DC2626" />
          </div>
          <div className="grid-2" style={{ marginTop: 16 }}>
            <div className="card">
              <div className="card-header"><span className="card-title">Monthly Trend</span></div>
              <div className="card-body" style={{ padding: '8px 0 0' }}>
                <Table
                  headers={['Month', 'Applications', 'Approved', 'Pending']}
                  rows={(data?.byMonth || []).map(r => [r.month, fmt(r.cnt), fmt(r.approved), fmt(r.pending)])}
                  empty="No applications in this period"
                />
              </div>
            </div>
            <div className="card">
              <div className="card-header"><span className="card-title">By Year Group Applied</span></div>
              <div className="card-body" style={{ padding: '8px 0 0' }}>
                <Table
                  headers={['Year Group', 'Applications', 'Approved']}
                  rows={(data?.byGrade || []).map(r => [r.grade_applied, fmt(r.cnt), fmt(r.approved)])}
                  empty="No data"
                />
              </div>
            </div>
          </div>
          <div className="card mt-4">
            <div className="card-header"><span className="card-title">Recent Applications</span></div>
            <div className="card-body" style={{ padding: '8px 0 0' }}>
              <Table
                headers={['Applicant', 'Year Group', 'Parent', 'Phone', 'Applied', 'Status']}
                rows={(data?.recent || []).map(r => [
                  `${r.first_name} ${r.last_name}`, r.grade_applied,
                  r.parent_name, r.parent_phone, fmtDate(r.applied_at),
                  <span key="s" className={`badge badge-${r.status === 'approved' ? 'success' : r.status === 'pending' ? 'warning' : r.status === 'rejected' ? 'danger' : 'info'}`}>{r.status}</span>,
                ])}
              />
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function PayrollTab() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get('/reports/payroll').then(r => setData(r.data)).catch(() => {}).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="loading" style={{ padding: 24 }}>Loading…</div>

  const latest = data?.runs?.[0]

  return (
    <div>
      {latest && (
        <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
          <StatCard label="Latest Month" value={`${latest.month}/${latest.year}`} sub={latest.status} accent="#7C3AED" />
          <StatCard label="Gross Pay" value={fmtK(latest.gross)} accent="#1C4ED8" />
          <StatCard label="Net Pay" value={fmtK(latest.net)} accent="#059669" />
          <StatCard label="Staff Paid" value={fmt(latest.staff_count)} accent="#0891B2" />
          <StatCard label="Deductions" value={fmtK(parseFloat(latest.gross || 0) - parseFloat(latest.net || 0))} accent="#DC2626" />
        </div>
      )}
      <div className="grid-2" style={{ marginTop: 16 }}>
        <div className="card">
          <div className="card-header"><span className="card-title">Payroll History (Last 12 Months)</span></div>
          <div className="card-body" style={{ padding: '8px 0 0' }}>
            <Table
              headers={['Month', 'Year', 'Gross', 'Net', 'Staff', 'Status']}
              rows={(data?.runs || []).map(r => [
                r.month, r.year, fmtK(r.gross), fmtK(r.net), fmt(r.staff_count),
                <span key="s" className={`badge badge-${r.status === 'paid' ? 'success' : r.status === 'processed' ? 'info' : 'warning'}`}>{r.status}</span>,
              ])}
              empty="No payroll runs found"
            />
          </div>
        </div>
        <div className="card">
          <div className="card-header"><span className="card-title">Latest Run — by Department</span></div>
          <div className="card-body" style={{ padding: '8px 0 0' }}>
            <Table
              headers={['Department', 'Staff', 'Gross']}
              rows={(data?.byDept || []).map(r => [r.dept, fmt(r.staff), fmtK(r.gross)])}
              empty="No department breakdown available"
            />
          </div>
        </div>
      </div>
    </div>
  )
}

function TransportTab({ meta }) {
  const [filters, setFilters] = useState({ start: daysAgo(30), end: today(), route_id: '' })
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    const params = new URLSearchParams(filters).toString()
    api.get(`/reports/transport?${params}`).then(r => setData(r.data)).catch(() => {}).finally(() => setLoading(false))
  }, [filters])

  useEffect(() => { load() }, [load])

  const s = data?.summary || {}

  return (
    <div>
      <Filters>
        <FilterGroup label="From"><input type="date" className="form-input" value={filters.start} onChange={e => setFilters(f => ({ ...f, start: e.target.value }))} /></FilterGroup>
        <FilterGroup label="To"><input type="date" className="form-input" value={filters.end} onChange={e => setFilters(f => ({ ...f, end: e.target.value }))} /></FilterGroup>
        <FilterGroup label="Route">
          <select className="form-input" value={filters.route_id} onChange={e => setFilters(f => ({ ...f, route_id: e.target.value }))}>
            <option value="">All routes</option>
            {meta.routes.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </FilterGroup>
      </Filters>

      {loading ? <div className="loading" style={{ padding: 24 }}>Loading…</div> : (
        <>
          <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
            <StatCard label="Active Vehicles" value={fmt(s.active_vehicles)} accent="#1C4ED8" icon={Bus} />
            <StatCard label="Routes" value={fmt(s.total_routes)} accent="#059669" />
            <StatCard label="Students Assigned" value={fmt(s.assigned_students)} accent="#D97706" />
            <StatCard label="Boardings (period)" value={fmt(s.boarded)} accent="#0891B2" />
          </div>

          {(data?.compliance || []).length > 0 && (
            <div className="alert alert-warning mt-4">
              <AlertTriangle size={15} strokeWidth={2} />
              <strong>{data.compliance.length} vehicle{data.compliance.length !== 1 ? 's' : ''} with compliance alerts</strong>
              <ul style={{ margin: '8px 0 0', paddingLeft: 20 }}>
                {data.compliance.map((v, i) => (
                  <li key={i} style={{ fontSize: 12 }}>
                    <strong>{v.plate_number}</strong> ({v.driver_name}) —{' '}
                    {parseInt(v.ins_days) < 0 ? <span style={{ color: '#DC2626' }}>Insurance EXPIRED</span> : parseInt(v.ins_days) < 30 ? <span>Insurance in {v.ins_days}d</span> : null}
                    {parseInt(v.tax_days) < 0 ? <span style={{ color: '#DC2626' }}> · Road Tax EXPIRED</span> : parseInt(v.tax_days) < 30 ? <span> · Road Tax in {v.tax_days}d</span> : null}
                    {parseInt(v.svc_days) < 0 ? <span style={{ color: '#DC2626' }}> · Service OVERDUE</span> : parseInt(v.svc_days) < 30 ? <span> · Service in {v.svc_days}d</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid-2" style={{ marginTop: 16 }}>
            <div className="card">
              <div className="card-header"><span className="card-title">Route Ridership</span></div>
              <div className="card-body" style={{ padding: '8px 0 0' }}>
                <Table
                  headers={['Route', 'Vehicle', 'Driver', 'Assigned', 'Boarded']}
                  rows={(data?.byRoute || []).map(r => [
                    r.route_name, r.plate_number || '—', r.driver_name || '—',
                    fmt(r.assigned), fmt(r.boarded),
                  ])}
                  empty="No routes found"
                />
              </div>
            </div>
            <div className="card">
              <div className="card-header"><span className="card-title">Recent Boarding Log</span></div>
              <div className="card-body" style={{ padding: '8px 0 0' }}>
                <Table
                  headers={['Student', 'Route', 'Stop', 'Date', 'Boarded', 'Dropped']}
                  rows={(data?.manifest || []).map(r => [
                    `${r.first_name} ${r.last_name}`, r.route_name, r.stop_name || '—',
                    fmtDate(r.date), fmtTime(r.boarded_at), fmtTime(r.dropped_at),
                  ])}
                  empty="No boarding records in this period"
                />
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

// ── Main Reports page ──────────────────────────────────────────────────────
const TABS = [
  { id: 'overview',    label: 'Overview',    icon: BarChart3 },
  { id: 'attendance',  label: 'Attendance',  icon: CheckSquare },
  { id: 'academic',    label: 'Academic',    icon: Award },
  { id: 'fees',        label: 'Fees',        icon: CreditCard },
  { id: 'admissions',  label: 'Admissions',  icon: ClipboardList },
  { id: 'payroll',     label: 'Payroll',     icon: Wallet },
  { id: 'transport',   label: 'Transport',   icon: Bus },
]

export default function Reports() {
  const [tab, setTab] = useState('overview')
  const [meta, setMeta] = useState({ grades: [], terms: [], routes: [], years: [] })

  useEffect(() => {
    api.get('/reports/meta').then(r => setMeta(r.data)).catch(() => {})
  }, [])

  const active = TABS.find(t => t.id === tab)

  const handlePrint = () => window.print()

  return (
    <>
      {/* Print-only header */}
      <div style={{ display: 'none' }} className="print-header">
        <h2 style={{ margin: 0 }}>Pebbles College International School</h2>
        <p style={{ margin: '4px 0 0', fontSize: 13, color: '#666' }}>
          {active?.label} Report — Generated {new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })}
        </p>
        <hr style={{ margin: '12px 0' }} />
      </div>

      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <h1 className="page-title">Reports</h1>
          <p className="page-subtitle">Pebbles College International School — ELC + Year 1–7</p>
        </div>
        <button className="btn btn-secondary btn-sm no-print" onClick={handlePrint} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Printer size={14} strokeWidth={2} /> Print Report
        </button>
      </div>

      {/* Tab bar */}
      <div className="no-print" style={{
        display: 'flex', gap: 4, flexWrap: 'wrap',
        borderBottom: '2px solid var(--border)', marginBottom: 20, paddingBottom: 0,
      }}>
        {TABS.map(t => {
          const Icon = t.icon
          const active = tab === t.id
          return (
            <button key={t.id} onClick={() => setTab(t.id)} style={{
              display: 'flex', alignItems: 'center', gap: 6,
              padding: '8px 14px', fontSize: 13, fontWeight: active ? 600 : 400,
              border: 'none', background: 'none', cursor: 'pointer',
              borderBottom: active ? '2px solid var(--primary)' : '2px solid transparent',
              color: active ? 'var(--primary)' : 'var(--muted)',
              marginBottom: -2, whiteSpace: 'nowrap',
              transition: 'color .15s',
            }}>
              <Icon size={14} strokeWidth={2} />{t.label}
            </button>
          )
        })}
      </div>

      {/* Active tab label for print */}
      <h3 className="print-only" style={{ display: 'none', marginBottom: 16 }}>{active?.label} Report</h3>

      {/* Tab content */}
      {tab === 'overview'   && <OverviewTab meta={meta} />}
      {tab === 'attendance' && <AttendanceTab meta={meta} />}
      {tab === 'academic'   && <AcademicTab meta={meta} />}
      {tab === 'fees'       && <FeesTab meta={meta} />}
      {tab === 'admissions' && <AdmissionsTab meta={meta} />}
      {tab === 'payroll'    && <PayrollTab />}
      {tab === 'transport'  && <TransportTab meta={meta} />}

      <style>{`
        @media print {
          .no-print { display: none !important; }
          .print-header, .print-only { display: block !important; }
          aside, nav, .sidebar { display: none !important; }
          main, .main-content { margin: 0 !important; padding: 0 !important; }
        }
      `}</style>
    </>
  )
}
