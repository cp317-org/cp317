import { Button } from '../shared/components/Button'
import { useState } from 'react'
import type { Mode } from '../shared/api/study-client'
import { Brand } from '../shared/components/Brand'
import { Navigation } from '../shared/components/Navigation'
import type { Section } from '../shared/components/Navigation'
import { HealthStatus } from './HealthStatus'
import { WorkspacePage, useWorkspace } from '../features/workspace'
import { CollaborationRoutes } from './CollaborationRoutes'

export function ApplicationShell({ mode, onModeChange, username, onSignOut }: { mode: Mode; onModeChange: (mode: Mode) => void; username?: string; onSignOut?: () => Promise<void> }) {
  const [section, setSection] = useState<Section>('workspace')
  // Keep each feature mounted while navigating so drafts and local data survive.
  const workspace = useWorkspace(mode, onSignOut)
  const { saving, logout, logoutError, canLeave } = workspace
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">Skip to workspace</a>
      <header className="app-header">
        <Brand />
        <Navigation section={section} onNavigate={setSection} />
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

      <div hidden={section === 'workspace'}>{mode === 'api' && username
        ? <CollaborationRoutes active={section !== 'workspace'} section={section === 'communities' ? 'communities' : 'discussions'} username={username} />
        : section !== 'workspace' && <main id="main" tabIndex={-1} className="community-hub"><h1>Sign in to access shared discussions</h1><p className="text-muted">Forum posts and responses are shared through the account workspace.</p><Button className="button primary" onClick={() => onModeChange('api')}>Switch to account workspace</Button></main>}</div>
      <WorkspacePage model={workspace} mode={mode} active={section === 'workspace'} />
    </div>
  )
}
