import { Button } from '../shared/components/Button'
import { useEffect, useRef, useState } from 'react'
import type { Mode } from '../shared/api/study-client'
import { Brand } from '../shared/components/Brand'
import { Navigation } from '../shared/components/Navigation'
import type { Section } from '../shared/components/Navigation'
import { HealthStatus } from './HealthStatus'
import { WorkspacePage, useWorkspace } from '../features/workspace'
import { CollaborationRoutes } from './CollaborationRoutes'
import { ApiKeysForum } from '../shared/api/apiKeys'

export function ApplicationShell({ mode, onModeChange, username, onSignOut }: { mode: Mode; onModeChange: (mode: Mode) => void; username?: string; onSignOut?: () => Promise<void> }) {
  const [section, setSection] = useState<Section>(mode === 'api' && window.location.pathname === '/keys' ? 'keys' : 'workspace')
  const previousSection = useRef(section)
  useEffect(() => {
    if (previousSection.current !== section) document.getElementById('main')?.focus()
    previousSection.current = section
  }, [section])
  useEffect(() => {
    function openLinkedWorkspace() {
      if (/^#videos(?:\/|$)/.test(window.location.hash)) setSection('workspace')
    }
    window.addEventListener('hashchange', openLinkedWorkspace)
    window.addEventListener('popstate', openLinkedWorkspace)
    return () => {
      window.removeEventListener('hashchange', openLinkedWorkspace)
      window.removeEventListener('popstate', openLinkedWorkspace)
    }
  }, [])
  const collaborationActive = section === 'discussions' || section === 'communities'
  function navigate(next: Section) {
    setSection(next)
    if (next === 'keys') window.history.replaceState(null, '', '/keys')
    else {
      if (window.location.pathname === '/keys') window.history.replaceState(null, '', '/')
      if (next === 'workspace' && workspace.view === 'videos') workspace.setView('videos')
      else if (window.location.hash.startsWith('#videos')) window.history.replaceState(null, '', window.location.pathname + window.location.search)
    }
  }
  // Study/collaboration drafts survive navigation; the key form unmounts to clear secrets.
  const workspace = useWorkspace(mode, onSignOut)
  const { saving, logout, logoutError, canLeave } = workspace
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">Skip to main content</a>
      <header className="app-header">
        <Brand />
        <Navigation section={section} onNavigate={navigate} showKeys={mode === 'api' && !!username} />
        <div className="header-actions">
          {mode === 'api' && <HealthStatus />}
          {onSignOut && <><span className="text-muted">{username}</span><Button className="button quiet" disabled={saving} onClick={() => void logout()}>Sign out</Button></>}
          {import.meta.env.DEV && <label className="mode-control"><span>Data source</span>
            <select value={mode} disabled={saving} onChange={event => {
              if (canLeave()) onModeChange(event.target.value as Mode)
            }}>
              <option value="demo">Browser demo</option>
              <option value="api">Account workspace</option>
            </select>
          </label>}
        </div>
      </header>
      {logoutError && <p role="alert" className="error">{logoutError}</p>}
      <div className="mode-banner" hidden={section !== 'workspace'}>
        <span className="status-dot" aria-hidden="true" />
        {mode === 'demo'
          ? 'Browser demo · Saved on this device. AI responses are samples.'
          : 'Your workspace · Notes and saved quizzes are private to your account.'}
      </div>

      <div hidden={!collaborationActive}>{mode === 'api' && username
        ? <CollaborationRoutes active={collaborationActive} section={section === 'communities' ? 'communities' : 'discussions'} username={username} />
        : collaborationActive && <main id="main" tabIndex={-1} className="community-hub"><h1>Sign in to access shared discussions</h1><p className="text-muted">Forum posts and responses are shared through the account workspace.</p><Button className="button primary" onClick={() => onModeChange('api')}>Switch to account workspace</Button></main>}</div>
      {section === 'keys' && mode === 'api' && username && <main id="main" tabIndex={-1} className="community-hub"><ApiKeysForum /></main>}
      <WorkspacePage model={workspace} mode={mode} active={section === 'workspace'} onAccountVideos={() => {
        if (canLeave()) { workspace.openVideo(null); onModeChange('api') }
      }} />
    </div>
  )
}
