import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '../../shared/components/Button'
import { Avatar } from '../../shared/components/Avatar'
import { dateLabel } from '../../shared/utils/format'
import type { Reply } from './types'
import { ReportControl } from './ReportControl'

type ThreadReply = Reply & { children: ThreadReply[] }

function makeThread(replies: Reply[]): ThreadReply[] {
  const nodes = replies.map(reply => ({ ...reply, children: [] as ThreadReply[] }))
  const byId = new Map<string, ThreadReply>()
  for (const reply of nodes) byId.set(reply.id, reply)
  const roots: ThreadReply[] = []
  for (const reply of nodes) {
    const parent = reply.parentId ? byId.get(reply.parentId) : undefined
    if (parent && parent.id !== reply.id) parent.children.push(reply)
    else roots.push(reply)
  }
  return roots
}

function ResponseForm({ label, submitLabel, respond, cancel }: {
  label: string
  submitLabel: string
  respond: (body: string) => Promise<Reply>
  cancel?: () => void
}) {
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const content = body.trim()
    if (!content || busy) return
    setBusy(true)
    setError('')
    try {
      await respond(content)
      setBody('')
      cancel?.()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Your response could not be submitted.')
    } finally {
      setBusy(false)
    }
  }

  return <form className="community-form comment-reply-form" onSubmit={event => void submit(event)}>
    <label>{label}<textarea disabled={busy} required rows={3} value={body} maxLength={10000} onChange={event => setBody(event.target.value)} /></label>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="comment-reply-actions">
      <Button className="button primary" disabled={busy || !body.trim()}>{busy ? 'Submitting…' : submitLabel}</Button>
      {cancel && <Button type="button" className="button secondary" disabled={busy} onClick={cancel}>Cancel</Button>}
    </div>
  </form>
}

function CommentItem({ reply, respond, canRespond }: {
  reply: ThreadReply
  canRespond: boolean
  respond: (parentId: string | null, body: string) => Promise<Reply>
}) {
  const [replying, setReplying] = useState(false)

  return <article className="post-response" id={`comment-${reply.id}`}>
    <div className="post-author"><Avatar name={reply.author} /><strong>{reply.author}</strong><time dateTime={reply.date}>{dateLabel(reply.date)}</time></div>
    <p>{reply.body}</p>
    <div className="comment-actions">
      <Button disabled={!canRespond} type="button" className="button quiet" onClick={() => setReplying(open => !open)}>
        {replying ? 'Close reply' : 'Reply'}
      </Button>
      <div className="post-report-action"><ReportControl target={{ kind: 'comment', id: reply.id }} reportable={reply.reportable === true} /></div>
    </div>
    {replying && canRespond && <ResponseForm
      label={`Reply to ${reply.author}`}
      submitLabel="Submit reply"
      respond={body => respond(reply.id, body)}
      cancel={() => setReplying(false)}
    />}
    {reply.children.length > 0 && <div className="post-response-children">
      {reply.children.map(child => <CommentItem key={child.id} reply={child} respond={respond} canRespond={canRespond} />)}
    </div>}
  </article>
}

export function PostComments({ replies, respond, loading, error, retry, canRespond = true }: {
  replies: Reply[]
  respond: (parentId: string | null, body: string) => Promise<Reply>
  loading: boolean
  error: string
  retry: () => void
  canRespond?: boolean
}) {
  const thread = useMemo(() => makeThread(replies), [replies])

  return <section className="post-comments">
    <h2>Responses ({replies.length})</h2>
    {loading && <p className="loading-state" role="status">Loading responses…</p>}
    {error && <div className="error" role="alert">{error} <Button className="button secondary" onClick={retry}>Retry responses</Button></div>}
    {!loading && !error && replies.length === 0 && <p className="text-muted">No responses yet. Help start the discussion.</p>}
    {thread.map(reply => <CommentItem key={reply.id} reply={reply} respond={respond} canRespond={canRespond} />)}
    {canRespond ? <ResponseForm label="Your response" submitLabel="Submit response" respond={body => respond(null, body)} /> : <p className="text-muted">Join this community to respond or share files.</p>}
  </section>
}
