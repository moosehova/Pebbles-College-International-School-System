import { useEffect, useState } from 'react'
import { Shield, Check, X } from 'lucide-react'
import { usePermissions } from '../../context/PermissionsContext'
import api from '../../utils/api'
import toast from 'react-hot-toast'

const MODULES = [
  { key: 'students',        label: 'Students',              section: 'Academics' },
  { key: 'classes',         label: 'Classes & Subjects',    section: 'Academics' },
  { key: 'promotions',      label: 'Promotions',            section: 'Academics' },
  { key: 'attendance',      label: 'Attendance',            section: 'Academics' },
  { key: 'grades',          label: 'Grades',                section: 'Academics' },
  { key: 'timetable',       label: 'Timetable',             section: 'Academics' },
  { key: 'library',         label: 'Library',               section: 'Academics' },
  { key: 'homework',        label: 'Homework',              section: 'Academics' },
  { key: 'transport',       label: 'Transport',             section: 'Transport' },
  { key: 'staff',           label: 'Staff',                 section: 'HR' },
  { key: 'staff_attendance',label: 'Staff Check-in',        section: 'HR' },
  { key: 'leave',           label: 'Leave',                 section: 'HR' },
  { key: 'staff_documents', label: 'Staff Documents',       section: 'HR' },
  { key: 'staff_records',   label: 'Conduct & Performance', section: 'HR' },
  { key: 'fees',            label: 'Fee Management (nav)',  section: 'Accounts' },
  { key: 'payroll',         label: 'Payroll (nav)',         section: 'Accounts' },
  { key: 'expenses',        label: 'Expenses',              section: 'Accounts' },
  { key: 'accounts',        label: 'Chart of Accounts / Journals / P&L', section: 'Accounts' },
  { key: 'zra',             label: 'Smart Invoice (ZRA)',   section: 'Accounts' },
  { key: 'kiosk',           label: 'Kiosk Setup',           section: 'Accounts' },
  { key: 'oshc',            label: 'OSHC',                  section: 'Accounts' },
  { key: 'admissions',      label: 'Admissions',            section: 'Admin' },
  { key: 'notices',         label: 'Notices',               section: 'Admin' },
  { key: 'calendar',        label: 'Calendar',              section: 'Admin' },
  { key: 'reports',         label: 'Reports (nav)',         section: 'Admin' },
  { key: 'audit',           label: 'Audit Log',             section: 'Admin' },
  // Fine-grained financial permissions
  { key: 'fees.view',               label: 'View fees & invoices',        section: 'School Fees & Payments' },
  { key: 'fees.documents.download', label: 'Download fee documents (PDF)',section: 'School Fees & Payments' },
  { key: 'fees.payments.record',    label: 'Record payments',             section: 'School Fees & Payments' },
  { key: 'fees.invoices.manage',    label: 'Manage invoices & structures', section: 'School Fees & Payments' },
  { key: 'fees.transactions.reverse',label: 'Reverse transactions',       section: 'School Fees & Payments' },
  { key: 'payroll.view',            label: 'View payroll runs',           section: 'Payroll & Staff Loans' },
  { key: 'payroll.documents.download', label: 'Download payslips & registers', section: 'Payroll & Staff Loans' },
  { key: 'payroll.manage',          label: 'Generate, approve & reverse payroll', section: 'Payroll & Staff Loans' },
  { key: 'staff_loans.manage',      label: 'Manage staff loans',          section: 'Payroll & Staff Loans' },
  { key: 'reports.financial',       label: 'Financial reports & accounts',section: 'Payroll & Staff Loans' },
]

const sections = [...new Set(MODULES.map(m => m.section))]

export default function Permissions() {
  const { allPerms, loadAllPerms, togglePermission } = usePermissions()
  const [roles, setRoles] = useState([])
  const [saving, setSaving] = useState({})

  useEffect(() => {
    loadAllPerms()
    api.get('/roles').then(r => {
      // Include admin; exclude super_admin (always full access) and portal-only roles
      setRoles(r.data.filter(role =>
        role.slug !== 'super_admin' &&
        !['parent', 'student'].includes(role.base_portal)
      ))
    }).catch(() => {})
  }, [loadAllPerms])

  const getValue = (roleSlug, mod) => {
    const perms = allPerms?.[roleSlug]
    if (!perms) return false
    if (perms[mod] === true) return true
    if (perms[mod] === false) return false
    return false
  }

  const handleToggle = async (roleSlug, mod, current) => {
    const key = `${roleSlug}:${mod}`
    setSaving(s => ({ ...s, [key]: true }))
    try {
      await togglePermission(roleSlug, mod, !current)
    } catch {
      toast.error('Failed to save — try again')
    } finally {
      setSaving(s => { const n = { ...s }; delete n[key]; return n })
    }
  }

  return (
    <div style={{ maxWidth: 1100, margin: '0 auto' }}>
      <div style={{ marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <Shield size={20} strokeWidth={2} style={{ color: 'var(--primary)' }} />
          <h1 style={{ fontSize: 20, fontWeight: 700, color: 'var(--ink)', margin: 0 }}>Role Permissions</h1>
        </div>
        <p style={{ color: 'var(--muted)', fontSize: 13, margin: 0 }}>
          Control module access and fine-grained financial permissions per role.
          Super Admin always has full access and is not shown here.
          Changes take effect immediately — no re-login required.
          Create new roles under <strong>Manage Roles</strong>.
        </p>
      </div>

      {!allPerms || roles.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 60, color: 'var(--muted)' }}>Loading...</div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left', padding: '10px 12px', background: 'var(--surface-alt)', color: 'var(--muted)', fontWeight: 600, fontSize: 11, textTransform: 'uppercase', letterSpacing: '.05em', borderBottom: '1px solid var(--border)', position: 'sticky', left: 0, minWidth: 200, zIndex: 2 }}>
                  Module
                </th>
                {roles.map(r => (
                  <th key={r.slug} style={{ padding: '10px 12px', background: 'var(--surface-alt)', color: 'var(--ink)', fontWeight: 600, textAlign: 'center', borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap', minWidth: 120, fontSize: 12 }}>
                    <div>{r.label}</div>
                    {!r.is_system && <div style={{ fontSize: 10, color: 'var(--muted)', fontWeight: 400 }}>custom</div>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sections.map(section => (
                <>
                  <tr key={`section-${section}`}>
                    <td colSpan={roles.length + 1} style={{ padding: '10px 12px 4px', fontWeight: 700, fontSize: 11, textTransform: 'uppercase', letterSpacing: '.08em', color: 'var(--muted)', background: 'var(--surface-alt)', borderBottom: '1px solid var(--border)' }}>
                      {section}
                    </td>
                  </tr>
                  {MODULES.filter(m => m.section === section).map((mod, i) => (
                    <tr key={mod.key} style={{ background: i % 2 === 0 ? 'var(--surface)' : 'var(--surface-alt)' }}>
                      <td style={{ padding: '8px 12px', color: 'var(--ink)', borderBottom: '1px solid var(--border)', position: 'sticky', left: 0, background: i % 2 === 0 ? 'var(--surface)' : 'var(--surface-alt)', zIndex: 1 }}>
                        {mod.label}
                      </td>
                      {roles.map(role => {
                        const val = getValue(role.slug, mod.key)
                        const key = `${role.slug}:${mod.key}`
                        const busy = saving[key]
                        return (
                          <td key={role.slug} style={{ padding: '8px 12px', textAlign: 'center', borderBottom: '1px solid var(--border)' }}>
                            <button
                              onClick={() => handleToggle(role.slug, mod.key, val)}
                              disabled={busy}
                              title={val ? 'Enabled — click to disable' : 'Disabled — click to enable'}
                              style={{
                                width: 36, height: 20, borderRadius: 10, border: 'none',
                                cursor: busy ? 'wait' : 'pointer',
                                background: val ? 'var(--primary)' : 'var(--border)',
                                position: 'relative', transition: 'background .15s',
                                opacity: busy ? .6 : 1, display: 'inline-block',
                              }}
                            >
                              <span style={{
                                position: 'absolute', top: 2, left: val ? 18 : 2,
                                width: 16, height: 16, borderRadius: '50%', background: '#fff',
                                transition: 'left .15s', display: 'flex', alignItems: 'center', justifyContent: 'center',
                              }}>
                                {val
                                  ? <Check size={9} strokeWidth={3} style={{ color: 'var(--primary)' }} />
                                  : <X size={9} strokeWidth={3} style={{ color: 'var(--muted)' }} />}
                              </span>
                            </button>
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
