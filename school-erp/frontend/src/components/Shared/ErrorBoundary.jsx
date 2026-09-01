import { Component } from 'react'

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null, resetKey: props.resetKey }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  // When the route changes (resetKey prop changes), clear the error so the next
  // page gets a clean render rather than inheriting the previous page's crash.
  static getDerivedStateFromProps(props, state) {
    if (props.resetKey !== undefined && props.resetKey !== state.resetKey) {
      return { error: null, resetKey: props.resetKey }
    }
    return null
  }

  render() {
    if (!this.state.error) return this.props.children

    const isChunkError =
      this.state.error?.name === 'ChunkLoadError' ||
      this.state.error?.message?.includes('dynamically imported module') ||
      this.state.error?.message?.includes('Failed to fetch')

    return (
      <div style={{
        minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
        flexDirection: 'column', gap: 16, padding: 32, textAlign: 'center',
        background: 'var(--bg)',
      }}>
        <div style={{ fontSize: 40 }}>{isChunkError ? '🔄' : '⚠️'}</div>
        <h2 style={{ fontSize: 18, fontWeight: 700, color: 'var(--ink)', margin: 0 }}>
          {isChunkError ? 'App update available' : 'Something went wrong'}
        </h2>
        <p style={{ color: 'var(--muted)', fontSize: 13, margin: 0, maxWidth: 340 }}>
          {isChunkError
            ? 'A new version of the app was deployed. Reload to get the latest.'
            : (this.state.error?.message || 'An unexpected error occurred. Please refresh the page.')}
        </p>
        <button
          className="btn btn-primary"
          onClick={() => window.location.reload()}
        >
          {isChunkError ? 'Reload app' : 'Refresh page'}
        </button>
      </div>
    )
  }
}
