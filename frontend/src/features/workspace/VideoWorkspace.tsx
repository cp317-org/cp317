import { useEffect, useRef, useState } from 'react'
import type { Mode, Note } from '../../shared/api/study-client'
import { videoApi } from '../../shared/api/videos'
import type { Video, VideoChanges, VideoFormat } from '../../shared/api/videos'
import { Button } from '../../shared/components/Button'
import { Icon } from '../../shared/components/Icon'
import { noteDate } from '../../shared/utils/format'
import { inProgress, videoMessage } from './useVideoLibrary'
import type { VideoLibrary } from './useVideoLibrary'
import type { WorkspaceModel } from './useWorkspace'
import './videos.css'

const formats: Record<VideoFormat, string> = { slides: 'Narrated slides', animation: 'Animated explainer' }
export function videoStatus(video: Video) {
  switch (video.status) {
    case 'queued': return 'Queued'
    case 'running': return 'Rendering'
    case 'failed': return 'Failed'
    case 'done': return video.saved ? 'Saved' : 'Draft ready'
  }
}

function useMounted() {
  const mounted = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  return mounted
}

function VideoComposer({ model, apply, active }: { model: WorkspaceModel; apply: (video: Video) => void; active: boolean }) {
  const [noteId, setNoteId] = useState(model.videoNoteId ?? model.savedNote?.id ?? '')
  const [format, setFormat] = useState<VideoFormat>('slides')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const requestIds = useRef(new Map<string, string>())
  const mounted = useMounted()
  const visible = useRef(active)
  useEffect(() => { visible.current = active }, [active])
  const submitting = useRef(false)
  const selectedId = noteId || model.notes[0]?.id || ''
  const selected = model.notes.find(note => note.id === selectedId)
  const dirty = model.dirty && model.draft.id === selectedId

  async function submit() {
    if (!selected || dirty || submitting.current) return
    submitting.current = true
    setBusy(true)
    setError('')
    // Preserve the same request identity if the POST committed but its reply was lost.
    const storageKey = `cp317.video.request.${selected.id}.${format}`
    try {
      let requestId = requestIds.current.get(storageKey)
      try { requestId ??= window.sessionStorage.getItem(storageKey) ?? undefined } catch { /* Browser storage can be disabled. */ }
      requestId ??= crypto.randomUUID()
      requestIds.current.set(storageKey, requestId)
      try { window.sessionStorage.setItem(storageKey, requestId) } catch { /* In-memory retries still work. */ }
      const video = await videoApi.create(selected.id, format, requestId)
      requestIds.current.delete(storageKey)
      try { window.sessionStorage.removeItem(storageKey) } catch { /* The server still owns the job. */ }
      apply(video)
      if (mounted.current && visible.current) model.openVideo(video.id)
    } catch (reason) {
      if (mounted.current) setError(videoMessage(reason))
    } finally {
      submitting.current = false
      if (mounted.current) setBusy(false)
    }
  }

  return <div className="video-content">
    <h1>Create a video</h1>
    <p>Choose a saved note and a format for its storyboard.</p>
    <form className="video-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      <label>Source note
        <select value={selectedId} disabled={busy || !model.notes.length} onChange={event => { setNoteId(event.target.value); setError('') }}>
          {!model.notes.length && <option value="">No saved notes</option>}
          {model.notes.map(note => <option key={note.id} value={note.id}>{note.title}</option>)}
        </select>
      </label>
      <fieldset disabled={busy}><legend>Video format</legend>
        {(Object.keys(formats) as VideoFormat[]).map(choice => <label key={choice} className="video-format">
          <input type="radio" name="video-format" value={choice} checked={format === choice} onChange={() => { setFormat(choice); setError('') }} />
          <span>{formats[choice]}</span>
        </label>)}
      </fieldset>
      <p className="panel-hint">Local preview plays a sample clip. When hosted rendering is enabled, Studyspace sends a short storyboard from your note to JSON2Video.</p>
      {model.notesError && <p className="error" role="alert">{model.notesError}</p>}
      {!model.notesLoading && (!selected || dirty) && <p className="panel-hint">{dirty ? 'Save the changes to this note before generating a video.' : 'Save a note in your workspace to get started.'} <Button type="button" className="button quiet" onClick={() => model.setView('notes')}>Go to notes</Button></p>}
      {error && <div role="alert" className="error">{error}</div>}
      <Button className="button primary" disabled={busy || !selected || dirty || model.notesLoading}>{busy ? 'Submitting…' : 'Generate video'}</Button>
    </form>
  </div>
}

function VideoDetails({ video, note, library, model, active }: { video: Video; note?: Note; library: VideoLibrary; model: WorkspaceModel; active: boolean }) {
  const [title, setTitle] = useState(video.title)
  const [editing, setEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [playError, setPlayError] = useState(false)
  const [playAttempt, setPlayAttempt] = useState(0)
  const mounted = useMounted()
  const changing = useRef(false)

  async function change(patch: VideoChanges | 'delete') {
    if (changing.current) return
    changing.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (patch === 'delete') {
        await videoApi.remove(video.id)
        library.forget(video.id)
        if (mounted.current) model.openVideo(null)
      } else {
        const updated = await videoApi.update(video.id, patch)
        library.apply(updated)
        if (mounted.current) {
          setTitle(updated.title)
          setEditing(false)
          setNotice(patch.saved ? 'Video saved to your library.' : patch.title ? 'Video renamed.' : updated.favorite ? 'Added to favorites.' : 'Removed from favorites.')
        }
      }
    } catch (reason) {
      if (mounted.current) setError(videoMessage(reason))
    } finally {
      changing.current = false
      if (mounted.current) setBusy(false)
    }
  }

  const pending = inProgress(video)
  const sample = video.renderer === 'preview'
  return <article className="video-content">
    <h1>{video.title}</h1>
    <p className="video-meta">{formats[video.format]} · {note?.title ?? 'Saved note'} · {noteDate(video.created_at)}</p>
    <p className="video-status" role="status">{videoStatus(video)}{video.status === 'queued' && ' · Waiting for the renderer.'}{video.status === 'running' && ' · Preparing your video.'}</p>
    {pending && <p className="panel-hint">You can return to Videos to check progress.</p>}
    {video.status === 'failed' && <div className="error" role="alert">{video.error || 'Video generation failed. Please try again.'}</div>}
    {video.status === 'failed' && note && <Button onClick={() => model.openVideo(null, note.id)}>Try a new generation</Button>}
    {video.status === 'done' && <>
      <figure className="video-figure">
        {active && video.playback_url && <video key={playAttempt} controls preload="metadata" playsInline crossOrigin="use-credentials" src={videoApi.playback(video.id)}
          aria-label={sample ? 'Test renderer sample video' : `Video player for ${video.title}`} aria-describedby="video-description" onError={() => setPlayError(true)} />}
        <figcaption id="video-description">{sample ? 'Test renderer preview · This fixed clip demonstrates playback. The storyboard below comes from your note.' : `${formats[video.format]} generated from your saved note.`}</figcaption>
      </figure>
      {(playError || !video.playback_url) && <div role="alert" className="error">The video could not be played. <Button onClick={() => { setPlayError(false); setPlayAttempt(value => value + 1); library.refresh() }}>Retry playback</Button></div>}
      {sample && <details className="video-transcript"><summary>Sample transcript</summary><p>During evaporation, liquid water becomes water vapor.</p></details>}
    </>}
    {video.storyboard.length > 0 && <section className="video-storyboard">
      <h2>Storyboard</h2>
      <ol>{video.storyboard.map((scene, index) => <li key={index}><h3>{scene.title}</h3><p>{scene.text}</p></li>)}</ol>
    </section>}
    {video.status === 'done' && (!video.saved || editing) && <form className="video-form video-name" onSubmit={event => { event.preventDefault(); void change(video.saved ? { title: title.trim() } : { title: title.trim(), saved: true }) }}>
      <label>Video name<input value={title} onChange={event => setTitle(event.target.value)} maxLength={200} required disabled={busy} /></label>
      <div className="video-actions"><Button className="button primary" disabled={busy || !title.trim()}>{busy ? 'Saving…' : video.saved ? 'Save name' : 'Save video'}</Button>
        {editing && <Button type="button" disabled={busy} onClick={() => { setEditing(false); setTitle(video.title) }}>Cancel</Button>}
      </div>
    </form>}
    {error && <div className="error" role="alert">{error}</div>}
    {notice && <p className="notice" role="status">{notice}</p>}
    <div className="video-actions">
      {video.saved && !editing && <><Button disabled={busy} onClick={() => setEditing(true)}>Rename</Button>
        <Button aria-pressed={video.favorite} disabled={busy} onClick={() => void change({ favorite: !video.favorite })}>{video.favorite ? 'Remove from favorites' : 'Add to favorites'}</Button></>}
      {!confirmDelete && <Button className="button quiet" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete video</Button>}
    </div>
    {confirmDelete && <div className="video-confirm" role="group" aria-label="Confirm deletion">
      <p>Delete “{video.title}” and its storyboard? This cannot be undone.</p>
      <div className="video-actions"><Button disabled={busy} onClick={() => setConfirmDelete(false)}>Keep video</Button>
        <Button disabled={busy} onClick={() => void change('delete')}>Confirm delete</Button></div>
    </div>}
  </article>
}

export function VideoWorkspace({ mode, model, library, active, onAccountVideos }: { mode: Mode; model: WorkspaceModel; library: VideoLibrary; active: boolean; onAccountVideos: () => void }) {
  const selected = library.rows.find(video => video.id === model.videoId)
  return <main id={active ? 'main' : undefined} tabIndex={-1} className="editor-panel video-panel">
    <header className="editor-header">
      <div className="breadcrumb"><span>Workspace</span><span aria-hidden="true">/</span><strong>Videos</strong></div>
      <div className="editor-actions">
        <Button className="button secondary library-toggle" aria-controls="note-library" aria-expanded={model.libraryOpen} onClick={() => model.setLibraryOpen(value => !value)}>Library</Button>
        {mode === 'api' && model.videoId && <Button onClick={() => model.openVideo(null)}><Icon name="plus" /> New video</Button>}
      </div>
    </header>
    {mode === 'demo' ? <div className="video-content"><h1>Your video library</h1><p>Sign in to generate, play and save videos from your account’s notes.</p><Button onClick={onAccountVideos}>Open account workspace</Button></div>
      : <>
        {library.error && <div className="error" role="alert"><p>{library.error}</p><div className="video-actions">
          {library.accessDenied && <Button onClick={() => window.location.reload()}>Sign in again</Button>}
          <Button onClick={library.refresh}>Refresh videos</Button></div></div>}
        {library.accessDenied ? null : selected ? <VideoDetails key={selected.id} video={selected} active={active} model={model} note={model.notes.find(note => note.id === selected.note_id)} library={library} />
          : !model.videoId ? <VideoComposer key={model.videoNoteId ?? 'new'} model={model} apply={library.apply} active={active} />
          : <div className="video-content">{library.loading ? <p role="status">Loading video…</p> : !library.error && <><h1>Video unavailable</h1><p>This video may have been removed.</p><Button onClick={() => model.openVideo(null)}>Create a video</Button></>}</div>}
      </>}
  </main>
}
