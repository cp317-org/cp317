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

function currentSection(mode: Mode): Section {
  if (window.location.pathname === '/keys' && mode === 'api') return 'keys'
  if (!/^#videos(?:\/|$)/.test(window.location.hash)) {
    const section = new URLSearchParams(window.location.search).get('section')
    if (section === 'discussions' || section === 'communities') return section
  }
  return 'workspace'
}

export function ApplicationShell({ mode, onModeChange, username, onSignOut }: { mode: Mode; onModeChange: (mode: Mode) => void; username?: string; onSignOut?: () => Promise<void> }) {
  const [section, setSection] = useState<Section>(() => currentSection(mode))
  const previousSection = useRef(section)
  const resumeEditor = useRef(false)
  useEffect(() => {
    if (previousSection.current !== section) {
      const editor = section === 'workspace' && resumeEditor.current ? document.getElementById('note-content') : null
      const focusTarget = editor ?? document.getElementById('main')
      focusTarget?.focus()
      resumeEditor.current = false
    }
    previousSection.current = section
  }, [section])
  useEffect(() => {
    function openLinkedWorkspace() {
      if (/^#videos(?:\/|$)/.test(window.location.hash)) setSection('workspace')
    }
    function restoreSection() { setSection(currentSection(mode)) }
    window.addEventListener('hashchange', openLinkedWorkspace)
    window.addEventListener('popstate', restoreSection)
    return () => {
      window.removeEventListener('hashchange', openLinkedWorkspace)
      window.removeEventListener('popstate', restoreSection)
    }
  }, [mode])
  const collaborationActive = section === 'discussions' || section === 'communities'
  function navigate(next: Section) {
    if (section === next) return
    const url = new URL(window.location.href)
    url.pathname = next === 'keys' ? '/keys' : '/'
    if (next === 'discussions' || next === 'communities') url.searchParams.set('section', next)
    else url.searchParams.delete('section')
    url.hash = next === 'workspace' && workspace.view === 'videos'
      ? (workspace.videoId ? `videos/${workspace.videoId}` : 'videos') : ''
    window.history.pushState({ ...window.history.state, studyMode: mode, workspaceView: workspace.view }, '', url)
    setSection(next)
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
          <span className="mode-indicator">{mode === 'demo' ? 'Browser storage mode' : 'Backend API mode'}</span>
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
      <div hidden={!collaborationActive}>{mode === 'api' && username
        ? <CollaborationRoutes active={collaborationActive} section={section === 'communities' ? 'communities' : 'discussions'} username={username}
            onReturnToNote={workspace.view === 'notes' && (workspace.draft.id || workspace.dirty) ? () => {
              resumeEditor.current = true
              navigate('workspace')
            } : undefined} />
        : collaborationActive && <main id="main" tabIndex={-1} className="community-hub"><h1>Sign in to access shared discussions</h1><p className="text-muted">Forum posts and responses are shared through the account workspace.</p><Button className="button primary" onClick={() => {
          if (canLeave()) onModeChange('api')
        }}>Switch to account workspace</Button></main>}</div>
      {section === 'keys' && mode === 'api' && username && <main id="main" tabIndex={-1} className="community-hub"><ApiKeysForum /></main>}
      <WorkspacePage model={workspace} mode={mode} active={section === 'workspace'} onAccountVideos={() => {
        if (canLeave()) { workspace.openVideo(null); onModeChange('api') }
      }} />
      <footer className="workspace-footer" hidden={section !== 'workspace'}>
        <div className="workspace-footer-brand"><strong>Studyspace</strong><span>Created by AD, DC, EL, GB, GM</span></div>
        <p>{mode === 'demo'
          ? 'Browser demo · Saved on this device. AI responses are samples.'
          : 'Your workspace · Notes and saved quizzes are private to your account.'}</p>
      </footer>
    </div>
  )
}
