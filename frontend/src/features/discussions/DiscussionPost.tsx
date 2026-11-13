import { Button } from '../../shared/components/Button'
import { Markdown } from '../../shared/components/Markdown'
import { Icon } from '../../shared/components/Icon'
import { Avatar } from '../../shared/components/Avatar'
import { Tags } from '../../shared/components/Tags'
import { dateLabel } from '../../shared/utils/format'
import { ReportControl } from './ReportControl'
import type { Post } from './types'
import type { Community } from '../communities'

export function DiscussionPost({ post, community, full, open, openCommunity, currentUsername }: { post: Post; community?: Community; full?: boolean; open: () => void; openCommunity: () => void; currentUsername?: string }) {
  return <article className={`discussion-post${full ? ' discussion-detail' : ''}`}><div className="post-author"><Avatar name={post.author} /><strong>{post.author}</strong><time dateTime={post.date}>{dateLabel(post.date)}</time></div>
    <div className="post-context"><span className={post.category === 'Study Question' ? 'question-label' : ''}>{post.category === 'Study Question' && <Icon name="question" />}{post.category}</span>{post.course && <span>{post.course}</span>}{community && <button className="text-button" onClick={openCommunity}>{community.name}</button>}</div>
    {full ? <h2 className="discussion-detail-title">{post.title}</h2> : <h2><button className="post-title" onClick={open}>{post.title}</button></h2>}
    {full ? <div className="markdown-preview"><Markdown>{post.body}</Markdown></div> : <p className="post-excerpt">{post.body}</p>}<Tags tags={post.tags} />
    <div className="post-actions"><Button className="button quiet" onClick={open}>{post.replies.length} {post.replies.length === 1 ? 'reply' : 'replies'}{!full && ' · Open discussion'}</Button></div>
    <div className="post-report-action"><ReportControl target={{ kind: 'post', id: post.id }} author={post.author} currentUsername={currentUsername} reportable={post.reportable === true} /></div>
  </article>
}
