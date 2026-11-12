import { Button } from '../../shared/components/Button'
import { useState } from 'react'
import { Icon } from '../../shared/components/Icon'
import { Avatar } from '../../shared/components/Avatar'
import { dateLabel } from '../../shared/utils/format'
import type { Reply } from './types'

export function PostComments({ replies, respond, like }: { replies: Reply[]; respond: (body: string) => void; like: (id: string) => void }) {
  const [body, setBody] = useState('')
  return <section className="post-comments"><h2>Responses ({replies.length})</h2>{replies.length === 0 && <p className="text-muted">No responses yet. Help start the discussion.</p>}{replies.map(reply => <article className="post-response" key={reply.id}><div className="post-author"><Avatar name={reply.author} /><strong>{reply.author}</strong><time dateTime={reply.date}>{dateLabel(reply.date)}</time></div><p>{reply.body}</p><Button className="button quiet" aria-pressed={reply.liked} aria-label={`Upvote response by ${reply.author}`} onClick={() => like(reply.id)}><Icon name="up" />{reply.likes} · Helpful</Button></article>)}<form className="community-form" onSubmit={event => { event.preventDefault(); if (body.trim()) { respond(body.trim()); setBody('') } }}><label>Your response<textarea required rows={4} value={body} maxLength={10000} onChange={event => setBody(event.target.value)} /></label><Button className="button primary" disabled={!body.trim()}>Submit response</Button></form></section>
}
