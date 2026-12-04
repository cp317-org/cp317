import { Button } from '../../shared/components/Button'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { ChatMessage, Mode, Note, Quiz, QuizDraft, StudyClient } from '../../shared/api/study-client'
import { Markdown } from '../../shared/components/Markdown'
import { useChatGPTPlan } from './useChatGPTPlan'
import type { ChatGPTPlan } from './useChatGPTPlan'
import { isLocalStudyspace } from '../../shared/api/chatgpt-auth'
import { ChatGPTHandoff, chatSuggestions } from './ChatGPTHandoff'
import { ChatGPTPlanControl } from './ChatGPTPlanControl'
import { planQuiz } from './planQuiz'
import { QuizView } from './QuizView'
import { Icon } from '../../shared/components/Icon'

const VideoPanel = lazy(() => import('./video/VideoPanel').catch(() => ({
  default: () => <p className="error" role="alert">The video tools couldn’t load. Reload Studyspace to try again.</p>,
})))

type Props = { userId?: string; client: StudyClient; note: Note | undefined; ready: boolean; mode: Mode; hidden: boolean; onSaveQuiz: (draft: QuizDraft) => Promise<Quiz> }
const messageOf = (error: unknown) => error instanceof Error ? error.message : 'Please try again.'
const elapsedLabel = (ms: number) => {
  const seconds = Math.floor(ms / 1000)
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return minutes > 0 ? `${minutes}m ${String(rest).padStart(2, '0')}s` : `${seconds}s`
}

export function StudyPanel(props: Props) {
  // A Studyspace account change discards the grant, drafts and any pending requests.
  return <AccountStudyPanel key={props.userId ?? props.mode} {...props} />
}

function AccountStudyPanel(props: Props) {
  const { userId, mode, note, hidden } = props
  const plan = useChatGPTPlan(mode === 'api' ? userId : undefined)
  return <aside id="study-tools" className="study-panel" aria-label="Study tools" hidden={hidden}>
    <StudyTools key={JSON.stringify([note?.id, note?.updated_at, plan.revision])} {...props} plan={plan} />
  </aside>
}

function StudyTools({ client, note, ready, mode, onSaveQuiz, plan }: Props & { plan: ChatGPTPlan }) {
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
  const [quizSaved, setQuizSaved] = useState(false)
  const [quizError, setQuizError] = useState('')
  const active = useRef(true)
  const scope = useRef<AbortController | null>(null)
  const providersReady = !plan.checkingProviders && !plan.providerCheckFailed
  const sharedGemini = mode === 'api' && plan.sharedGemini
  const personalStudy = !sharedGemini && plan.selected
  const handoff = mode === 'api' && providersReady && !sharedGemini && !personalStudy && !isLocalStudyspace()
  const canStudy = ready && providersReady && (sharedGemini || (!plan.connecting && !plan.pairing && !plan.expired))
  useEffect(() => {
    active.current = true
    scope.current = new AbortController()
    return () => { active.current = false; scope.current?.abort() }
  }, [])

  // No request timeout: keep a visible elapsed counter so a slow reply is clearly still in progress.
  useEffect(() => {
    if (!pendingPrompt) { setElapsedMs(0); return }
    const startedAt = Date.now()
    setElapsedMs(0)
    const timer = window.setInterval(() => setElapsedMs(Date.now() - startedAt), 1000)
    return () => window.clearInterval(timer)
  }, [pendingPrompt])

  async function send(text = prompt, kind: 'summary' | 'chat' = 'chat') {
    if (handoff || !note || !canStudy || !scope.current || pendingPrompt || !text.trim()) return
    const next: ChatMessage[] = [...messages, { role: 'user', content: text.trim() }]
    setPrompt(text)
    setPendingPrompt(text.trim())
    setChatError('')
    try {
      const reply: ChatMessage = personalStudy
        ? { role: 'assistant', content: await plan.run(kind, note, text.trim(), messages, scope.current.signal) }
        : await client.chat(note, next)
      if (active.current) { setMessages([...next, reply]); setPrompt('') }
    } catch (error) { if (active.current) setChatError(messageOf(error)) }
    finally { if (active.current) setPendingPrompt('') }
  }

  async function generate() {
    if (!note || !canStudy || !scope.current || quizBusy || quizSaving) return
    setQuizBusy(true)
    setQuizError('')
    try {
      const result = personalStudy
        ? planQuiz(note.id, await plan.run('quiz', note, '', [], scope.current.signal))
        : await client.generateQuiz(note)
      if (active.current) { setQuiz(result); setQuizVersion(version => version + 1); setQuizSaved(false) }
    } catch (error) { if (active.current) setQuizError(messageOf(error)) }
    finally { if (active.current) setQuizBusy(false) }
  }

  async function save() {
    if (!quiz || quizSaving || quizSaved) return
    setQuizSaving(true)
    setQuizError('')
    try {
      if (personalStudy && scope.current) await plan.verifyUser(scope.current.signal)
      await onSaveQuiz(quiz)
      if (active.current) setQuizSaved(true)
    }
    catch (error) { if (active.current) setQuizError(messageOf(error)) }
    finally { if (active.current) setQuizSaving(false) }
  }

  const usage = personalStudy && <p className="panel-hint">Using ChatGPT plan · <a href="https://chatgpt.com/settings/usage" target="_blank" rel="noopener noreferrer">Manage usage</a></p>
  return <>
    <header className="study-heading"><h2>Study tools</h2>
      {mode === 'demo' && tab !== 'video' && <p>Ask about your note or test what you know.</p>}
      {sharedGemini && tab !== 'video' && <p>Studyspace sends your saved note to Google Gemini {tab === 'chat' ? 'with your questions' : 'to generate a quiz'}.</p>}
      {mode === 'api' && providersReady && !sharedGemini && !personalStudy && tab === 'quiz' && <p>Quizzes send your saved note to Amazon Bedrock.</p>}
      {mode === 'api' && providersReady && !sharedGemini && !personalStudy && !handoff && tab === 'chat' && <p>Chat sends your saved note to Amazon Bedrock.</p>}
    </header>
    {(!sharedGemini || tab === 'video') && <ChatGPTPlanControl plan={plan} />}
    <div className="study-tabs" aria-label="Study tool">
      <button aria-pressed={tab === 'chat'} onClick={() => setTab('chat')}>Ask AI</button>
      <button aria-pressed={tab === 'quiz'} onClick={() => setTab('quiz')}>Practice quiz</button>
      <button aria-pressed={tab === 'video'} onClick={() => setTab('video')}>Video</button>
    </div>
    <div className="study-content">
      <p className="context-note">{note ? <>Using <strong>{note.title}</strong></> : 'Start with a note.'}</p>
      {!ready && <p className="panel-hint">Save your note and any changes to use the study tools.</p>}
      {mode === 'demo' && tab !== 'video' && <p className="panel-hint demo-hint">Sample responses · No AI provider is connected.</p>}
      {tab === 'video' && ready && note && <Suspense fallback={<p role="status">Loading video preview…</p>}>
        <VideoPanel note={note} plan={plan} />
      </Suspense>}
      {handoff && <div hidden={tab !== 'chat'}><ChatGPTHandoff note={note} ready={canStudy} /></div>}
      {plan.checkingProviders && tab !== 'video' && <p role="status">Loading study tools…</p>}
      {plan.providerCheckFailed && tab !== 'video' && <div className="plan-connection">
        <p role="status">Studyspace couldn’t check which AI service is available. Your note hasn’t been sent.</p>
        <Button type="button" onClick={plan.retryProviders}>Retry study tools</Button>
      </div>}
      {tab === 'chat' && providersReady && !handoff && <>
        {messages.length > 0 && <Button className="button quiet" disabled={Boolean(pendingPrompt)} onClick={() => { setMessages([]); setChatError(''); setPrompt('') }}>New conversation</Button>}
        <div className="chat-log" aria-live="polite" aria-busy={Boolean(pendingPrompt)}>
          {messages.length === 0 && !pendingPrompt && <div className="empty-state chat-empty"><h3>A second look.</h3><p>Find the gaps, unpack an idea, or work through an example.</p></div>}
          {messages.map((message, index) => <div className={`chat-message ${message.role}`} key={index}><span className="message-label">{message.role === 'user' ? 'You' : mode === 'demo' ? 'Sample reply' : sharedGemini ? 'Gemini' : personalStudy ? 'ChatGPT' : 'Study companion'}</span><div className="markdown-preview"><Markdown>{message.content}</Markdown></div></div>)}
          {pendingPrompt && <div className="chat-message user"><span className="message-label">You</span><p>{pendingPrompt}</p></div>}
        </div>
        <p aria-live="polite" aria-atomic="true" role={pendingPrompt ? 'status' : undefined} className={pendingPrompt ? 'loading-state' : 'sr-only'}>{pendingPrompt && <>Preparing a response…<span aria-hidden="true"> {elapsedLabel(elapsedMs)}</span></>}</p>
        {messages.length === 0 && <div className="prompt-suggestions">{chatSuggestions.map(text => <button type="button" key={text} disabled={!canStudy || Boolean(pendingPrompt)} onClick={() => void send(text, text === 'Summarize this note' ? 'summary' : 'chat')}>{text}<Icon name="arrow" /></button>)}</div>}
        {chatError && <div className="error" role="alert">{chatError} Your prompt is kept below; send it again to retry.</div>}
        {usage}
        <form className="chat-form" onSubmit={event => { event.preventDefault(); void send() }}>
          <label className="sr-only" htmlFor="chat-prompt">Ask about this note</label>
          <textarea id="chat-prompt" rows={3} maxLength={4000} value={prompt} disabled={!canStudy || Boolean(pendingPrompt)} placeholder="Ask about this note…" onChange={event => setPrompt(event.target.value)} />
          <Button className="button primary" type="submit" disabled={!canStudy || !prompt.trim() || Boolean(pendingPrompt)}>{pendingPrompt ? 'Thinking…' : 'Send message'}<Icon name="up" /></Button>
        </form>
      </>}
      {tab === 'quiz' && <>
        <div className="quiz-intro"><h3>Practice this note.</h3><p>Create a short multiple-choice quiz, then save it for another study session.</p></div>
        {usage}
        <Button className="button primary" disabled={!canStudy || quizBusy || quizSaving} onClick={() => void generate()}>{quizBusy ? 'Generating quiz…' : quiz ? 'Generate another quiz' : 'Generate quiz'}</Button>
        <p className="sr-only" aria-live="polite" aria-atomic="true" role={quizBusy || quizSaving ? 'status' : undefined}>{quizBusy ? 'Generating quiz…' : quizSaving ? 'Saving quiz…' : ''}</p>
        {quizError && <div className="error" role="alert">{quizError}</div>}
        {quiz && <><div className="generated-quiz-heading"><h3>{quiz.title}</h3><Button className="button secondary" disabled={quizBusy || quizSaving || quizSaved} onClick={() => void save()}>{quizSaving ? 'Saving…' : quizSaved ? 'Quiz saved' : 'Save quiz'}</Button></div>
          {quizSaved && <p className="notice" role="status">Saved. Find it under Saved quizzes in your library.</p>}
          <QuizView key={quizVersion} quiz={quiz} />
        </>}
      </>}
      {tab !== 'video' && <p className="panel-hint ai-disclaimer">AI can make mistakes. Check answers against your course materials.</p>}
    </div>
  </>
}
