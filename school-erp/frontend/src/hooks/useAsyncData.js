import { useState, useEffect, useCallback, useRef } from 'react'

/**
 * Tracks four distinct async states for a data fetch:
 *   idle → loading → loaded | error
 *
 * Returns { status, data, error, retry }
 *   status: 'idle' | 'loading' | 'loaded' | 'error'
 *   data:   resolved value on success, null otherwise
 *   error:  caught error on failure, null otherwise
 *   retry:  function — re-runs the fetcher immediately
 *
 * CARDINAL RULE: a failed HTTP request must NEVER produce the same UI as
 * "successfully loaded zero results". Check status === 'error' separately.
 *
 * Usage:
 *   const { status, data, retry } = useAsyncData(
 *     () => api.get('/students').then(r => r.data), [search])
 *   if (status === 'error') return <SectionError onRetry={retry} />
 *   if (status === 'loading') return <Spinner />
 *   if (data.length === 0) return <EmptyState />
 *   return <DataTable rows={data} />
 */
export function useAsyncData(fetcher, deps = []) {
  const [state, setState] = useState({ status: 'idle', data: null, error: null })
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  // Re-created only when deps change — stable across renders otherwise
  const run = useCallback(async () => {
    setState(s => ({ ...s, status: 'loading' }))
    try {
      const data = await fetcher()
      if (mounted.current) setState({ status: 'loaded', data, error: null })
    } catch (err) {
      if (mounted.current) setState({ status: 'error', data: null, error: err })
    }
  }, deps) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { run() }, [run])

  return { ...state, retry: run }
}
