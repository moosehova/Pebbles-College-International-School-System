import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import api from '../utils/api'

const STAGE_CONFIG = {
  draft:                { label: 'Draft',              variant: 'neutral' },
  enquiry:              { label: 'Enquiry Received',   variant: 'info'    },
  submitted:            { label: 'Submitted',          variant: 'info'    },
  under_review:         { label: 'Under Review',       variant: 'info'    },
  documents_required:   { label: 'Documents Needed',   variant: 'warning' },
  assessment_invited:   { label: 'Assessment Invited', variant: 'warning' },
  assessment_scheduled: { label: 'Assessment Booked',  variant: 'info'    },
  assessment_completed: { label: 'Assessment Complete', variant: 'info'   },
  decision_pending:     { label: 'Decision Pending',   variant: 'info'    },
  approved:             { label: 'Approved',           variant: 'success' },
  rejected:             { label: 'Unsuccessful',       variant: 'error'   },
  waitlisted:           { label: 'Waitlisted',         variant: 'warning' },
  registration_pending: { label: 'Registration Pending', variant: 'warning' },
  enrolment_pending:    { label: 'Enrolment Pending',  variant: 'success' },
  enrolled:             { label: 'Enrolled',           variant: 'success' },
}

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
    api.get('/admissions/my')
      .then(res => setApplications(res.data))
      .catch(() => setError('Could not load your applications. Please refresh the page.'))
      .finally(() => setLoading(false))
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
                <th scope="col">Status</th>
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
