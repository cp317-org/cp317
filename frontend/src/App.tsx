import { useEffect, useState } from 'react'

type Connection = 'checking' | 'connected' | 'unavailable'

const sprintWork = [
  {
    id: 'UI-1 · UI-7',
    title: 'Notes workspace',
    description: 'Create and edit Markdown notes, then find them in your saved library.',
  },
  {
    id: 'UI-2',
    title: 'AI explanations',
    description: 'Ask for clearer explanations of your notes and continue the conversation.',
  },
  {
    id: 'UI-3',
    title: 'Practice quizzes',
    description: 'Generate a quiz from your notes and save it to revisit later.',
  },
]

export default function App() {
  const [connection, setConnection] = useState<Connection>('checking')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setConnection('checking')
    const timeout = setTimeout(() => {
      controller.abort()
      setConnection('unavailable')
    }, 5000)

    async function checkConnection() {
      try {
        const response = await fetch('/api/health/', { signal: controller.signal })
        if (!response.ok) throw new Error('Health check failed')
        const health: unknown = await response.json()
        if (
          typeof health !== 'object' || health === null ||
          !('status' in health) || health.status !== 'ok' ||
          !('database' in health) || health.database !== 'ok'
        ) {
          throw new Error('Unexpected health response')
        }
        if (!controller.signal.aborted) setConnection('connected')
      } catch {
        if (!controller.signal.aborted) setConnection('unavailable')
      } finally {
        clearTimeout(timeout)
      }
    }

    void checkConnection()
    return () => {
      clearTimeout(timeout)
      controller.abort()
    }
  }, [attempt])

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="site-header">
        <span className="wordmark">CP317<span className="wordmark-dot">.</span></span>
        <span className="course-label">Group 12 <span aria-hidden="true">/</span> Software Engineering</span>
      </header>

      <main id="main">
        <section className="intro" aria-labelledby="page-title">
          <p className="eyebrow">Development starter · Sprint 1</p>
          <h1 id="page-title">Build the first<br /><span>study workflow.</span></h1>
          <p className="intro-copy">
            A shared foundation for notes, explanations, and practice.
            Your team can now build the first increment together.
          </p>
        </section>

        <section className={`connection connection--${connection}`} aria-labelledby="connection-title">
          <div className="connection-copy" role="status" aria-live="polite">
            <p className="eyebrow"><span className="status-dot" aria-hidden="true" />Local environment</p>
            <h2 id="connection-title">
              {connection === 'checking' && 'Checking services…'}
              {connection === 'connected' && 'Ready for development'}
              {connection === 'unavailable' && 'Services unavailable'}
            </h2>
            <p>
              {connection === 'checking' && 'Connecting to the Django API and PostgreSQL database.'}
              {connection === 'connected' && 'The Django API and PostgreSQL database are connected.'}
              {connection === 'unavailable' && 'Start the development stack with npm run dev, check the service logs, then retry.'}
            </p>
          </div>
          <button
            type="button"
            disabled={connection === 'checking'}
            onClick={() => setAttempt((previous) => previous + 1)}
          >
            {connection === 'unavailable' ? 'Retry connection' : 'Check connection'}
            <span aria-hidden="true">↗</span>
          </button>
        </section>

        <section className="sprint" aria-labelledby="sprint-title">
          <div className="section-heading">
            <h2 id="sprint-title">What we’re building</h2>
            <span className="scope-label">Sprint 1 scope · Features to implement</span>
          </div>
          <ol className="work-list">
            {sprintWork.map((work, index) => (
              <li key={work.id}>
                <span className="work-number" aria-hidden="true">0{index + 1}</span>
                <div>
                  <h3>{work.title}</h3>
                  <p>{work.description}</p>
                </div>
                <span className="story-id">{work.id}</span>
              </li>
            ))}
          </ol>
        </section>
      </main>

      <footer>
        <span>React + TypeScript <span aria-hidden="true">/</span> Django REST Framework <span aria-hidden="true">/</span> PostgreSQL</span>
        <span>Foundation only. Sprint features are not implemented yet.</span>
      </footer>
    </>
  )
}
