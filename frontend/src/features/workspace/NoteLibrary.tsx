import { Button } from '../../shared/components/Button'
import { Icon } from '../../shared/components/Icon'
import { noteDate } from '../../shared/utils/format'
import type { Mode } from '../../shared/api/study-client'
import { blankNote } from './useWorkspace'
import type { WorkspaceModel } from './useWorkspace'

export function NoteLibrary({ model, mode }: { model: WorkspaceModel; mode: Mode }) {
  const { libraryOpen, view, notes, quizzes, setView, setSearch, search, saving, notesLoading, openNote, quizzesLoading, notesError, quizzesError, reload, filteredNotes, draft, filteredQuizzes, selectedQuiz, setSelectedQuiz, setLibraryOpen, term } = model
  return (
        <aside id="note-library" tabIndex={-1} className={`library${libraryOpen ? ' is-open' : ''}`} aria-label="Your library">
          <div className="section-heading"><h2>Library</h2><span className="text-muted">{view === 'notes' ? `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}` : `${quizzes.length} ${quizzes.length === 1 ? 'quiz' : 'quizzes'}`}</span></div>
          <div className="library-tabs" aria-label="Library view">
            <button type="button" aria-pressed={view === 'notes'} onClick={() => { setView('notes'); setSearch('') }}>Notes</button>
            <button type="button" aria-pressed={view === 'quizzes'} onClick={() => { setView('quizzes'); setSearch('') }}>Saved quizzes</button>
          </div>
          <label className="search-field"><span className="sr-only">Search {view}</span>
            <input type="search" placeholder={`Search ${view}…`} value={search} onChange={event => setSearch(event.target.value)} />
          </label>
          <Button className="button secondary new-note" type="button" disabled={saving || notesLoading} onClick={() => { openNote(blankNote); setSearch('') }}>
            <Icon name="plus" /> New note
          </Button>
          {(view === 'notes' ? notesLoading : quizzesLoading) && <p className="loading-state" role="status">Loading your {view}…</p>}
          {(view === 'notes' ? notesError : quizzesError) && <div className="error" role="alert">
            <p>{view === 'notes' ? notesError : quizzesError}</p><Button className="button secondary" type="button" onClick={reload}>Retry library</Button>
          </div>}
          <ul className="library-list">
            {view === 'notes' ? filteredNotes.map(note => (
              <li key={note.id}><button className="library-item" aria-label={`Open note ${note.title}`} aria-current={draft.id === note.id ? 'true' : undefined} disabled={saving} onClick={() => openNote(note)}>
                <Icon className="item-icon" name="notes" />
                <span className="item-copy"><strong>{note.title}</strong><small>{note.content.replace(/[#*`>]/g, '').slice(0, 60)}</small><span className="item-meta">{noteDate(note.updated_at)}</span></span>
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
          <div className="library-footer"><span className="status-dot" aria-hidden="true" />{mode === 'demo' ? 'Stored on this device' : 'Backend API mode'}</div>
        </aside>
  )
}
