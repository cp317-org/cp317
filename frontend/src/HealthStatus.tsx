import { useEffect, useState } from 'react'

export function HealthStatus() {
  const [status, setStatus] = useState<'checking' | 'ready' | 'offline'>('checking')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setStatus('checking')
    const timer = setTimeout(() => { controller.abort(); if (active) setStatus('offline') }, 5000)
    const base = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '')
    void fetch(`${base}/health/`, { signal: controller.signal, credentials: 'include' })
      .then(response => { if (!response.ok) throw new Error(); return response.json() })
      .then((health: unknown) => {
        if (active && !controller.signal.aborted) setStatus(
          health !== null && typeof health === 'object' && 'status' in health && health.status === 'ok' && 'database' in health && health.database === 'ok' ? 'ready' : 'offline',
        )
      }).catch(() => { if (active && !controller.signal.aborted) setStatus('offline') })
      .finally(() => clearTimeout(timer))
    return () => { active = false; clearTimeout(timer); controller.abort() }
  }, [attempt])
  return <div className="connection-status"><span role="status">{status === 'checking' ? 'Checking API…' : status === 'ready' ? 'API + database online' : 'API unavailable'}</span>
    {status === 'offline' && <button type="button" className="button quiet" onClick={() => setAttempt(value => value + 1)}>Retry connection</button>}
  </div>
}
