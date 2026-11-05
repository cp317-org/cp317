import { useState } from 'react'
import type { Mode } from './shared/api/study-client'
import { ApiSession } from './app/ApiSession'
import { ApplicationShell } from './app/ApplicationShell'

export default function App() {
  const [mode, setMode] = useState<Mode>('demo')
  if (mode === 'api') return <ApiSession onDemo={() => setMode('demo')}>
    {(user, logout) => <ApplicationShell key={user.id} mode="api" onModeChange={setMode} username={user.username} onSignOut={logout} />}
  </ApiSession>
  return <ApplicationShell key={mode} mode={mode} onModeChange={setMode} />
}
