import { Player } from '@remotion/player'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../../../shared/components/Button'
import type { Note } from '../../../shared/api/study-client'
import { StudyVideo } from './StudyVideo'
import { buildStoryboard, videoDuration, videoFps, videoHeight, videoWidth } from './storyboard'
import type { StudyStoryboard } from './storyboard'
import type { ChatGPTPlan } from '../useChatGPTPlan'
import { parseVideoScript, videoScriptPrompt } from './planVideo'
import './video-panel.css'

type ExportState =
  | { status: 'idle' }
  | { status: 'rendering'; progress: number }
  | { status: 'ready'; url: string; extension: 'mp4' | 'webm'; playbackFailed?: boolean }
  | { status: 'error'; message: string }

export default function VideoPanel({ note, plan }: { note: Note; plan: Pick<ChatGPTPlan, 'selected' | 'expired' | 'run'> }) {
  const source = useMemo(() => buildStoryboard(note.title, note.content), [note.title, note.content])
  const [script, setScript] = useState<StudyStoryboard | null>(null)
  const [drafting, setDrafting] = useState(false)
  const [scriptError, setScriptError] = useState('')
  const draft = useRef<AbortController | null>(null)
  const story = script ?? source
  const [output, setOutput] = useState<ExportState>({ status: 'idle' })
  const job = useRef<AbortController | null>(null)
  const download = useRef<string | null>(null)

  useEffect(() => () => {
    job.current?.abort()
    draft.current?.abort()
    if (download.current) URL.revokeObjectURL(download.current)
  }, [])

  function changeScript(next: StudyStoryboard | null) {
    if (download.current) URL.revokeObjectURL(download.current)
    download.current = null
    setOutput({ status: 'idle' })
    setScript(next)
    setScriptError('')
  }

  async function draftScript() {
    if (!plan.selected || plan.expired || job.current || draft.current) return
    const controller = new AbortController()
    draft.current = controller
    setDrafting(true)
    setScriptError('')
    try {
      const reply = await plan.run('chat', note, videoScriptPrompt, [], controller.signal)
      if (!controller.signal.aborted) changeScript(parseVideoScript(note.title, reply))
    } catch (error) {
      if (!controller.signal.aborted) setScriptError(error instanceof Error ? error.message : 'Couldn’t draft the video script.')
    } finally {
      if (!controller.signal.aborted) setDrafting(false)
      draft.current = null
    }
  }

  async function startExport() {
    if (job.current || draft.current || download.current) return
    const controller = new AbortController()
    job.current = controller
    setOutput({ status: 'rendering', progress: 0 })
    try {
      const { exportStudyVideo } = await import('./exportStudyVideo')
      if (controller.signal.aborted) return
      const result = await exportStudyVideo(story, controller.signal, fraction => {
        if (!controller.signal.aborted) setOutput({ status: 'rendering', progress: Math.round(fraction * 100) })
      })
      if (controller.signal.aborted) return
      download.current = URL.createObjectURL(result.blob)
      setOutput({ status: 'ready', url: download.current, extension: result.extension })
    } catch (error) {
      if (!controller.signal.aborted) {
        setOutput({ status: 'error', message: error instanceof Error ? error.message : 'Video export failed. Try again.' })
      }
    } finally {
      if (job.current === controller) job.current = null
    }
  }

  function cancelExport() {
    job.current?.abort()
    job.current = null
    setOutput({ status: 'idle' })
  }

  if (!story.scenes.length) return <p className="panel-hint">Add text to your note and save it to create a video.</p>
  const frames = videoDuration(story)
  const filename = note.title.replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 80).replace(/^-+|-+$/g, '') || 'study-video'
  return <section className="note-video" aria-label="Study video">
    <h3>Study video</h3>
    <p className="panel-hint">{script ? 'ChatGPT script' : story.isExcerpt ? 'Selected highlights' : 'Note recap'} · {Math.round(frames / videoFps)} seconds · Silent</p>
    {output.status === 'ready' ? (
      <video className="generated-study-video" aria-label={`Generated video for ${note.title}`}
        src={output.url} width={videoWidth} height={videoHeight} autoPlay muted playsInline controls
        onError={() => setOutput(current => current.status === 'ready' && current.url === output.url
          ? { ...current, playbackFailed: true } : current)} />
    ) : (
      <Player key={script ? 'script' : 'note'} component={StudyVideo} inputProps={{ story }} durationInFrames={frames}
        compositionWidth={videoWidth} compositionHeight={videoHeight} fps={videoFps} controls
        initiallyMuted showVolumeControls={false} numberOfSharedAudioTags={0}
        style={{ width: '100%', aspectRatio: `${videoWidth} / ${videoHeight}`, background: '#142b49' }} />
    )}
    <div className="note-video-actions">
      {output.status === 'ready'
        ? <a className="button primary" href={output.url} download={`${filename}.${output.extension}`}>Download {output.extension.toUpperCase()}</a>
        : output.status === 'rendering'
          ? <><progress max={100} value={output.progress} aria-label="Video generation progress" /><Button type="button" onClick={cancelExport}>Cancel generation</Button></>
          : <Button className="button primary" type="button" disabled={drafting} onClick={() => void startExport()}>Generate video</Button>}
    </div>
    {output.status === 'error' && <p className="error" role="alert">{output.message}</p>}
    <p className="panel-hint" role="status">{output.status === 'ready'
      ? (output.playbackFailed ? 'This browser couldn’t play the video. You can still download it.' : 'Your video is ready to watch or download.')
      : output.status === 'rendering' ? 'Generating in this browser. Keep the video tab open.'
      : 'Your note and video stay in this browser during export.'}</p>
    {plan.selected && !plan.expired && <div className="video-script">
      {script
        ? <Button type="button" disabled={output.status === 'rendering'} onClick={() => changeScript(null)}>Use original note</Button>
        : <Button type="button" disabled={drafting || output.status === 'rendering'} onClick={() => void draftScript()}>
          {drafting ? 'Drafting script…' : 'Draft script with ChatGPT'}
        </Button>}
      {!script && <p className="panel-hint">Sends this note to your connected ChatGPT plan to write the scene text.</p>}
      {scriptError && <p className="error" role="alert">{scriptError}</p>}
    </div>}
  </section>
}
