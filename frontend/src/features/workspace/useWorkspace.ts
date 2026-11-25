import { useEffect, useMemo, useState } from 'react'
import { createStudyClient } from '../../shared/api/study-client'
import type { Mode, Note, NoteInput, Quiz, QuizDraft } from '../../shared/api/study-client'

export const blankNote: NoteInput = { title: '', content: '' }
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.'

export function useWorkspace(mode: Mode, onSignOut?: () => Promise<void>) {
  const client = useMemo(() => createStudyClient(mode), [mode])
  const [notes, setNotes] = useState<Note[]>([])
  const [quizzes, setQuizzes] = useState<Quiz[]>([])
  const [openTabs, setOpenTabs] = useState<{ key: string; note: NoteInput }[]>([{ key: 'new-0', note: blankNote }])
  const [activeTab, setActiveTab] = useState('new-0')
  const draft = openTabs.find(tab => tab.key === activeTab)?.note ?? blankNote
  const [view, setView] = useState<'notes' | 'quizzes'>('notes')
  const [selectedQuiz, setSelectedQuiz] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [preview, setPreview] = useState(false)
  const [notesLoading, setNotesLoading] = useState(true)
  const [quizzesLoading, setQuizzesLoading] = useState(true)
  const [notesError, setNotesError] = useState('')
  const [quizzesError, setQuizzesError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [logoutError, setLogoutError] = useState('')
  const [saveStatus, setSaveStatus] = useState('')
  const [saving, setSaving] = useState(false)
  const [revision, setRevision] = useState(0)
  const [libraryOpen, setLibraryOpen] = useState(false)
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
      const first = items[0] ?? blankNote
      const key = first.id ?? 'new-0'
      setOpenTabs([{ key, note: first }])
      setActiveTab(key)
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
    const existing = note.id ? openTabs.find(tab => tab.key === note.id) : undefined
    if (!note.id) {
      const key = `new-${Date.now()}`
      setOpenTabs(current => [...current, { key, note: blankNote }])
      setActiveTab(key)
    } else if (existing) setActiveTab(existing.key)
    else {
      setOpenTabs(current => [...current, { key: note.id!, note }])
      setActiveTab(note.id)
    }
    setLibraryOpen(false)
    setView('notes')
    setPreview(false)
    setSaveStatus('')
    setSaveError('')
  }

  function editNote(changes: Partial<NoteInput>) {
    setOpenTabs(current => current.map(tab => tab.key === activeTab ? { ...tab, note: { ...tab.note, ...changes } } : tab))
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
      setOpenTabs(current => current.map(tab => tab.key === activeTab ? { key: note.id, note } : tab))
      setActiveTab(note.id)
      setSaveStatus(mode === 'demo' ? 'Saved in this browser.' : 'Saved to your account.')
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

  async function logout() {
    if (!onSignOut || !canLeave()) return
    setSaving(true)
    setLogoutError('')
    try { await onSignOut() }
    catch (error) { setLogoutError(errorMessage(error)) }
    finally { setSaving(false) }
  }

  const term = search.trim().toLowerCase()
  const filteredNotes = notes.filter(note => `${note.title} ${note.content}`.toLowerCase().includes(term))
  const filteredQuizzes = quizzes.filter(quiz => quiz.title.toLowerCase().includes(term))
  const words = draft.content.trim() ? draft.content.trim().split(/\s+/).length : 0

  return {
    client, notes, quizzes, draft, openTabs, activeTab, setActiveTab, view, setView, selectedQuiz, setSelectedQuiz,
    search, setSearch, preview, setPreview, notesLoading, quizzesLoading,
    notesError, quizzesError, saveError, logoutError, saveStatus, saving, libraryOpen,
    setLibraryOpen, savedNote, dirty, activeQuiz, canLeave, openNote, editNote,
    saveNote, saveQuiz, reload, logout, term, filteredNotes, filteredQuizzes, words,
  }
}
export type WorkspaceModel = ReturnType<typeof useWorkspace>
