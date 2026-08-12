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

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginTop: 16 }}>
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
            <div className="stat-grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 8 }}>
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
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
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

function FeesTab({ meta }) {
  const [filters, setFilters] = useState({ grade_level_id: '' })
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    const params = new URLSearchParams(filters).toString()
    api.get(`/reports/fees?${params}`).then(r => setData(r.data)).catch(() => {}).finally(() => setLoading(false))
  }, [filters])

  useEffect(() => { load() }, [load])

  const totals = data?.byGrade?.reduce((acc, r) => {
    acc.billed += parseFloat(r.billed) || 0
    acc.collected += parseFloat(r.collected) || 0
    acc.outstanding += parseFloat(r.outstanding) || 0
    acc.students += parseInt(r.students) || 0
    return acc
  }, { billed: 0, collected: 0, outstanding: 0, students: 0 }) || {}

  return (
    <div>
      <Filters>
        <FilterGroup label="Year Group">
          <select className="form-input" value={filters.grade_level_id} onChange={e => setFilters(f => ({ ...f, grade_level_id: e.target.value }))}>
            <option value="">All years</option>
            {meta.grades.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </FilterGroup>
      </Filters>

      {loading ? <div className="loading" style={{ padding: 24 }}>Loading…</div> : (
        <>
          <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
            <StatCard label="Total Billed" value={fmtK(totals.billed)} accent="#1C4ED8" />
            <StatCard label="Collected" value={fmtK(totals.collected)} accent="#059669" />
            <StatCard label="Outstanding" value={fmtK(totals.outstanding)} accent="#DC2626" />
            <StatCard label="Collection Rate" value={totals.billed > 0 ? pct(Math.round(totals.collected / totals.billed * 100)) : '—'} accent="#D97706" />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginTop: 16 }}>
            <div className="card">
              <div className="card-header"><span className="card-title">Collection by Year Group</span></div>
              <div className="card-body" style={{ padding: '8px 0 0' }}>
                <Table
                  headers={['Year', 'Students', 'Billed', 'Collected', 'Outstanding', 'Rate']}
                  rows={(data?.byGrade || []).map(r => [
                    r.grade_name, fmt(r.students),
                    fmtK(r.billed), fmtK(r.collected), fmtK(r.outstanding),
                    <RateBadge key="rate" rate={r.rate} />,
                  ])}
                />
              </div>
            </div>
            <div className="card">
              <div className="card-header"><span className="card-title">Students with Outstanding Balance</span></div>
              <div className="card-body" style={{ padding: '8px 0 0' }}>
                <Table
                  headers={['Student', 'Class', 'Balance']}
                  rows={(data?.outstanding || []).map(r => [
                    `${r.first_name} ${r.last_name}`, r.class_name,
                    <span key="bal" style={{ color: '#DC2626', fontWeight: 600 }}>{fmtK(r.balance)}</span>,
                  ])}
                  empty="All accounts are settled"
                />
              </div>
            </div>
          </div>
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
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginTop: 16 }}>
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
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginTop: 16 }}>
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

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginTop: 16 }}>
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
