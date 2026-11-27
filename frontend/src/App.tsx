import { useState } from 'react'
import { ApiSession } from './app/ApiSession'
import { ApplicationShell } from './app/ApplicationShell'
import type { Mode } from './shared/api/study-client'

export default function App() {
  const [mode, setMode] = useState<Mode>(import.meta.env.DEV && window.location.pathname !== '/keys' && !/^#videos(?:\/|$)/.test(window.location.hash) ? 'demo' : 'api')

  if (mode === 'api') {
    return <ApiSession onDemo={import.meta.env.DEV ? () => setMode('demo') : undefined}>
      {(user, logout) => <ApplicationShell
        key={user.id}
        mode="api"
        onModeChange={setMode}
        username={user.username}
        onSignOut={logout}
      />}
    </ApiSession>
  }

  return <ApplicationShell key={mode} mode={mode} onModeChange={setMode} />
}
