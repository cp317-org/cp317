import { useState } from 'react'
import { ApiSession } from './app/ApiSession'
import { ApplicationShell } from './app/ApplicationShell'
import type { Mode } from './shared/api/study-client'

export default function App() {
  const [mode, setMode] = useState<Mode>(() => import.meta.env.DEV &&
    window.history.state?.studyMode !== 'api' && window.location.pathname !== '/keys' &&
    !/^#videos(?:\/|$)/.test(window.location.hash) ? 'demo' : 'api')

  function changeMode(next: Mode) {
    const url = new URL(window.location.href)
    if (next === 'demo') {
      url.pathname = '/'
      url.hash = ''
    }
    window.history.replaceState({ studyMode: next }, '', url)
    setMode(next)
  }

  if (mode === 'api') {
    return <ApiSession onDemo={import.meta.env.DEV ? () => changeMode('demo') : undefined}>
      {(user, logout) => <ApplicationShell
        key={user.id}
        mode="api"
        onModeChange={changeMode}
        username={user.username}
        onSignOut={logout}
      />}
    </ApiSession>
  }

  return <ApplicationShell key={mode} mode={mode} onModeChange={changeMode} />
}
