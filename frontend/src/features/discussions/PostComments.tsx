import { useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '../../shared/components/Button'
import { Avatar } from '../../shared/components/Avatar'
import { dateLabel } from '../../shared/utils/format'
import type { Reply } from './types'
import { ReportControl } from './ReportControl'

export function PostComments({ replies, respond, loading, error, retry }: {
  replies: Reply[]
  respond: (body: string) => Promise<Reply>
  loading: boolean
  error: string
  retry: () => void
}) {
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [submitError, setSubmitError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const content = body.trim()
    if (!content || busy) return
    setBusy(true)
    setSubmitError('')
    try {
      await respond(content)
      setBody('')
    } catch (reason) {
      setSubmitError(reason instanceof Error ? reason.message : 'Your response could not be submitted.')
    } finally {
      setBusy(false)
    }
  }

  return <section className="post-comments">
    <h2>Responses ({replies.length})</h2>
    {loading && <p className="loading-state" role="status">Loading responses…</p>}
    {error && <div className="error" role="alert">{error} <Button className="button secondary" onClick={retry}>Retry responses</Button></div>}
    {!loading && !error && replies.length === 0 && <p className="text-muted">No responses yet. Help start the discussion.</p>}
    {replies.map(reply => <article className="post-response" key={reply.id}>
      <div className="post-author"><Avatar name={reply.author} /><strong>{reply.author}</strong><time dateTime={reply.date}>{dateLabel(reply.date)}</time></div>
      <p>{reply.body}</p>
      <div className="post-report-action"><ReportControl target={{ kind: 'comment', id: reply.id }} reportable={reply.reportable === true} /></div>
    </article>)}
    {submitError && <p className="error" role="alert">{submitError}</p>}
    <form className="community-form" onSubmit={event => void submit(event)}>
      <label>Your response<textarea required rows={4} value={body} maxLength={10000} onChange={event => setBody(event.target.value)} /></label>
      <Button className="button primary" disabled={busy || !body.trim()}>{busy ? 'Submitting…' : 'Submit response'}</Button>
    </form>
  </section>
}
