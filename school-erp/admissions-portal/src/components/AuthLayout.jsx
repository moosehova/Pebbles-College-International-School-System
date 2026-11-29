export default function AuthLayout({ children }) {
  return (
    <div className="auth-shell">
      <section className="auth-brand" aria-label="Pebbles College admissions">
        <div className="auth-brand-orbit auth-brand-orbit-one" aria-hidden="true" />
        <div className="auth-brand-orbit auth-brand-orbit-two" aria-hidden="true" />

        <div className="auth-brand-inner">
          <a className="auth-brand-identity" href="https://pebbleseducation.com.au" aria-label="Pebbles College home">
            <img className="auth-brand-logo" src="/pebbles-logo.svg" alt="" />
            <span className="auth-brand-wordmark">
              <strong>Pebbles College</strong>
              <small>International School</small>
            </span>
          </a>

          <div className="auth-brand-copy">
            <span className="auth-brand-eyebrow">A WARM WELCOME TO PEBBLES</span>
            <h2>A confident start to <em>their future.</em></h2>
            <p>
              Your family&apos;s admissions journey, brought together in one simple,
              secure place. We&apos;ll guide you through each step.
            </p>
          </div>

          <div className="auth-journey-card">
            <div className="auth-journey-heading">
              <span>Your admissions journey</span>
              <small>Three clear stages</small>
            </div>
            <div className="auth-journey-grid">
              <div className="auth-journey-step">
                <span className="auth-journey-number">01</span>
                <strong>Apply</strong>
                <small>Tell us about your child</small>
              </div>
              <div className="auth-journey-step">
                <span className="auth-journey-number">02</span>
                <strong>Assessment</strong>
                <small>Arrange a school assessment</small>
              </div>
              <div className="auth-journey-step">
                <span className="auth-journey-number">03</span>
                <strong>Enrol</strong>
                <small>Take the next steps together</small>
              </div>
            </div>
          </div>

          <div className="auth-brand-footer">
            <span>CHILANGA · LUSAKA, ZAMBIA</span>
            <span>
              Need help? <a href="mailto:Office.pebblescollege@gmail.com">Talk to our team</a>
            </span>
          </div>
        </div>
      </section>

      <main className="auth-form-panel">
        <div className="auth-form-box">
          {children}
        </div>
        <p className="auth-secure-note">
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M10 2.25 16 4.5v4.7c0 3.6-2.5 6.8-6 8.55-3.5-1.75-6-4.95-6-8.55V4.5l6-2.25Z" />
            <path d="m7.2 9.8 1.8 1.8 3.8-4" />
          </svg>
          Your family&apos;s information is handled securely.
        </p>
      </main>
    </div>
  )
}
