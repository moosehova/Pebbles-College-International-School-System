import { Component } from 'react'

export default class ErrorBoundary extends Component {
  state = { error: null }

  static getDerivedStateFromError(error) {
    return { error }
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, fontFamily: 'sans-serif' }}>
          <div style={{ maxWidth: 520, width: '100%' }}>
            <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 12, padding: 24 }}>
              <h2 style={{ color: '#991b1b', fontSize: 16, fontWeight: 700, marginBottom: 8 }}>Something went wrong</h2>
              <pre style={{ fontSize: 12, color: '#7f1d1d', whiteSpace: 'pre-wrap', wordBreak: 'break-word', marginBottom: 16 }}>
                {this.state.error?.message}
              </pre>
              <button onClick={() => window.location.href = '/login'} style={{ background: '#DC2626', color: '#fff', border: 'none', borderRadius: 8, padding: '8px 16px', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
                Back to sign in
              </button>
            </div>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
