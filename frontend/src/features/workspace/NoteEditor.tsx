import { Button } from '../../shared/components/Button'
import { useLayoutEffect, useRef } from 'react'
import { Icon } from '../../shared/components/Icon'
import { Markdown } from '../../shared/components/Markdown'
import { noteDate } from '../../shared/utils/format'
import { SavedQuizPractice } from './SavedQuizPractice'
import type { WorkspaceModel } from './useWorkspace'

export function NoteEditor({ model, active }: { model: WorkspaceModel; active: boolean }) {
  const { view, saving, notesLoading, dirty, draft, saveNote, savedNote, editNote, preview, setPreview, saveError, saveStatus, words, activeQuiz, setView } = model
  const markdownField = useRef<HTMLTextAreaElement>(null)
  const saveLabel = savedNote && !dirty && !saving && !notesLoading ? 'Saved' : 'Not saved'
  useLayoutEffect(() => {
    const field = markdownField.current
    if (!field || view !== 'notes' || preview) return
    const fitContent = () => {
      field.style.height = 'auto'
      field.style.height = `${field.scrollHeight}px`
    }
    fitContent()
    if (typeof ResizeObserver === 'undefined') return
    let previousWidth = field.clientWidth
    const observer = new ResizeObserver(() => {
      if (field.clientWidth !== previousWidth) {
        previousWidth = field.clientWidth
        fitContent()
      }
    })
    observer.observe(field)
    return () => observer.disconnect()
  }, [draft.content, preview, view])
  return (
        <main id={active ? 'main' : undefined} className="editor-panel" tabIndex={-1}>
          <header className="editor-header">
            {view === 'notes' && <div className="editor-header-controls">
              <div className="editor-tabs" aria-label="Editor view">
                <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>Write</button>
                <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>Preview</button>
              </div>
            </div>}
            {view === 'notes' && <span className={`note-save-state${saveLabel === 'Saved' ? ' is-saved' : ''}`} role="status">{saveLabel}</span>}
            <div className="editor-actions">
              {view === 'notes' && <>
                <a className="button quiet study-shortcut" href="#study-tools">Study tools</a>
                <Button className="button primary" type="button" disabled={saving || notesLoading || !dirty || !draft.title.trim() || !draft.content.trim()} onClick={() => void saveNote()}>{saving ? 'Saving…' : 'Save note'}</Button>
              </>}
            </div>
          </header>
          {view === 'notes' && <nav className="note-tabs" role="tablist" aria-label="Open notes">
            {model.openTabs.map(tab => <div className={`note-tab${tab.key === model.activeTabKey ? ' is-active' : ''}`} key={tab.key}>
              <button type="button" role="tab" aria-selected={tab.key === model.activeTabKey} onClick={() => model.selectNoteTab(tab.key)}>{tab.note.title.trim() || 'Untitled'}</button>
              <button type="button" className="note-tab-close" aria-label={`Close ${tab.note.title.trim() || 'Untitled'}`} onClick={() => model.closeNoteTab(tab.key)}>×</button>
            </div>)}
          </nav>}
          {view === 'notes' ? <>
            <div className="note-heading">
              <label className="sr-only" htmlFor="note-title">Note title</label>
              <input id="note-title" className="note-title" value={draft.title} disabled={saving || notesLoading} maxLength={200} placeholder="Untitled note" onChange={event => editNote({ title: event.target.value })} />
            </div>
            {saveError && <div className="error" role="alert">{saveError} Your changes are still in the editor.</div>}
            {saveStatus && <p className="notice" role="status">{saveStatus}</p>}
            {preview ? <article className="markdown-preview note-preview" aria-label="Note preview"><Markdown>{draft.content || '*Nothing to preview yet. Start writing a note.*'}</Markdown></article>
              : <><label className="sr-only" htmlFor="note-content">Markdown note</label><textarea ref={markdownField} id="note-content" className="markdown-input" value={draft.content} disabled={saving || notesLoading} maxLength={100000} spellCheck placeholder={'# What are you learning?\n\nWrite your notes here. Use **bold**, lists, and headings to organize your thoughts.'} onChange={event => editNote({ content: event.target.value })} /></>}
            <div className="editor-footer"><span>{words} {words === 1 ? 'word' : 'words'}</span><span className="markdown-support"><Icon name="markdown" />Markdown supported</span><span>{dirty ? 'Save to keep your changes' : draft.id ? 'All changes saved' : 'Ready when you are'}</span></div>
          </> : <div className="saved-quiz-content">
            {activeQuiz ? <><h1>{activeQuiz.title}</h1><p className="text-muted">{activeQuiz.questions.length} questions · Saved {noteDate(activeQuiz.created_at)}</p><SavedQuizPractice key={activeQuiz.id} quiz={activeQuiz} client={model.client} /></>
              : <div className="empty-state"><span className="empty-icon" aria-hidden="true">?</span><h1>Your practice library</h1><p>Save a quiz from a note to revisit it here.</p><Button className="button secondary" onClick={() => setView('notes')}>Go to notes</Button></div>}
          </div>}
        </main>
  )
}
