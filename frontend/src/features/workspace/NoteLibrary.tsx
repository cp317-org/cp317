import { useRef, useState } from 'react'
import type { VideoLibrary } from './useVideoLibrary'
import { videoStatus } from './VideoWorkspace'
import { Button } from '../../shared/components/Button'
import { Icon } from '../../shared/components/Icon'
import { noteDate } from '../../shared/utils/format'
import type { Mode } from '../../shared/api/study-client'
import { blankNote } from './useWorkspace'
import type { WorkspaceModel } from './useWorkspace'
import './note-search.css'

function NoteExcerpt({ content, term }: { content: string; term: string }) {
  const match = term ? content.toLowerCase().indexOf(term) : -1
  const plainText = (text: string) => text.replace(/[#*`>]/g, '').replace(/\s+/g, ' ')
  if (match < 0) return plainText(content).trim().slice(0, 60)

  const end = match + term.length
  const before = match <= 16 ? content.slice(0, match) : '…' + content.slice(match - 16, match).replace(/^\S*\s*/, '')
  const after = content.slice(end, end + 44)
  return <>{plainText(before)}<mark>{content.slice(match, end)}</mark>{plainText(after)}{end + 44 < content.length && '…'}</>
}

export function NoteLibrary({ model, mode, videos }: { model: WorkspaceModel; mode: Mode; videos: VideoLibrary }) {
  const { libraryOpen, view, notes, quizzes, setView, setSearch, search, saving, notesLoading, openNote, quizzesLoading, notesError, quizzesError, reload, filteredNotes, draft, filteredQuizzes, selectedQuiz, setSelectedQuiz, setLibraryOpen, term } = model
  const [filter, setFilter] = useState<'all' | 'saved' | 'favorites'>('all')
  const searchField = useRef<HTMLInputElement>(null)
  const showingVideos = view === 'videos'
  function browse(next: typeof view) {
    setView(next)
    setSearch('')
    if (window.matchMedia?.('(max-width: 1100px)').matches) setLibraryOpen(true)
  }
  const count = showingVideos ? videos.rows.length : view === 'notes' ? notes.length : quizzes.length
  const noun = showingVideos ? 'video' : view === 'notes' ? 'note' : 'quiz'
  const matches = videos.rows.filter(video => video.title.toLowerCase().includes(term) &&
    (filter === 'all' || (filter === 'saved' ? video.saved : video.favorite)))
  return (
        <aside id="note-library" tabIndex={-1} className={`library${libraryOpen ? ' is-open' : ''}`} aria-label="Your library"
          onKeyDown={event => { if (libraryOpen && event.key === 'Escape') setLibraryOpen(false) }}>
          <div className="section-heading"><h2>Library</h2><span className="text-muted" aria-live="polite" aria-atomic="true">{view === 'notes' && term && `${filteredNotes.length} of `}{count} {count === 1 ? noun : noun === 'quiz' ? 'quizzes' : noun + 's'}</span></div>
          <div className="library-tabs" aria-label="Library view">
            <button type="button" aria-pressed={view === 'notes'} onClick={() => browse('notes')}>Notes</button>
            <button type="button" aria-pressed={view === 'quizzes'} onClick={() => browse('quizzes')}>Saved quizzes</button>
            <button type="button" aria-pressed={showingVideos} onClick={() => browse('videos')}>Videos</button>
          </div>
          {libraryOpen && <Button className="button quiet library-close" onClick={() => setLibraryOpen(false)}>Close library</Button>}
          <div className={view === 'notes' ? 'search-field note-search' : 'search-field'}>
            <input ref={searchField} type="search" aria-label={`Search ${view}`} placeholder={`Search ${view}…`} value={search} onChange={event => setSearch(event.target.value)} />
            {view === 'notes' && search && <button type="button" className="clear-note-search" aria-label="Clear search" onClick={() => { setSearch(''); searchField.current?.focus() }}><Icon name="close" /></button>}
          </div>
          {showingVideos ? <>
            {mode === 'api' && <>
              <label className="video-filter">Show <select value={filter} onChange={event => setFilter(event.target.value as typeof filter)}>
                <option value="all">All videos</option><option value="saved">Saved videos</option><option value="favorites">Favorites</option>
              </select></label>
              <Button className="button secondary new-note" onClick={() => model.openVideo(null)}><Icon name="plus" /> Create video</Button>
              <ul className="library-list">{matches.map(video => <li key={video.id}><button className="library-item" aria-label={`Open video ${video.title}`}
                aria-current={model.videoId === video.id ? 'true' : undefined} onClick={() => model.openVideo(video.id)}>
                <Icon className="item-icon" name="video" /><span className="item-copy"><strong>{video.title}</strong><small>{videoStatus(video)}{video.favorite ? ' · Favorite' : ''}</small><span className="item-meta">{noteDate(video.created_at)}</span></span>
              </button></li>)}</ul>
              {videos.loading && <p role="status">Loading videos…</p>}
              {!videos.loading && !videos.error && !matches.length && <p className="empty-state">{term || filter !== 'all' ? 'No videos match this view.' : 'Your generated videos will appear here.'}</p>}
            </>}
          </> : <>
          {view === 'notes' && <Button className="button secondary new-note" type="button" disabled={saving || notesLoading} onClick={() => { openNote(blankNote); setSearch('') }}>
            <Icon name="plus" /> New note
          </Button>}
          {(view === 'notes' ? notesLoading : quizzesLoading) && <p className="loading-state" role="status">Loading your {view}…</p>}
          {(view === 'notes' ? notesError : quizzesError) && <div className="error" role="alert">
            <p>{view === 'notes' ? notesError : quizzesError}</p><Button className="button secondary" type="button" onClick={reload}>Retry library</Button>
          </div>}
          <ul className="library-list">
            {view === 'notes' ? filteredNotes.map(note => (
              <li key={note.id}><button className="library-item" aria-label={`Open note ${note.title}`} aria-describedby={term ? `note-excerpt-${note.id}` : undefined} aria-current={draft.id === note.id ? 'true' : undefined} disabled={saving} onClick={() => openNote(note)}>
                <Icon className="item-icon" name="notes" />
                <span className="item-copy"><strong>{note.title}</strong><small id={`note-excerpt-${note.id}`}><NoteExcerpt content={note.content} term={term} /></small><span className="item-meta">{noteDate(note.updated_at)}</span></span>
              </button></li>
            )) : filteredQuizzes.map(quiz => (
              <li key={quiz.id}><button className="library-item" aria-label={`Open quiz ${quiz.title}`} aria-current={selectedQuiz === quiz.id ? 'true' : undefined} onClick={() => { setSelectedQuiz(quiz.id); setLibraryOpen(false) }}>
                <Icon className="item-icon" name="quiz" />
                <span className="item-copy"><strong>{quiz.title}</strong><small>{quiz.questions.length} questions</small><span className="item-meta">{noteDate(quiz.created_at)}</span></span>
              </button></li>
            ))}
          </ul>
          {!(view === 'notes' ? notesLoading || notesError : quizzesLoading || quizzesError) && (view === 'notes' ? filteredNotes : filteredQuizzes).length === 0 && <p className="empty-state">
            {term ? 'No matches. Try a different search.' : view === 'notes' ? 'Your first note starts here.' : 'Generate a quiz from a note, then save it here.'}
          </p>}
          </>}
          <div className="library-footer"><span className="status-dot" aria-hidden="true" />{mode === 'demo' ? 'Stored on this device' : 'Backend API mode'}</div>
        </aside>
  )
}
