import { Button } from '../../shared/components/Button'
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import type { Mode } from '../../shared/api/study-client'
import { NoteLibrary } from './NoteLibrary'
import { NoteEditor } from './NoteEditor'
import { StudyPanel } from './StudyPanel'
import { useVideoLibrary } from './useVideoLibrary'
import { VideoWorkspace } from './VideoWorkspace'
import type { WorkspaceModel } from './useWorkspace'

export function WorkspacePage({ model, mode, active, onAccountVideos }: { model: WorkspaceModel; mode: Mode; active: boolean; onAccountVideos: () => void }) {
  const { view, savedNote, dirty, saving, client, saveQuiz, setView, libraryOpen } = model
  const videos = useVideoLibrary(mode === 'api' && active && view === 'videos')
  const previousLibraryOpen = useRef(libraryOpen)
  const previousVideo = useRef(view === 'videos' ? model.videoId ?? 'new' : undefined)
  const [paneSizes, setPaneSizes] = useState({ library: 248, study: 320, libraryHeight: 210, editorHeight: 560 })
  useEffect(() => {
    const next = view === 'videos' ? model.videoId ?? 'new' : undefined
    if (active && next && next !== previousVideo.current && !libraryOpen) document.getElementById('main')?.focus()
    previousVideo.current = next
  }, [active, view, model.videoId, libraryOpen])
  useEffect(() => {
    if (active && previousLibraryOpen.current !== libraryOpen) {
      document.getElementById(libraryOpen ? 'note-library' : 'main')?.focus()
    }
    previousLibraryOpen.current = libraryOpen
  }, [active, libraryOpen])
  function resizePane(boundary: 'library' | 'study', event: ReactPointerEvent<HTMLDivElement>) {
    const compact = window.innerWidth <= 1100
    const stacked = window.innerWidth <= 860
    const start = stacked || (compact && boundary === 'library') ? event.clientY : event.clientX
    const initial = boundary === 'library'
      ? (stacked || compact ? paneSizes.libraryHeight : paneSizes.library)
      : (stacked ? paneSizes.editorHeight : paneSizes.study)
    const target = event.currentTarget
    target.setPointerCapture?.(event.pointerId)
    const move = (next: PointerEvent) => {
      const delta = (stacked || (compact && boundary === 'library') ? next.clientY : next.clientX) - start
      const minimum = boundary === 'library' && !(stacked || compact) ? 180 : 140
      const maximum = boundary === 'library' && !(stacked || compact) ? 420 : 1000
      const growsTowardPointer = boundary === 'library' || stacked
      const value = Math.max(minimum, Math.min(maximum, initial + (growsTowardPointer ? delta : -delta)))
      setPaneSizes(current => boundary === 'library'
        ? { ...current, ...(stacked || compact ? { libraryHeight: value } : { library: value }) }
        : { ...current, ...(stacked ? { editorHeight: value } : { study: value }) })
    }
    const stop = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', stop)
      target.removeEventListener('pointercancel', stop)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', stop, { once: true })
    target.addEventListener('pointercancel', stop, { once: true })
  }
  function divider(boundary: 'library' | 'study', label: string) {
    const horizontal = window.innerWidth <= 860 || (window.innerWidth <= 1100 && boundary === 'library')
    return <div className={`pane-divider pane-divider-${boundary}`} role="separator" tabIndex={0}
      aria-label={`Resize ${label}`} aria-orientation={horizontal ? 'horizontal' : 'vertical'} onPointerDown={event => resizePane(boundary, event)}
      onKeyDown={event => {
        const forward = horizontal ? ['ArrowDown', 'ArrowRight'] : ['ArrowRight', 'ArrowDown']
        const backward = horizontal ? ['ArrowUp', 'ArrowLeft'] : ['ArrowLeft', 'ArrowUp']
        if (![...forward, ...backward].includes(event.key)) return
        event.preventDefault()
        const delta = (forward.includes(event.key) ? 20 : -20) * (boundary === 'study' && window.innerWidth > 860 ? -1 : 1)
        const stacked = window.innerWidth <= 860
        setPaneSizes(current => boundary === 'library'
          ? stacked || window.innerWidth <= 1100
            ? { ...current, libraryHeight: Math.max(140, Math.min(1000, current.libraryHeight + delta)) }
            : { ...current, library: Math.max(180, Math.min(420, current.library + delta)) }
          : stacked
            ? { ...current, editorHeight: Math.max(240, Math.min(1000, current.editorHeight + delta)) }
            : { ...current, study: Math.max(140, Math.min(1000, current.study + delta)) })
      }} />
  }
  return <div className="workspace" hidden={!active} style={{ '--library-pane-width': `${paneSizes.library}px`, '--study-pane-width': `${paneSizes.study}px`, '--library-pane-height': `${paneSizes.libraryHeight}px`, '--editor-pane-height': `${paneSizes.editorHeight}px` } as CSSProperties}>
    <NoteLibrary model={model} mode={mode} videos={videos} />
    {divider('library', 'library pane')}
    {view === 'videos' ? <VideoWorkspace mode={mode} model={model} library={videos} active={active} onAccountVideos={onAccountVideos} /> : <NoteEditor model={model} active={active} />}
    {divider('study', 'study pane')}
    <StudyPanel hidden={view !== 'notes'} key={`${savedNote?.id ?? 'new'}:${savedNote?.updated_at ?? ''}`} client={client} note={savedNote} ready={Boolean(savedNote) && !dirty && !saving} mode={mode} onOpenVideo={mode === 'demo' ? onAccountVideos : () => model.openVideo(null, savedNote?.id)} onSaveQuiz={saveQuiz}
      onOpenSavedQuiz={id => { model.setSelectedQuiz(id); setView('quizzes'); model.setLibraryOpen(false); document.getElementById('main')?.focus() }} />
    {view === 'quizzes' && <aside className="study-panel" aria-label="Practice guide"><div className="study-heading"><h2>Review your understanding</h2><p>Answer every question, then check the explanations.</p></div><div className="study-content"><p className="panel-hint">{mode === 'demo' ? 'Attempts are saved in this browser.' : 'Attempts are saved to your account.'}</p><Button className="button secondary" onClick={() => setView('notes')}>← Back to your notes</Button></div></aside>}
  </div>
}
