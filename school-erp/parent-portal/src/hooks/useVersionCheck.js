import { useEffect, useRef } from 'react'

const CURRENT = __APP_VERSION__

export function useVersionCheck(onNewVersion, intervalMs = 5 * 60 * 1000) {
  const alerted = useRef(false)

  useEffect(() => {
    const check = async () => {
      if (alerted.current) return
      try {
        const res = await fetch(`/version.json?_=${Date.now()}`)
        if (!res.ok) return
        const { v } = await res.json()
        if (v && v !== CURRENT) {
          alerted.current = true
          onNewVersion()
        }
      } catch {
        // silent — update check is best-effort
      }
    }

    check()
    const id = setInterval(check, intervalMs)
    return () => clearInterval(id)
  }, [onNewVersion, intervalMs])
}
