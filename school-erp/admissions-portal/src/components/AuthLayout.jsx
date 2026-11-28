export default function AuthLayout({ children }) {
  return (
    <div className="auth-shell">
      {/* Left branding panel */}
      <div className="auth-brand">
        <img className="auth-brand-logo" src="/pebbles-logo.svg" alt="Pebbles College International School logo" />
        <div className="auth-brand-name">Pebbles College<br />International School</div>
        <div className="auth-brand-tagline">Lusaka, Zambia</div>
        <div className="auth-brand-divider" />
        <div className="auth-brand-info">
          Admissions Portal — submit your child&apos;s application, track progress,
          and manage documents from one secure place.
        </div>
      </div>

      {/* Right form panel */}
      <div className="auth-form-panel">
        <div className="auth-form-box">
          {children}
        </div>
      </div>
    </div>
  )
}
