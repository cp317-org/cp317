import { useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { Button } from '../../shared/components/Button'
import type { Mode } from '../../shared/api/study-client'
import { NoteLibrary } from './NoteLibrary'
import { NoteEditor } from './NoteEditor'
import { StudyPanel } from './StudyPanel'
import type { WorkspaceModel } from './useWorkspace'

export function WorkspacePage({ model, mode, active }: { model: WorkspaceModel; mode: Mode; active: boolean }) {
  const { view, savedNote, dirty, saving, client, saveQuiz, setView } = model
  const workspaceRef = useRef<HTMLDivElement>(null)
  const [libraryWidth, setLibraryWidth] = useState(248)
  const [studyWidth, setStudyWidth] = useState(320)
  function resize(which: 'library' | 'study', event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const move = (moveEvent: PointerEvent) => {
      const bounds = workspaceRef.current?.getBoundingClientRect()
      if (!bounds) return
      if (which === 'library') setLibraryWidth(Math.max(180, Math.min(400, moveEvent.clientX - bounds.left - 24)))
      else setStudyWidth(Math.max(240, Math.min(440, bounds.right - moveEvent.clientX - 24)))
    }
    const stop = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
  }
  return <div ref={workspaceRef} className="workspace" style={{ '--library-width': `${libraryWidth}px`, '--study-width': `${studyWidth}px` } as CSSProperties} hidden={!active}>
    <NoteLibrary model={model} mode={mode} />
    <div className="pane-resizer" role="separator" aria-label="Resize library pane" onPointerDown={event => resize('library', event)} />
    <NoteEditor model={model} active={active} />
    <div className="pane-resizer" role="separator" aria-label="Resize study tools pane" onPointerDown={event => resize('study', event)} />
    <StudyPanel hidden={view !== 'notes'} key={`${savedNote?.id ?? 'new'}:${savedNote?.updated_at ?? ''}`} client={client} note={savedNote} ready={Boolean(savedNote) && !dirty && !saving} mode={mode} onSaveQuiz={saveQuiz} />
    {view === 'quizzes' && <aside className="study-panel" aria-label="Practice guide"><div className="study-heading"><h2>Review your understanding</h2><p>Answer every question, then check the explanations.</p></div><div className="study-content"><p className="panel-hint">This is practice. Your score is not saved.</p><Button className="button secondary" onClick={() => setView('notes')}>← Back to your notes</Button></div></aside>}
  </div>
}
