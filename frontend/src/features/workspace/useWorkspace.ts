import { useEffect, useMemo, useRef, useState } from 'react'
import { createStudyClient } from '../../shared/api/study-client'
import type { Mode, Note, NoteInput, Quiz, QuizDraft } from '../../shared/api/study-client'

type WorkspaceView = 'notes' | 'quizzes' | 'videos'
export type OpenNoteTab = { key: string; note: NoteInput }

function videoFromHash() {
  const match = window.location.hash.match(/^#videos(?:\/(.*))?$/)
  return match ? match[1] || null : undefined
}

function navigateView(view: WorkspaceView, video: string | null) {
  const url = new URL(window.location.href)
  if (view === 'videos') url.hash = video ? `videos/${video}` : 'videos'
  else if (videoFromHash() !== undefined) url.hash = ''
  const state = { ...window.history.state, workspaceView: view }
  if (url.href !== window.location.href) window.history.pushState(state, '', url)
  else window.history.replaceState(state, '', url)
}

export const blankNote: NoteInput = { title: '', content: '' }
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.'

export function useWorkspace(mode: Mode, onSignOut?: () => Promise<void>) {
  const client = useMemo(() => createStudyClient(mode), [mode])
  const [notes, setNotes] = useState<Note[]>([])
  const [quizzes, setQuizzes] = useState<Quiz[]>([])
  const [draft, setDraft] = useState<NoteInput>(blankNote)
  const [openTabs, setOpenTabs] = useState<OpenNoteTab[]>([])
  const [activeTabKey, setActiveTabKey] = useState('')
  const nextTabId = useRef(0)
  const [view, selectView] = useState<WorkspaceView>(() => {
    if (mode === 'api' && videoFromHash() !== undefined) return 'videos'
    return window.history.state?.workspaceView === 'quizzes' ? 'quizzes' : 'notes'
  })
  const [videoId, selectVideo] = useState<string | null>(() => videoFromHash() ?? null)
  const [videoNoteId, setVideoNoteId] = useState<string | null>(null)
  const [selectedQuiz, selectQuiz] = useState<string | null>(null)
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
    selectQuiz(null)
    void client.listNotes().then(items => {
      if (!active) return
      setNotes(items)
      const initialNote = items.find(note => note.id === window.history.state?.selectedNote) ?? items[0] ?? blankNote
      const initialKey = initialNote.id ? `note-${initialNote.id}` : `draft-${++nextTabId.current}`
      setDraft(initialNote)
      setOpenTabs([{ key: initialKey, note: initialNote }])
      setActiveTabKey(initialKey)
    }).catch(error => { if (active) setNotesError(errorMessage(error)) })
      .finally(() => { if (active) setNotesLoading(false) })
    void client.listQuizzes().then(items => {
      if (!active) return
      setQuizzes(current => [...current, ...items.filter(item => !current.some(saved => saved.id === item.id))])
      const restored = items.find(quiz => quiz.id === window.history.state?.selectedQuiz)
      selectQuiz(current => current ?? restored?.id ?? items[0]?.id ?? null)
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

  useEffect(() => {
    function readLocation() {
      const id = videoFromHash()
      if (id !== undefined) {
        selectVideo(id)
        selectView('videos')
        setVideoNoteId(null)
        setSearch('')
        setLibraryOpen(false)
      } else if (window.location.hash === '' || window.location.hash === '#study-tools') {
        selectView(window.location.hash === '' && window.history.state?.workspaceView === 'quizzes' ? 'quizzes' : 'notes')
      }
    }
    window.addEventListener('hashchange', readLocation)
    window.addEventListener('popstate', readLocation)
    return () => {
      window.removeEventListener('hashchange', readLocation)
      window.removeEventListener('popstate', readLocation)
    }
  }, [])

  function setView(next: WorkspaceView) {
    selectView(next)
    navigateView(next, videoId)
  }

  function setSelectedQuiz(id: string) {
    selectQuiz(id)
    window.history.replaceState({ ...window.history.state, selectedQuiz: id }, '')
  }

  function openVideo(id: string | null, fromNote: string | null = null) {
    selectView('videos')
    selectVideo(id)
    setVideoNoteId(fromNote)
    setLibraryOpen(false)
    setSearch('')
    navigateView('videos', id)
  }

  function canLeave() {
    return !saving && (!dirty || window.confirm('Discard the unsaved changes to this note?'))
  }

  function openNote(note: NoteInput) {
    if (note.id === draft.id && note.id) { setView('notes'); setLibraryOpen(false); return }
    const existing = note.id ? openTabs.find(tab => tab.note.id === note.id) : undefined
    const nextKey = existing?.key ?? (note.id ? `note-${note.id}` : `draft-${++nextTabId.current}`)
    setOpenTabs(current => {
      const synced = current.map(tab => tab.key === activeTabKey ? { ...tab, note: draft } : tab)
      return existing ? synced : [...synced, { key: nextKey, note }]
    })
    setLibraryOpen(false)
    setDraft(existing?.note ?? note)
    setActiveTabKey(nextKey)
    const selected = existing?.note ?? note
    window.history.replaceState({ ...window.history.state, selectedNote: selected.id ?? null }, '')
    setView('notes')
    setPreview(false)
    setSaveStatus('')
    setSaveError('')
  }

  function createNewNote() {
    const key = `draft-${++nextTabId.current}`
    setOpenTabs(current => [...current.map(tab => tab.key === activeTabKey ? { ...tab, note: draft } : tab), { key, note: blankNote }])
    setActiveTabKey(key)
    setDraft(blankNote)
    setLibraryOpen(false)
    window.history.replaceState({ ...window.history.state, selectedNote: null }, '')
    setView('notes')
    setPreview(false)
    setSaveStatus('')
    setSaveError('')
  }

  function selectNoteTab(key: string) {
    if (key === activeTabKey) return
    const selected = openTabs.find(tab => tab.key === key)
    if (!selected) return
    setOpenTabs(current => current.map(tab => tab.key === activeTabKey ? { ...tab, note: draft } : tab))
    setActiveTabKey(key)
    setDraft(selected.note)
    window.history.replaceState({ ...window.history.state, selectedNote: selected.note.id ?? null }, '')
    setLibraryOpen(false)
    setView('notes')
    setPreview(false)
    setSaveStatus('')
    setSaveError('')
  }

  function closeNoteTab(key: string) {
    const closing = openTabs.find(tab => tab.key === key)
    if (!closing || !openTabs.length) return
    const closingSaved = closing.note.id ? notes.find(note => note.id === closing.note.id) : undefined
    const closingDirty = key === activeTabKey ? dirty : closingSaved
      ? closing.note.title !== closingSaved.title || closing.note.content !== closingSaved.content
      : Boolean(closing.note.title || closing.note.content)
    if (closingDirty && !window.confirm('Discard the unsaved changes to this note?')) return
    const remaining = openTabs.filter(tab => tab.key !== key)
    if (key !== activeTabKey) {
      setOpenTabs(remaining.map(tab => tab.key === activeTabKey ? { ...tab, note: draft } : tab))
      return
    }
    if (!remaining.length) {
      const newKey = `draft-${++nextTabId.current}`
      remaining.push({ key: newKey, note: blankNote })
    }
    const oldIndex = openTabs.findIndex(tab => tab.key === key)
    const next = remaining[Math.min(oldIndex, remaining.length - 1)]
    setOpenTabs(remaining)
    setActiveTabKey(next.key)
    setDraft(next.note)
    window.history.replaceState({ ...window.history.state, selectedNote: next.note.id ?? null }, '')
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
      setOpenTabs(current => current.map(tab => tab.key === activeTabKey ? { ...tab, note } : tab))
      window.history.replaceState({ ...window.history.state, selectedNote: note.id }, '')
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
    client, notes, quizzes, draft, view, setView, videoId, videoNoteId, openVideo, selectedQuiz, setSelectedQuiz,
    search, setSearch, preview, setPreview, notesLoading, quizzesLoading,
    notesError, quizzesError, saveError, logoutError, saveStatus, saving, libraryOpen,
    setLibraryOpen, savedNote, dirty, activeQuiz, canLeave, openNote, editNote,
    saveNote, saveQuiz, reload, logout, term, filteredNotes, filteredQuizzes, words,
    openTabs, activeTabKey, selectNoteTab, closeNoteTab, createNewNote,
  }
}
export type WorkspaceModel = ReturnType<typeof useWorkspace>
