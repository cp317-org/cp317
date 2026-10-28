import { useEffect, useMemo, useState } from 'react'
import { createStudyClient } from './study-client'
import type { Mode, Note, NoteInput, Quiz, QuizDraft } from './study-client'
import { Markdown } from './Markdown'
import { StudyPanel } from './StudyPanel'
import { QuizView } from './QuizView'
import { HealthStatus } from './HealthStatus'

const blankNote: NoteInput = { title: '', content: '' }
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.'
const noteDate = (date: string) => new Date(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

export default function App() {
  const [mode, setMode] = useState<Mode>('demo')
  return <Workspace key={mode} mode={mode} onModeChange={setMode} />
}

function Workspace({ mode, onModeChange }: { mode: Mode; onModeChange: (mode: Mode) => void }) {
  const client = useMemo(() => createStudyClient(mode), [mode])
  const [notes, setNotes] = useState<Note[]>([])
  const [quizzes, setQuizzes] = useState<Quiz[]>([])
  const [draft, setDraft] = useState<NoteInput>(blankNote)
  const [view, setView] = useState<'notes' | 'quizzes'>('notes')
  const [selectedQuiz, setSelectedQuiz] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [preview, setPreview] = useState(false)
  const [notesLoading, setNotesLoading] = useState(true)
  const [quizzesLoading, setQuizzesLoading] = useState(true)
  const [notesError, setNotesError] = useState('')
  const [quizzesError, setQuizzesError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saveStatus, setSaveStatus] = useState('')
  const [saving, setSaving] = useState(false)
  const [revision, setRevision] = useState(0)
  const savedNote = notes.find(note => note.id === draft.id)
  const dirty = savedNote
    ? draft.title !== savedNote.title || draft.content !== savedNote.content
    : draft.title !== '' || draft.content !== ''
  const activeQuiz = quizzes.find(quiz => quiz.id === selectedQuiz)

  useEffect(() => {
    let active = true
    setNotesLoading(true)
    setQuizzesLoading(true)
    setNotesError('')
    setQuizzesError('')
    setQuizzes([])
    setSelectedQuiz(null)
    void client.listNotes().then(items => {
      if (!active) return
      setNotes(items)
      setDraft(items[0] ?? blankNote)
    }).catch(error => { if (active) setNotesError(errorMessage(error)) })
      .finally(() => { if (active) setNotesLoading(false) })
    void client.listQuizzes().then(items => {
      if (!active) return
      setQuizzes(current => [...current, ...items.filter(item => !current.some(saved => saved.id === item.id))])
      setSelectedQuiz(current => current ?? items[0]?.id ?? null)
    }).catch(error => { if (active) setQuizzesError(errorMessage(error)) })
      .finally(() => { if (active) setQuizzesLoading(false) })
    return () => { active = false }
  }, [client, revision])

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function canLeave() {
    return !saving && (!dirty || window.confirm('Discard the unsaved changes to this note?'))
  }

  function openNote(note: NoteInput) {
    if (note.id === draft.id && note.id) { setView('notes'); return }
    if (!canLeave()) return
    setDraft(note)
    setView('notes')
    setPreview(false)
    setSaveStatus('')
    setSaveError('')
  }

  function editNote(changes: Partial<NoteInput>) {
    setDraft(current => ({ ...current, ...changes }))
    setSaveStatus('')
    setSaveError('')
  }

  async function saveNote() {
    if (saving || !draft.title.trim() || !draft.content.trim()) return
    setSaving(true)
    setSaveError('')
    try {
      const note = await client.saveNote({ ...draft, title: draft.title.trim() })
      setNotes(current => [note, ...current.filter(item => item.id !== note.id)])
      setDraft(note)
      setSaveStatus(mode === 'demo' ? 'Saved in this browser.' : 'Saved to the API.')
    } catch (error) { setSaveError(errorMessage(error)) }
    finally { setSaving(false) }
  }

  async function saveQuiz(quiz: QuizDraft) {
    const saved = await client.saveQuiz(quiz)
    setQuizzes(current => [saved, ...current.filter(item => item.id !== saved.id)])
    setSelectedQuiz(saved.id)
    return saved
  }

  function reload() {
    if (canLeave()) { setSaveError(''); setSaveStatus(''); setRevision(current => current + 1) }
  }

  const term = search.trim().toLowerCase()
  const filteredNotes = notes.filter(note => `${note.title} ${note.content}`.toLowerCase().includes(term))
  const filteredQuizzes = quizzes.filter(quiz => quiz.title.toLowerCase().includes(term))
  const words = draft.content.trim() ? draft.content.trim().split(/\s+/).length : 0

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">Skip to workspace</a>
      <header className="app-header">
        <a className="brand" href="#main" aria-label="Studyspace workspace">
          <span className="brand-mark" aria-hidden="true">s.</span>
          <span className="brand-copy"><strong>Studyspace</strong><span>CP317 / GROUP 12</span></span>
        </a>
        <div className="header-actions">
          {mode === 'api' && <HealthStatus />}
          <label className="mode-control">Data source
            <select value={mode} disabled={saving} onChange={event => {
              if (canLeave()) onModeChange(event.target.value as Mode)
            }}>
              <option value="demo">Browser demo</option>
              <option value="api">Backend API</option>
            </select>
          </label>
        </div>
      </header>
      <div className="mode-banner">
        <span className="status-dot" aria-hidden="true" />
        {mode === 'demo'
          ? 'Demo workspace · Notes and quizzes stay in this browser. AI replies and quiz questions are sample responses.'
          : 'API workspace · Uses your backend. Demo notes are kept separate and are never uploaded automatically.'}
      </div>

      <div className="workspace">
        <aside className="library" aria-label="Your library">
          <div className="section-heading"><h2>Library</h2><span className="text-muted">{view === 'notes' ? notes.length : quizzes.length}</span></div>
          <div className="library-tabs" aria-label="Library view">
            <button type="button" aria-pressed={view === 'notes'} onClick={() => { setView('notes'); setSearch('') }}>Notes</button>
            <button type="button" aria-pressed={view === 'quizzes'} onClick={() => { setView('quizzes'); setSearch('') }}>Saved quizzes</button>
          </div>
          <label className="search-field"><span className="sr-only">Search {view}</span>
            <input type="search" placeholder={`Search ${view}…`} value={search} onChange={event => setSearch(event.target.value)} />
          </label>
          <button className="button primary new-note" type="button" disabled={saving || notesLoading} onClick={() => { openNote(blankNote); setSearch('') }}>
            <span aria-hidden="true">＋</span> New note
          </button>
          {(view === 'notes' ? notesLoading : quizzesLoading) && <p className="loading-state" role="status">Loading your {view}…</p>}
          {(view === 'notes' ? notesError : quizzesError) && <div className="error" role="alert">
            <p>{view === 'notes' ? notesError : quizzesError}</p><button className="button secondary" type="button" onClick={reload}>Retry library</button>
          </div>}
          <ul className="library-list">
            {view === 'notes' ? filteredNotes.map(note => (
              <li key={note.id}><button className="library-item" aria-label={`Open note ${note.title}`} aria-current={draft.id === note.id ? 'true' : undefined} disabled={saving} onClick={() => openNote(note)}>
                <span className="item-icon" aria-hidden="true">≡</span>
                <span className="item-copy"><strong>{note.title}</strong><small>{note.content.replace(/[#*`>]/g, '').slice(0, 60)}</small><span className="item-meta">{noteDate(note.updated_at)}</span></span>
              </button></li>
            )) : filteredQuizzes.map(quiz => (
              <li key={quiz.id}><button className="library-item" aria-label={`Open quiz ${quiz.title}`} aria-current={selectedQuiz === quiz.id ? 'true' : undefined} onClick={() => setSelectedQuiz(quiz.id)}>
                <span className="item-icon" aria-hidden="true">?</span>
                <span className="item-copy"><strong>{quiz.title}</strong><small>{quiz.questions.length} questions</small><span className="item-meta">{noteDate(quiz.created_at)}</span></span>
              </button></li>
            ))}
          </ul>
          {!(view === 'notes' ? notesLoading || notesError : quizzesLoading || quizzesError) && (view === 'notes' ? filteredNotes : filteredQuizzes).length === 0 && <p className="empty-state">
            {term ? 'No matches. Try a different search.' : view === 'notes' ? 'Your first note starts here.' : 'Generate a quiz from a note, then save it here.'}
          </p>}
          <div className="library-footer"><span className="status-dot" aria-hidden="true" />{mode === 'demo' ? 'Stored on this device' : 'Backend API mode'}</div>
        </aside>

        <main id="main" className="editor-panel" tabIndex={-1}>
          <header className="editor-header">
            <div className="breadcrumb"><span>Workspace</span><span aria-hidden="true">/</span><strong>{view === 'notes' ? 'Notes' : 'Practice'}</strong></div>
            {view === 'notes' && <button className="button primary" type="button" disabled={saving || notesLoading || !dirty || !draft.title.trim() || !draft.content.trim()} onClick={() => void saveNote()}>{saving ? 'Saving…' : 'Save note'}</button>}
          </header>
          {view === 'notes' ? <>
            <div className="note-heading">
              <h1 className="sr-only">Notes workspace</h1>
              <p className="eyebrow">{draft.id ? 'YOUR NOTES' : 'A FRESH PAGE'}</p>
              <label className="sr-only" htmlFor="note-title">Note title</label>
              <input id="note-title" className="note-title" value={draft.title} disabled={saving || notesLoading} maxLength={200} placeholder="Untitled note" onChange={event => editNote({ title: event.target.value })} />
              <div className="note-meta">{savedNote ? `Last saved ${noteDate(savedNote.updated_at)}` : 'Give your note a title and start writing.'}{dirty && <span className="unsaved-indicator">Unsaved changes</span>}</div>
            </div>
            <div className="editor-tabs" aria-label="Editor view">
              <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>Write</button>
              <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>Preview</button>
              <span>Markdown supported</span>
            </div>
            {saveError && <div className="error" role="alert">{saveError} Your changes are still in the editor.</div>}
            {saveStatus && <p className="notice" role="status">{saveStatus}</p>}
            {preview ? <article className="markdown-preview note-preview" aria-label="Note preview"><Markdown>{draft.content || '*Nothing to preview yet. Start writing a note.*'}</Markdown></article>
              : <><label className="sr-only" htmlFor="note-content">Markdown note</label><textarea id="note-content" className="markdown-input" value={draft.content} disabled={saving || notesLoading} maxLength={100000} spellCheck placeholder={'# What are you learning?\n\nWrite your notes here. Use **bold**, lists, and headings to organize your thoughts.'} onChange={event => editNote({ content: event.target.value })} /></>}
            <div className="editor-footer"><span>{words} {words === 1 ? 'word' : 'words'}</span><span>{dirty ? 'Save to keep your changes' : draft.id ? 'All changes saved' : 'Ready when you are'}</span></div>
          </> : <div className="saved-quiz-content">
            {activeQuiz ? <><p className="eyebrow">SAVED PRACTICE</p><h1>{activeQuiz.title}</h1><p className="text-muted">{activeQuiz.questions.length} questions · Saved {noteDate(activeQuiz.created_at)}</p><QuizView key={activeQuiz.id} quiz={activeQuiz} /></>
              : <div className="empty-state"><span className="empty-icon" aria-hidden="true">?</span><h1>Your practice library</h1><p>Save a quiz from a note to revisit it here.</p><button className="button secondary" onClick={() => setView('notes')}>Go to notes</button></div>}
          </div>}
        </main>

        <StudyPanel hidden={view !== 'notes'} key={`${savedNote?.id ?? 'new'}:${savedNote?.updated_at ?? ''}`} client={client} note={savedNote} ready={Boolean(savedNote) && !dirty && !saving} mode={mode} onSaveQuiz={saveQuiz} />
        {view === 'quizzes' && <aside className="study-panel" aria-label="Practice guide"><div className="study-heading"><p className="eyebrow">PRACTICE GUIDE</p><h2>Review your understanding</h2><p>Answer every question, then check the explanations.</p></div><div className="study-content"><p className="panel-hint">Answers are checked in your browser. Your attempt is not saved.</p><button className="button secondary" onClick={() => setView('notes')}>← Back to your notes</button></div></aside>}
      </div>
    </div>
  )
}
