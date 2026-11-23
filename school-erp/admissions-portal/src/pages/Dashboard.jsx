import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import api from '../utils/api'

// All stage values verified from backend/src/routes/admissions.js VALID_STAGES
// plus 'draft' from admissions-parent.js POST route.
const STAGE_CONFIG = {
  draft:                { label: 'Draft',              variant: 'neutral', actionNeeded: false },
  submitted:            { label: 'Submitted',          variant: 'info',    actionNeeded: false },
  under_review:         { label: 'Under Review',       variant: 'info',    actionNeeded: false },
  documents_required:   { label: 'Documents Needed',   variant: 'warning', actionNeeded: true  },
  assessment_scheduled: { label: 'Assessment Booked',  variant: 'info',    actionNeeded: false },
  assessment_completed: { label: 'Assessment Complete', variant: 'info',   actionNeeded: false },
  decision_pending:     { label: 'Decision Pending',   variant: 'info',    actionNeeded: false },
  approved:             { label: 'Approved',           variant: 'success', actionNeeded: false },
  rejected:             { label: 'Unsuccessful',       variant: 'error',   actionNeeded: false },
  waitlisted:           { label: 'Waitlisted',         variant: 'warning', actionNeeded: false },
  enrolment_pending:    { label: 'Enrolment Pending',  variant: 'success', actionNeeded: true  },
  enrolled:             { label: 'Enrolled',           variant: 'success', actionNeeded: false },
}

function StageBadge({ stage }) {
  const cfg = STAGE_CONFIG[stage] || { label: stage, variant: 'neutral' }
  return (
    <span className={`stage-badge stage-badge--${cfg.variant}`}>
      {cfg.label}
    </span>
  )
}

function formatDate(iso) {
  if (!iso) return null
  return new Date(iso).toLocaleDateString('en-AU', {
    day: 'numeric', month: 'short', year: 'numeric',
  })
}

function ApplicationCard({ app }) {
  const cfg = STAGE_CONFIG[app.stage] || { label: app.stage, variant: 'neutral', actionNeeded: false }
  return (
    <Link to={`/applications/${app.id}`} className="app-card" aria-label={`Application for ${app.first_name} ${app.last_name}`}>
      <div className="app-card-top">
        <div>
          <div className="app-card-child">
            {app.first_name} {app.last_name}
          </div>
          {app.application_reference && (
            <div className="app-card-ref">{app.application_reference}</div>
          )}
        </div>
        <StageBadge stage={app.stage} />
      </div>

      <div className="app-card-meta">
        {app.grade_applied && (
          <span className="app-card-meta-item">
            <span className="app-card-meta-label">Year Level</span>
            {app.grade_applied}
          </span>
        )}
        {app.academic_year_target && (
          <span className="app-card-meta-item">
            <span className="app-card-meta-label">Intake</span>
            {app.academic_year_target}
          </span>
        )}
        {app.submitted_at ? (
          <span className="app-card-meta-item">
            <span className="app-card-meta-label">Submitted</span>
            {formatDate(app.submitted_at)}
          </span>
        ) : app.applied_at ? (
          <span className="app-card-meta-item">
            <span className="app-card-meta-label">Started</span>
            {formatDate(app.applied_at)}
          </span>
        ) : null}
      </div>

      {cfg.actionNeeded && (
        <div className="app-card-action-notice">
          Action required — view application
        </div>
      )}
    </Link>
  )
}

function EmptyState() {
  return (
    <div className="empty-state">
      <div className="empty-state-icon" aria-hidden="true">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
          <polyline points="14 2 14 8 20 8"/>
        </svg>
      </div>
      <h3>No applications yet</h3>
      <p>Start your child&apos;s application to Pebbles College International School.</p>
      <Link to="/applications/new" className="btn btn-primary">
        Start an application
      </Link>
    </div>
  )
}

export default function Dashboard() {
  const { user } = useAuth()
  const [applications, setApplications] = useState([])
  const [loading,      setLoading]      = useState(true)
  const [error,        setError]        = useState(null)

  useEffect(() => {
    api.get('/admissions/my')
      .then(res => setApplications(res.data))
      .catch(() => setError('Could not load your applications. Please refresh the page.'))
      .finally(() => setLoading(false))
  }, [])

  const actionNeeded = applications.filter(a => STAGE_CONFIG[a.stage]?.actionNeeded)
  const draftCount   = applications.filter(a => a.stage === 'draft').length

  return (
    <div className="dashboard-page">
      {/* Welcome banner */}
      <div className="welcome-banner">
        <div className="welcome-banner-text">
          <h1 className="welcome-title">
            Welcome{user?.first_name ? `, ${user.first_name}` : ''}.
          </h1>
          <p className="welcome-sub">
            {loading
              ? 'Loading your admissions summary…'
              : applications.length === 0
                ? 'Begin your application to Pebbles College International School.'
                : `You have ${applications.length} application${applications.length !== 1 ? 's' : ''} on file.`}
          </p>
        </div>
        <Link to="/applications/new" className="btn btn-lime welcome-cta">
          + New Application
        </Link>
      </div>

      {/* Action required callout */}
      {!loading && actionNeeded.length > 0 && (
        <div className="callout callout--warning" role="alert">
          <strong>Action required:</strong> {actionNeeded.length} application{actionNeeded.length !== 1 ? 's require' : ' requires'} your attention.
        </div>
      )}

      {/* Applications section */}
      <section className="dash-section" aria-labelledby="apps-heading">
        <div className="dash-section-header">
          <h2 className="dash-section-title" id="apps-heading">Applications</h2>
          {applications.length > 0 && (
            <Link to="/applications" className="dash-section-link">View all</Link>
          )}
        </div>

        {loading && (
          <div className="dash-loading" aria-live="polite" aria-label="Loading applications">
            <span className="spinner dark" />
            <span>Loading…</span>
          </div>
        )}

        {!loading && error && (
          <div className="alert alert-error" role="alert">{error}</div>
        )}

        {!loading && !error && applications.length === 0 && <EmptyState />}

        {!loading && !error && applications.length > 0 && (
          <div className="app-card-list">
            {applications.slice(0, 5).map(app => (
              <ApplicationCard key={app.id} app={app} />
            ))}
            {applications.length > 5 && (
              <Link to="/applications" className="app-card-more">
                View all {applications.length} applications →
              </Link>
            )}
          </div>
        )}
      </section>

      {/* Info panel */}
      <section className="dash-section dash-section--aside" aria-labelledby="info-heading">
        <h2 className="dash-section-title" id="info-heading">Admissions process</h2>
        <ol className="process-steps">
          <li className="process-step">
            <span className="process-step-num" aria-hidden="true">1</span>
            <div>
              <strong>Start your application</strong>
              <p>Complete the online application form with your child&apos;s details.</p>
            </div>
          </li>
          <li className="process-step">
            <span className="process-step-num" aria-hidden="true">2</span>
            <div>
              <strong>Upload documents</strong>
              <p>Submit required supporting documents such as birth certificate and school reports.</p>
            </div>
          </li>
          <li className="process-step">
            <span className="process-step-num" aria-hidden="true">3</span>
            <div>
              <strong>Assessment</strong>
              <p>Your child may be invited for an assessment or interview with our team.</p>
            </div>
          </li>
          <li className="process-step">
            <span className="process-step-num" aria-hidden="true">4</span>
            <div>
              <strong>Outcome</strong>
              <p>We will notify you of the admissions decision by email.</p>
            </div>
          </li>
        </ol>

        <div className="contact-box">
          <strong>Need help?</strong>
          <p>Contact our admissions team at</p>
          <a href="mailto:admissions@pebblescollege.edu.zm" className="contact-link">
            admissions@pebblescollege.edu.zm
          </a>
        </div>
      </section>

      {/* Draft reminder */}
      {draftCount > 0 && (
        <div className="callout callout--info" role="note">
          You have {draftCount} incomplete draft{draftCount !== 1 ? 's' : ''}.
          Complete and submit {draftCount !== 1 ? 'them' : 'it'} to begin the review process.
        </div>
      )}
    </div>
  )
}
