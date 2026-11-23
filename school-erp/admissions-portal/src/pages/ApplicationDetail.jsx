import { Link, useParams } from 'react-router-dom'

// Phase 2.4: Full application detail view with documents, assessments,
// activity timeline, and edit wizard. Stub in place for routing purposes.
export default function ApplicationDetail() {
  const { id } = useParams()
  return (
    <div className="dashboard-page">
      <div className="page-header">
        <Link to="/applications" className="page-back">← Back to applications</Link>
        <h1 className="page-title">Application #{id}</h1>
      </div>
      <div className="dash-section">
        <div className="empty-state">
          <div className="empty-state-icon" aria-hidden="true">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="12" cy="12" r="10"/>
              <line x1="12" y1="8" x2="12" y2="12"/>
              <line x1="12" y1="16" x2="12.01" y2="16"/>
            </svg>
          </div>
          <h3>Application detail — coming in Phase 2.4</h3>
          <p>
            This page will show the full application detail, documents, assessment
            schedule, activity history, and editing wizard.
          </p>
          <Link to="/applications" className="btn btn-primary">Back to applications</Link>
        </div>
      </div>
    </div>
  )
}
