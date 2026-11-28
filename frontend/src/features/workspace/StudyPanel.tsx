import { Button } from '../../shared/components/Button'
import { useEffect, useRef, useState } from 'react'
import type { ChatMessage, Mode, Note, Quiz, QuizDraft, StudyClient } from '../../shared/api/study-client'
import { Markdown } from '../../shared/components/Markdown'
import { QuizView } from './QuizView'
import { Icon } from '../../shared/components/Icon'

type Props = { client: StudyClient; note: Note | undefined; ready: boolean; mode: Mode; hidden: boolean; onSaveQuiz: (draft: QuizDraft) => Promise<Quiz>; onOpenSavedQuiz: (id: string) => void; onOpenVideo?: () => void }
const messageOf = (error: unknown) => error instanceof Error ? error.message : 'Please try again.'
const elapsedLabel = (ms: number) => {
  const seconds = Math.floor(ms / 1000)
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return minutes > 0 ? `${minutes}m ${String(rest).padStart(2, '0')}s` : `${seconds}s`
}

export function StudyPanel({ client, note, ready, mode, hidden, onSaveQuiz, onOpenSavedQuiz, onOpenVideo }: Props) {
  const [tab, setTab] = useState<'chat' | 'quiz' | 'video'>('chat')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [prompt, setPrompt] = useState('')
  const [pendingPrompt, setPendingPrompt] = useState('')
  const [elapsedMs, setElapsedMs] = useState(0)
  const [chatError, setChatError] = useState('')
  const [quiz, setQuiz] = useState<QuizDraft | null>(null)
  const [quizVersion, setQuizVersion] = useState(0)
  const [quizBusy, setQuizBusy] = useState(false)
  const [quizSaving, setQuizSaving] = useState(false)
  const [savedQuizId, setSavedQuizId] = useState<string | null>(null)
  const [quizError, setQuizError] = useState('')
  const active = useRef(true)
  useEffect(() => { active.current = true; return () => { active.current = false } }, [])

  // No request timeout: keep a visible elapsed counter so a slow reply is clearly still in progress.
  useEffect(() => {
    if (!pendingPrompt) { setElapsedMs(0); return }
    const startedAt = Date.now()
    setElapsedMs(0)
    const timer = window.setInterval(() => setElapsedMs(Date.now() - startedAt), 1000)
    return () => window.clearInterval(timer)
  }, [pendingPrompt])

  async function send(text = prompt) {
    if (!note || !ready || pendingPrompt || !text.trim()) return
    const next: ChatMessage[] = [...messages, { role: 'user', content: text.trim() }]
    setPrompt(text)
    setPendingPrompt(text.trim())
    setChatError('')
    try {
      const reply = await client.chat(note, next)
      if (active.current) { setMessages([...next, reply]); setPrompt('') }
    } catch (error) { if (active.current) setChatError(messageOf(error)) }
    finally { if (active.current) setPendingPrompt('') }
  }

  async function generate() {
    if (!note || !ready || quizBusy || quizSaving) return
    setQuizBusy(true)
    setQuizError('')
    try {
      const result = await client.generateQuiz(note)
      if (active.current) { setQuiz(result); setQuizVersion(version => version + 1); setSavedQuizId(null) }
    } catch (error) { if (active.current) setQuizError(messageOf(error)) }
    finally { if (active.current) setQuizBusy(false) }
  }

  async function save() {
    if (!quiz || quizSaving || savedQuizId) return
    setQuizSaving(true)
    setQuizError('')
    try { const saved = await onSaveQuiz(quiz); if (active.current) setSavedQuizId(saved.id) }
    catch (error) { if (active.current) setQuizError(messageOf(error)) }
    finally { if (active.current) setQuizSaving(false) }
  }

  return <aside id="study-tools" className="study-panel" aria-label="Study tools" hidden={hidden}>
    <header className="study-heading"><h2>Study tools</h2><p>{mode === 'api' && tab !== 'video' ? 'Chat and quizzes send your saved note to Amazon Bedrock.' : 'Choose a study tool for your saved note.'}</p></header>
    <div className="study-tabs" aria-label="Study tool">
      <button aria-pressed={tab === 'chat'} onClick={() => setTab('chat')}>Ask AI</button>
      <button aria-pressed={tab === 'quiz'} onClick={() => setTab('quiz')}>Practice quiz</button>
      {onOpenVideo && <button aria-pressed={tab === 'video'} onClick={() => setTab('video')}>Video</button>}
    </div>
    <div className="study-content">
      <p className="context-note">{note ? <>Using <strong>{note.title}</strong></> : 'Start with a note.'}</p>
      {!ready && <p className="panel-hint">Save your note and any changes to use the study tools.</p>}
      {mode === 'demo' && <p className="panel-hint demo-hint">Sample responses · No AI provider is connected.</p>}
      {tab === 'chat' ? <>
        {messages.length > 0 && <Button className="button quiet" disabled={Boolean(pendingPrompt)} onClick={() => { setMessages([]); setChatError(''); setPrompt('') }}>New conversation</Button>}
        <div className="chat-log" aria-live="polite" aria-busy={Boolean(pendingPrompt)}>
          {messages.length === 0 && !pendingPrompt && <div className="empty-state chat-empty"><h3>A second look.</h3><p>Find the gaps, unpack an idea, or work through an example.</p></div>}
          {messages.map((message, index) => <div className={`chat-message ${message.role}`} key={index}><span className="message-label">{message.role === 'user' ? 'You' : mode === 'demo' ? 'Sample reply' : 'Study companion'}</span><div className="markdown-preview"><Markdown>{message.content}</Markdown></div></div>)}
          {pendingPrompt && <div className="chat-message user"><span className="message-label">You</span><p>{pendingPrompt}</p></div>}
        </div>
        <p aria-live="polite" aria-atomic="true" role={pendingPrompt ? 'status' : undefined} className={pendingPrompt ? 'loading-state' : 'sr-only'}>{pendingPrompt && <>Preparing a response…<span aria-hidden="true"> {elapsedLabel(elapsedMs)}</span></>}</p>
        {messages.length === 0 && <div className="prompt-suggestions">{['Summarize this note', 'Explain this note', 'Find knowledge gaps', 'Give me an example'].map(text => <button type="button" key={text} disabled={!ready || Boolean(pendingPrompt)} onClick={() => void send(text)}>{text}<Icon name="arrow" /></button>)}</div>}
        {chatError && <div className="error" role="alert">{chatError} Your prompt is kept below; send it again to retry.</div>}
        <form className="chat-form" onSubmit={event => { event.preventDefault(); void send() }}>
          <label className="sr-only" htmlFor="chat-prompt">Ask about this note</label>
          <textarea id="chat-prompt" rows={3} maxLength={4000} value={prompt} disabled={!ready || Boolean(pendingPrompt)} placeholder="Ask about this note…" onChange={event => setPrompt(event.target.value)} />
          <Button className="button primary" type="submit" disabled={!ready || !prompt.trim() || Boolean(pendingPrompt)}>{pendingPrompt ? 'Thinking…' : 'Send message'}<Icon name="up" /></Button>
        </form>
      </> : tab === 'video' ? <div className="video-tool">
        <h3>Video from this note</h3>
        {mode === 'demo' ? <><p className="panel-hint">Sign in to generate and save videos from your account’s notes.</p>
          <Button onClick={onOpenVideo}>Open account workspace</Button></> : <>
          <p>Create a storyboard for narrated slides or an animated explainer.</p>
          <Button className="button primary" disabled={!ready} onClick={onOpenVideo}>Create a video</Button>
        </>}
      </div> : <>
        <div className="quiz-intro"><h3>Practice this note.</h3><p>Generate a quiz from your note. Save it to keep scores and retry missed questions.</p></div>
        <Button className="button primary" disabled={!ready || quizBusy || quizSaving} onClick={() => void generate()}>{quizBusy ? 'Generating quiz…' : quiz ? 'Generate another quiz' : 'Generate quiz'}</Button>
        <p className="sr-only" aria-live="polite" aria-atomic="true" role={quizBusy || quizSaving ? 'status' : undefined}>{quizBusy ? 'Generating quiz…' : quizSaving ? 'Saving quiz…' : ''}</p>
        {quizError && <div className="error" role="alert">{quizError}</div>}
        {quiz && <><div className="generated-quiz-heading"><h3>{quiz.title}</h3>
          {savedQuizId
            ? <Button className="button secondary" onClick={() => onOpenSavedQuiz(savedQuizId)}>Open saved quiz</Button>
            : <Button className="button secondary" disabled={quizBusy || quizSaving} onClick={() => void save()}>{quizSaving ? 'Saving…' : 'Save quiz'}</Button>}
          </div>
          {savedQuizId ? <p className="notice" role="status">Quiz saved. Open it to record your attempts.</p> : <QuizView key={quizVersion} quiz={quiz} />}
        </>}
      </>}
      <p className="panel-hint ai-disclaimer">AI can make mistakes. Check answers against your course materials.</p>
    </div>
  </aside>
}
