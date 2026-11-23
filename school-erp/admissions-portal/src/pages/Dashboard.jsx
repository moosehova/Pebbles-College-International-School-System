import { useAuth } from '../context/AuthContext'
import { Link } from 'react-router-dom'

// Placeholder dashboard — implemented fully in Phase 2.3
export default function Dashboard() {
  const { user, logout } = useAuth()

  return (
    <div style={{ minHeight: '100vh', background: 'var(--color-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2rem' }}>
      <div style={{ background: 'var(--color-white)', borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-lg)', padding: '2.5rem', maxWidth: 480, width: '100%', textAlign: 'center' }}>
        <div style={{ width: 56, height: 56, borderRadius: '50%', background: 'var(--color-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1.25rem', color: 'var(--color-lime)', fontFamily: 'var(--font-heading)', fontWeight: 800, fontSize: '1.5rem' }}>P</div>
        <h2 style={{ fontFamily: 'var(--font-heading)', fontWeight: 700, fontSize: '1.375rem', marginBottom: '0.5rem' }}>
          Welcome, {user?.first_name || 'Parent'}
        </h2>
        <p style={{ color: 'var(--color-text-secondary)', marginBottom: '2rem' }}>
          Dashboard coming in Phase 2.3. Your account is active and working.
        </p>
        <button className="btn btn-primary" onClick={logout} style={{ width: 'auto', padding: '0 1.5rem' }}>
          Sign out
        </button>
      </div>
    </div>
  )
}
