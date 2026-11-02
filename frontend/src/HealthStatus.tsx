import { useEffect, useRef, useState } from 'react'

async function checkHealth(): Promise<'ready' | 'offline'> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  const base = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '')
  try {
    const response = await fetch(`${base}/health/`, { signal: controller.signal, credentials: 'include' })
    if (!response.ok) return 'offline'
    const health: unknown = await response.json()
    return health !== null && typeof health === 'object' && 'status' in health && health.status === 'ok' && 'database' in health && health.database === 'ok' ? 'ready' : 'offline'
  } catch { return 'offline' }
  finally { clearTimeout(timer) }
}

export function HealthStatus() {
  const [status, setStatus] = useState<'checking' | 'ready' | 'offline'>('checking')
  const [attempt, setAttempt] = useState(0)
  const startupCheck = useRef<Promise<'ready' | 'offline'> | null>(null)
  useEffect(() => {
    let active = true
    setStatus('checking')
    // Reuse the startup request across React's development effect replay.
    const check = attempt === 0 ? (startupCheck.current ??= checkHealth()) : checkHealth()
    void check.then(value => { if (active) setStatus(value) })
    return () => { active = false }
  }, [attempt])
  return <div className="connection-status"><span role="status">{status === 'checking' ? 'Checking connection…' : status === 'ready' ? 'Connected' : 'Connection unavailable'}</span>
    <button type="button" className="button quiet" aria-label={status === 'offline' ? 'Retry connection' : 'Check connection'} title={status === 'offline' ? 'Retry connection' : 'Check connection'} disabled={status === 'checking'} onClick={() => setAttempt(value => value + 1)}>{status === 'offline' ? 'Retry connection' : <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M20 7v5h-5M4 17v-5h5" /><path d="M6.2 6.2A8 8 0 0 1 19.5 10M4.5 14a8 8 0 0 0 13.3 3.8" /></svg>}</button>
  </div>
}
