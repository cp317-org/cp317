import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '../../shared/components/Button'
import { Avatar } from '../../shared/components/Avatar'
import { dateLabel } from '../../shared/utils/format'
import type { Reply } from './types'
import { ReportControl } from './ReportControl'

type ThreadReply = Reply & { children: ThreadReply[] }
type ResponseDraft = { body: string; busy: boolean; error: string }
type ReplyDraft = ResponseDraft & { open: boolean }
const emptyDraft: ReplyDraft = { body: '', busy: false, error: '', open: false }
type CommentActions = {
  currentUsername?: string
  busy?: boolean
  actionError?: { id: string; message: string } | null
  onVoteComment?: (id: string, type: 'upvote' | 'downvote') => void
  onDeleteComment?: (id: string) => void
}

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

function ResponseForm({ label, submitLabel, respond, cancel, draft, changeDraft }: {
  label: string
  submitLabel: string
  respond: (body: string) => Promise<Reply>
  cancel?: () => void
  draft?: ResponseDraft
  changeDraft?: (changes: Partial<ResponseDraft>) => void
}) {
  const [localDraft, setLocalDraft] = useState<ResponseDraft>(emptyDraft)
  const { body, busy, error } = draft ?? localDraft
  const update = changeDraft ?? (changes => setLocalDraft(current => ({ ...current, ...changes })))

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const content = body.trim()
    if (!content || busy) return
    update({ busy: true, error: '' })
    try {
      await respond(content)
      update({ body: '' })
      cancel?.()
    } catch (reason) {
      update({ error: reason instanceof Error ? reason.message : 'Your response could not be submitted.' })
    } finally {
      update({ busy: false })
    }
  }

  return <form className="community-form comment-reply-form" onSubmit={event => void submit(event)}>
    <label>{label}<textarea disabled={busy} required rows={3} value={body} maxLength={10000} onChange={event => update({ body: event.target.value })} /></label>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="comment-reply-actions">
      <Button className="button primary" disabled={busy || !body.trim()}>{busy ? 'Submitting…' : submitLabel}</Button>
      {cancel && <Button type="button" className="button secondary" disabled={busy} onClick={cancel}>Cancel</Button>}
    </div>
  </form>
}

function CommentItem({ reply, respond, canRespond, drafts, updateDraft, ...actions }: {
  reply: ThreadReply
  canRespond: boolean
  respond: (parentId: string | null, body: string) => Promise<Reply>
  drafts: Record<string, ReplyDraft>
  updateDraft: (id: string, changes: Partial<ReplyDraft>) => void
} & CommentActions) {
  const draft = drafts[reply.id] ?? emptyDraft
  const { busy, actionError, currentUsername, onVoteComment, onDeleteComment } = actions

  return <article className="post-response" id={`comment-${reply.id}`}>
    <div className="post-author"><Avatar name={reply.author} /><strong>{reply.author}</strong><time dateTime={reply.date}>{dateLabel(reply.date)}</time></div>
    <p>{reply.body}</p>
    <div className="comment-actions">
      <Button disabled={busy || !onVoteComment} type="button" className="button quiet"
        aria-label={`Upvote response by ${reply.author}`} aria-pressed={reply.userVote === 1}
        onClick={() => onVoteComment?.(reply.id, 'upvote')}>▲ {reply.upvotes}</Button>
      <Button disabled={busy || !onVoteComment} type="button" className="button quiet"
        aria-label={`Downvote response by ${reply.author}`} aria-pressed={reply.userVote === -1}
        onClick={() => onVoteComment?.(reply.id, 'downvote')}>▼ {reply.downvotes}</Button>
      <Button disabled={!canRespond || draft.busy} type="button" className="button quiet" onClick={() => updateDraft(reply.id, { open: !draft.open })}>
        {draft.open ? 'Close reply' : 'Reply'}
      </Button>
      {reply.canDelete && onDeleteComment && <Button disabled={busy} type="button" className="button quiet error-text"
        aria-label={`Delete response by ${reply.author}`} onClick={() => {
          if (window.confirm('Delete this comment?')) onDeleteComment(reply.id)
        }}>Delete</Button>}
      <div className="post-report-action"><ReportControl target={{ kind: 'comment', id: reply.id }} author={reply.author} currentUsername={currentUsername} reportable={reply.reportable === true} /></div>
    </div>
    {actionError?.id === reply.id && <p className="error" role="alert">{actionError.message}</p>}
    {draft.open && canRespond && <ResponseForm
      label={`Reply to ${reply.author}`}
      submitLabel="Submit reply"
      respond={body => respond(reply.id, body)}
      cancel={() => updateDraft(reply.id, { open: false })}
      draft={draft} changeDraft={changes => updateDraft(reply.id, changes)}
    />}
    {reply.children.length > 0 && <div className="post-response-children">
      {reply.children.map(child => <CommentItem key={child.id} reply={child} respond={respond} canRespond={canRespond} drafts={drafts} updateDraft={updateDraft} {...actions} />)}
    </div>}
  </article>
}

export function PostComments({ replies, respond, loading, error, retry, canRespond = true, ...actions }: {
  replies: Reply[]
  respond: (parentId: string | null, body: string) => Promise<Reply>
  loading: boolean
  error: string
  retry: () => void
  canRespond?: boolean
} & CommentActions) {
  const thread = useMemo(() => makeThread(replies), [replies])
  // Parent deletion can reparent a reply and remount its form.
  const [drafts, setDrafts] = useState<Record<string, ReplyDraft>>({})
  function updateDraft(id: string, changes: Partial<ReplyDraft>) {
    setDrafts(current => ({ ...current, [id]: { ...(current[id] ?? emptyDraft), ...changes } }))
  }

  return <section className="post-comments">
    <h2>Responses ({replies.length})</h2>
    {loading && <p className="loading-state" role="status">Loading responses…</p>}
    {error && <div className="error" role="alert">{error} <Button className="button secondary" onClick={retry}>Retry responses</Button></div>}
    {!loading && !error && replies.length === 0 && <p className="text-muted">No responses yet. Help start the discussion.</p>}
    {thread.map(reply => <CommentItem key={reply.id} reply={reply} respond={respond} canRespond={canRespond} drafts={drafts} updateDraft={updateDraft} {...actions} />)}
    {canRespond ? <ResponseForm label="Your response" submitLabel="Submit response" respond={body => respond(null, body)} /> : <p className="text-muted">Join this community to respond or share files.</p>}
  </section>
}
