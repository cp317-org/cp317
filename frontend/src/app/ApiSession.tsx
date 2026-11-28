import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { getSession, register, SESSION_CHANGED, signIn, signOut } from '../shared/api/study-client'
import type { SessionUser } from '../shared/api/study-client'
import { Brand } from '../shared/components/Brand'

type Props = { onDemo?: () => void; children: (user: SessionUser, logout: () => Promise<void>) => ReactNode }
type Mode = 'signin' | 'signup'

function notifyOtherTabs() {
  // This marker contains no account or authorization data.
  try { localStorage.setItem(SESSION_CHANGED, crypto.randomUUID()) } catch { /* Storage is optional. */ }
}

/** Session state stays outside the workspace so signing out clears private UI state. */
export function ApiSession({ onDemo, children }: Props) {
  const [user, setUser] = useState<SessionUser | null>(null)
  const [checking, setChecking] = useState(true)
  const [mode, setMode] = useState<Mode>(() => window.location.pathname === '/signup' ? 'signup' : 'signin')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    setChecking(true)
    setError('')
    void getSession().then(value => { if (active) setUser(value) })
      .catch(reason => {
        if (active) { setUser(null); setError(reason instanceof Error ? reason.message : 'Cannot restore your session.') }
      })
      .finally(() => { if (active) setChecking(false) })
    return () => { active = false }
  }, [attempt])

  useEffect(() => {
    function recheck() { setUser(null); setChecking(true); setAttempt(value => value + 1) }
    function onStorage(event: StorageEvent) { if (event.key === SESSION_CHANGED) recheck() }
    function onPageShow(event: PageTransitionEvent) {
      // Preserve the editor draft when the browser restores the same user's tab.
      if (event.persisted) setAttempt(value => value + 1)
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener(SESSION_CHANGED, recheck)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener(SESSION_CHANGED, recheck)
    }
  }, [])

  useEffect(() => {
    if (user && window.location.pathname === '/signup') window.history.replaceState(null, '', '/')
  }, [user])

  async function login() {
    setBusy(true)
    setError('')
    try { setUser(await signIn(username, password)); notifyOtherTabs(); setPassword('') }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Cannot sign in.') }
    finally { setBusy(false) }
  }

  async function signUp() {
    if (password !== confirm) { setError('Passwords do not match.'); return }
    setBusy(true)
    setError('')
    try {
      setUser(await register(username, password))
      notifyOtherTabs()
      setPassword('')
      setConfirm('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Cannot create account.')
    } finally {
      setBusy(false)
    }
  }

  async function logout() {
    await signOut()
    notifyOtherTabs()
    setUser(null)
    setPassword('')
    setConfirm('')
    setMode('signin')
  }

  function switchMode(next: Mode) {
    setMode(next)
    setError('')
    setPassword('')
    setConfirm('')
  }

  if (user) return children(user, logout)

  const signup = mode === 'signup'
  return <div className="session-page"><header className="app-header"><Brand /></header><main id="main" className="session-panel">
    <h1>{signup ? 'Create account' : 'Sign in'}</h1>
    <p>Your notes and practice quizzes, ready when you are.</p>
    {checking ? <p role="status">Restoring your session…</p> : <form onSubmit={event => { event.preventDefault(); if (!busy) void (signup ? signUp() : login()) }}>
      <label htmlFor="username">Username</label>
      <input id="username" autoComplete="username" maxLength={150} required value={username} onChange={event => setUsername(event.target.value)} />
      <label htmlFor="password">Password</label>
      <input id="password" type="password" autoComplete={signup ? 'new-password' : 'current-password'} required value={password} onChange={event => setPassword(event.target.value)} />
      {signup && <>
        <label htmlFor="confirm">Confirm password</label>
        <input id="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={event => setConfirm(event.target.value)} />
      </>}
      <button className="button primary" disabled={busy}>{busy ? (signup ? 'Creating account…' : 'Signing in…') : (signup ? 'Create account' : 'Sign in')}</button>
    </form>}
    {error && <p className="error" role="alert">{error}</p>}
    {(error || onDemo) && <div className="header-actions">
      {error && <button className="button quiet" disabled={busy || checking} onClick={() => setAttempt(value => value + 1)}>Retry connection</button>}
      {onDemo && <button className="button secondary" onClick={onDemo}>Back to browser demo</button>}
    </div>}
    <p className="session-help">
      {signup
        ? <>Already have an account? <button type="button" className="button quiet" onClick={() => switchMode('signin')}>Sign in</button></>
        : <>Need an account? <button type="button" className="button quiet" onClick={() => switchMode('signup')}>Create one</button></>}
    </p>
  </main></div>
}
