import { Button } from '../../shared/components/Button'
import { Icon } from '../../shared/components/Icon'
import { Markdown } from '../../shared/components/Markdown'
import { noteDate } from '../../shared/utils/format'
import { QuizView } from './QuizView'
import type { WorkspaceModel } from './useWorkspace'

export function NoteEditor({ model, active }: { model: WorkspaceModel; active: boolean }) {
  const { view, libraryOpen, setLibraryOpen, saving, notesLoading, dirty, draft, openTabs, activeTab, setActiveTab, saveNote, savedNote, editNote, preview, setPreview, saveError, saveStatus, words, activeQuiz, setView } = model
  return (
        <main id={active ? 'main' : undefined} className="editor-panel" tabIndex={-1}>
          <header className="editor-header">
            <div className="breadcrumb"><span>Workspace</span><span aria-hidden="true">/</span>{view === 'notes' ? <h1>Notes</h1> : <strong>Practice</strong>}</div>
            <div className="editor-actions">
              <Button className="button secondary library-toggle" aria-controls="note-library" aria-expanded={libraryOpen} onClick={() => setLibraryOpen(value => !value)}>Library</Button>
              {view === 'notes' && <>
                <a className="button quiet study-shortcut" href="#study-tools">Study tools</a>
                <Button className="button primary" type="button" disabled={saving || notesLoading || !dirty || !draft.title.trim() || !draft.content.trim()} onClick={() => void saveNote()}>{saving ? 'Saving…' : 'Save note'}</Button>
              </>}
            </div>
          </header>
          {view === 'notes' ? <>
            <div className="note-tabs" role="tablist" aria-label="Open notes">
              {openTabs.map(tab => <button key={tab.key} type="button" role="tab" aria-selected={tab.key === activeTab} onClick={() => setActiveTab(tab.key)} title={tab.note.title || 'Untitled note'}>{tab.note.title || 'Untitled note'}{tab.key === activeTab && dirty ? ' •' : ''}</button>)}
            </div>
            <div className="note-heading">
              <label className="sr-only" htmlFor="note-title">Note title</label>
              <input id="note-title" className="note-title" value={draft.title} disabled={saving || notesLoading} maxLength={200} placeholder="Untitled note" onChange={event => editNote({ title: event.target.value })} />
              <div className="note-meta">{savedNote ? `Last saved ${noteDate(savedNote.updated_at)}` : 'Give your note a title and start writing.'}{dirty && <span className="unsaved-indicator">Unsaved changes</span>}</div>
            </div>
            <div className="editor-tabs" aria-label="Editor view">
              <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>Write</button>
              <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>Preview</button>
              <span><Icon name="markdown" />Markdown supported</span>
            </div>
            {saveError && <div className="error" role="alert">{saveError} Your changes are still in the editor.</div>}
            {saveStatus && <p className="notice" role="status">{saveStatus}</p>}
            {preview ? <article className="markdown-preview note-preview" aria-label="Note preview"><Markdown>{draft.content || '*Nothing to preview yet. Start writing a note.*'}</Markdown></article>
              : <><label className="sr-only" htmlFor="note-content">Markdown note</label><textarea id="note-content" className="markdown-input" value={draft.content} disabled={saving || notesLoading} maxLength={100000} spellCheck placeholder={'# What are you learning?\n\nWrite your notes here. Use **bold**, lists, and headings to organize your thoughts.'} onChange={event => editNote({ content: event.target.value })} /></>}
            <div className="editor-footer"><span>{words} {words === 1 ? 'word' : 'words'}</span><span>{dirty ? 'Save to keep your changes' : draft.id ? 'All changes saved' : 'Ready when you are'}</span></div>
          </> : <div className="saved-quiz-content">
            {activeQuiz ? <><h1>{activeQuiz.title}</h1><p className="text-muted">{activeQuiz.questions.length} questions · Saved {noteDate(activeQuiz.created_at)}</p><QuizView key={activeQuiz.id} quiz={activeQuiz} /></>
              : <div className="empty-state"><span className="empty-icon" aria-hidden="true">?</span><h1>Your practice library</h1><p>Save a quiz from a note to revisit it here.</p><Button className="button secondary" onClick={() => setView('notes')}>Go to notes</Button></div>}
          </div>}
        </main>
  )
}
