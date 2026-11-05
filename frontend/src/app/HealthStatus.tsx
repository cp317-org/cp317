import { Button } from '../shared/components/Button'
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
  return <div className="connection-status"><span role="status">{status === 'checking' ? 'Checking API…' : status === 'ready' ? 'API + database online' : 'API unavailable'}</span>
    <Button type="button" className="button quiet" disabled={status === 'checking'} onClick={() => setAttempt(value => value + 1)}>{status === 'offline' ? 'Retry connection' : 'Check connection'}</Button>
  </div>
}
