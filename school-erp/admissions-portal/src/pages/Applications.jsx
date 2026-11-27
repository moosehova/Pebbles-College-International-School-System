import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import api from '../utils/api'
import ADMISSIONS_WORKFLOW from '../../../shared/admissions-workflow.json'

const STAGE_CONFIG = ADMISSIONS_WORKFLOW.stages

function formatDate(iso) {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-AU', {
    day: 'numeric', month: 'short', year: 'numeric',
  })
}

export default function Applications() {
  const [applications, setApplications] = useState([])
  const [loading, setLoading] = useState(true)
  const [error,   setError]   = useState(null)

  useEffect(() => {
    let mounted = true
    const refresh = (initial = false) => {
      api.get('/admissions/my')
        .then(res => { if (mounted) { setApplications(res.data); setError(null) } })
        .catch(() => { if (mounted && initial) setError('Could not load your applications. Please refresh the page.') })
        .finally(() => { if (mounted && initial) setLoading(false) })
    }
    refresh(true)
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh(false)
    }, ADMISSIONS_WORKFLOW.refreshIntervalMs)
    const onFocus = () => { if (document.visibilityState === 'visible') refresh(false) }
    window.addEventListener('focus', onFocus)
    return () => {
      mounted = false
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  return (
    <div className="dashboard-page">
      <div className="page-header">
        <h1 className="page-title">My Applications</h1>
        <Link to="/applications/new" className="btn btn-primary">
          + New Application
        </Link>
      </div>

      {loading && (
        <div className="dash-loading" aria-live="polite">
          <span className="spinner dark" />
          <span>Loading…</span>
        </div>
      )}

      {!loading && error && (
        <div className="alert alert-error" role="alert">{error}</div>
      )}

      {!loading && !error && applications.length === 0 && (
        <div className="empty-state">
          <div className="empty-state-icon" aria-hidden="true">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
              <polyline points="14 2 14 8 20 8"/>
            </svg>
          </div>
          <h3>No applications yet</h3>
          <p>Start your child&apos;s application to Pebbles College International School.</p>
          <Link to="/applications/new" className="btn btn-primary">Start an application</Link>
        </div>
      )}

      {!loading && !error && applications.length > 0 && (
        <div className="applications-table-wrap">
          <table className="applications-table">
            <thead>
              <tr>
                <th scope="col">Child</th>
                <th scope="col">Reference</th>
                <th scope="col">Year Level</th>
                <th scope="col">Intake</th>
                <th scope="col">Current stage</th>
                <th scope="col">Date</th>
              </tr>
            </thead>
            <tbody>
              {applications.map(app => {
                const cfg = STAGE_CONFIG[app.stage] || { label: app.stage, variant: 'neutral' }
                return (
                  <tr key={app.id}>
                    <td>
                      <Link to={`/applications/${app.id}`} className="table-link">
                        {app.first_name} {app.last_name}
                      </Link>
                    </td>
                    <td className="mono">{app.application_reference || '—'}</td>
                    <td>{app.grade_applied || '—'}</td>
                    <td>{app.academic_year_target || '—'}</td>
                    <td>
                      <span className={`stage-badge stage-badge--${cfg.variant}`}>{cfg.label}</span>
                    </td>
                    <td>{app.submitted_at ? formatDate(app.submitted_at) : formatDate(app.applied_at)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
