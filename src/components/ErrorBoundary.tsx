import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
}

/** The app's start page. The hosted demo uses hash routes under its own path, where "/" would leave the app. */
const homeUrl = () => {
  const { pathname } = window.location
  const inPortal = /(^|\/|#\/)(care|join)(\/|$)/.test(window.location.hash || pathname)
  if (import.meta.env.VITE_HASH_ROUTER) return `${pathname}#${inPortal ? '/care' : '/'}`
  return inPortal ? '/care' : '/'
}

/** Catches runtime and lazy-chunk errors so the app shows a recovery screen instead of a blank page. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ui]', error, info.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children
    const chunkError = /Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(this.state.error.message)
    return (
      <main className="join-page" role="alert" style={{ display: 'grid', placeItems: 'center', minHeight: '100vh', padding: 24 }}>
        <div style={{ maxWidth: 460, textAlign: 'center' }}>
          <h1>{chunkError ? 'App updated' : 'Something went wrong'}</h1>
          <p>{chunkError ? 'A newer version of this page is available. Reload to continue.' : 'An unexpected error occurred while rendering this view. Your saved data is intact.'}</p>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'center', marginTop: 16 }}>
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Reload page</button>
            <button type="button" className="btn btn-secondary" onClick={() => { this.setState({ error: null }); window.location.assign(homeUrl()) }}>Go home</button>
          </div>
        </div>
      </main>
    )
  }
}
