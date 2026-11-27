import { Button } from '../../shared/components/Button'
import { useEffect, useRef } from 'react'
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
  return <div className="workspace" hidden={!active}>
    <NoteLibrary model={model} mode={mode} videos={videos} />
    {view === 'videos' ? <VideoWorkspace mode={mode} model={model} library={videos} active={active} onAccountVideos={onAccountVideos} /> : <NoteEditor model={model} active={active} />}
    <StudyPanel hidden={view !== 'notes'} key={`${savedNote?.id ?? 'new'}:${savedNote?.updated_at ?? ''}`} client={client} note={savedNote} ready={Boolean(savedNote) && !dirty && !saving} mode={mode} onOpenVideo={mode === 'demo' ? onAccountVideos : () => model.openVideo(null, savedNote?.id)} onSaveQuiz={saveQuiz}
      onOpenSavedQuiz={id => { model.setSelectedQuiz(id); setView('quizzes'); model.setLibraryOpen(false); document.getElementById('main')?.focus() }} />
    {view === 'quizzes' && <aside className="study-panel" aria-label="Practice guide"><div className="study-heading"><h2>Review your understanding</h2><p>Answer every question, then check the explanations.</p></div><div className="study-content"><p className="panel-hint">{mode === 'demo' ? 'Attempts are saved in this browser.' : 'Attempts are saved to your account.'}</p><Button className="button secondary" onClick={() => setView('notes')}>← Back to your notes</Button></div></aside>}
  </div>
}
