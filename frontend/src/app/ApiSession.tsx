import { Button } from '../shared/components/Button'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { getSession, signIn, signOut } from '../shared/api/study-client'
import type { SessionUser } from '../shared/api/study-client'
import { Brand } from '../shared/components/Brand'

type Props = { onDemo: () => void; children: (user: SessionUser, logout: () => Promise<void>) => ReactNode }

/** Session state stays outside the workspace so signing out clears private UI state. */
export function ApiSession({ onDemo, children }: Props) {
  const [user, setUser] = useState<SessionUser | null>(null)
  const [checking, setChecking] = useState(true)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    setChecking(true)
    setError('')
    void getSession().then(value => { if (active) setUser(value) })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Cannot restore your session.') })
      .finally(() => { if (active) setChecking(false) })
    return () => { active = false }
  }, [attempt])

  async function login() {
    setBusy(true)
    setError('')
    try { setUser(await signIn(username, password)); setPassword('') }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Cannot sign in.') }
    finally { setBusy(false) }
  }

  async function logout() {
    await signOut()
    setUser(null)
    setPassword('')
  }

  if (user) return children(user, logout)
  return <div className="session-page"><header className="app-header"><Brand /></header><main id="main" className="session-panel">
    <h1>Sign in</h1>
    <p>Open your notes and saved quizzes with your team account.</p>
    {checking ? <p role="status">Restoring your session…</p> : <form onSubmit={event => { event.preventDefault(); if (!busy) void login() }}>
      <label htmlFor="username">Username</label>
      <input id="username" autoComplete="username" maxLength={150} required value={username} disabled={busy} onChange={event => setUsername(event.target.value)} />
      <label htmlFor="password">Password</label>
      <input id="password" type="password" autoComplete="current-password" required value={password} disabled={busy} onChange={event => setPassword(event.target.value)} />
      <Button className="button primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
    </form>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="header-actions">
      <Button className="button quiet" disabled={busy || checking} onClick={() => setAttempt(value => value + 1)}>Retry session</Button>
      <Button className="button secondary" disabled={busy} onClick={onDemo}>Back to browser demo</Button>
    </div>
    <p className="session-help">Need an account? Ask your team administrator.</p>
  </main></div>
}
