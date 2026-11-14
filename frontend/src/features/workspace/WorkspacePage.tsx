import { Button } from '../../shared/components/Button'
import { useEffect, useRef } from 'react'
import type { Mode } from '../../shared/api/study-client'
import { NoteLibrary } from './NoteLibrary'
import { NoteEditor } from './NoteEditor'
import { StudyPanel } from './StudyPanel'
import type { WorkspaceModel } from './useWorkspace'

export function WorkspacePage({ model, mode, active }: { model: WorkspaceModel; mode: Mode; active: boolean }) {
  const { view, savedNote, dirty, saving, client, saveQuiz, setView, libraryOpen } = model
  const previousLibraryOpen = useRef(libraryOpen)
  useEffect(() => {
    if (active && previousLibraryOpen.current !== libraryOpen) {
      document.getElementById(libraryOpen ? 'note-library' : 'main')?.focus()
    }
    previousLibraryOpen.current = libraryOpen
  }, [active, libraryOpen])
  return <div className="workspace" hidden={!active}>
    <NoteLibrary model={model} mode={mode} />
    <NoteEditor model={model} active={active} />
    <StudyPanel hidden={view !== 'notes'} key={`${savedNote?.id ?? 'new'}:${savedNote?.updated_at ?? ''}`} client={client} note={savedNote} ready={Boolean(savedNote) && !dirty && !saving} mode={mode} onSaveQuiz={saveQuiz} />
    {view === 'quizzes' && <aside className="study-panel" aria-label="Practice guide"><div className="study-heading"><h2>Review your understanding</h2><p>Answer every question, then check the explanations.</p></div><div className="study-content"><p className="panel-hint">This is practice. Your score is not saved.</p><Button className="button secondary" onClick={() => setView('notes')}>← Back to your notes</Button></div></aside>}
  </div>
}
