import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { Note } from '../../shared/api/study-client'
import { Button } from '../../shared/components/Button'

type Props = { note: Note | undefined; ready: boolean }
export const chatSuggestions = ['Summarize this note', 'Explain this note', 'Find knowledge gaps', 'Give me an example']

export function ChatGPTHandoff({ note, ready }: Props) {
  return <HandoffForm key={note?.id} note={note} ready={ready} />
}

function HandoffForm({ note, ready }: Props) {
  const [question, setQuestion] = useState('')
  const [feedback, setFeedback] = useState<'idle' | 'copying' | 'copied' | 'manual'>('idle')
  const revision = useRef(0)
  const manualText = useRef<HTMLTextAreaElement>(null)
  const id = useId()
  const canCopy = Boolean(note && ready && question.trim())
  const payload = note ? `Question\n${question.trim()}\n\nNote\n${note.title}\n\n${note.content}` : ''

  useLayoutEffect(() => {
    setFeedback('idle')
    return () => { revision.current++ }
  }, [note?.title, note?.content, note?.updated_at, ready])

  function selectManualText() {
    manualText.current?.focus()
    manualText.current?.select()
  }

  useEffect(() => {
    if (feedback === 'manual') selectManualText()
  }, [feedback])

  function editQuestion(value: string) {
    revision.current++
    setFeedback('idle')
    setQuestion(value)
  }

  async function copy() {
    if (!canCopy || feedback === 'copying') return
    const attempt = ++revision.current
    setFeedback('copying')
    try {
      await navigator.clipboard.writeText(payload)
      if (revision.current === attempt) setFeedback('copied')
    } catch {
      if (revision.current === attempt) setFeedback('manual')
    }
  }

  return <section aria-label="Ask in ChatGPT">
    <h3>Ask in ChatGPT</h3>
    <p className="panel-hint">Copy your saved note and question, then paste them into a conversation in your own ChatGPT account.</p>
    <div className="prompt-suggestions">
      {chatSuggestions.map(suggestion => <button type="button" key={suggestion} disabled={!note || !ready}
        onClick={() => editQuestion(suggestion)}>{suggestion}</button>)}
    </div>
    <form className="chat-form" onSubmit={event => { event.preventDefault(); void copy() }}>
      <label htmlFor={id}>Question for ChatGPT</label>
      <textarea id={id} rows={3} maxLength={4000} value={question} disabled={!note || !ready}
        onChange={event => editQuestion(event.target.value)} />
      <Button type="submit" className="button primary" disabled={!canCopy || feedback === 'copying'}>
        Copy note and question
      </Button>
    </form>
    <p role="status" className={feedback === 'idle' ? 'sr-only' : 'panel-hint'}>
      {feedback === 'copying' && 'Copying…'}
      {feedback === 'copied' && 'Copied. Open ChatGPT, then paste and send.'}
      {feedback === 'manual' && 'Copy the selected text, then open ChatGPT to paste and send.'}
    </p>
    {feedback === 'manual' && <div className="chat-form">
      <label htmlFor={id + '-manual'}>Text to copy</label>
      <textarea id={id + '-manual'} ref={manualText} rows={6} readOnly value={payload} />
      <Button type="button" onClick={selectManualText}>Select text</Button>
    </div>}
    {(feedback === 'copied' || feedback === 'manual') &&
      <a className="button secondary" href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Open ChatGPT</a>}
  </section>
}
