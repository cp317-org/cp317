import { Button } from '../../shared/components/Button'
import { Markdown } from '../../shared/components/Markdown'
import { Icon } from '../../shared/components/Icon'
import { Avatar } from '../../shared/components/Avatar'
import { Tags } from '../../shared/components/Tags'
import { dateLabel } from '../../shared/utils/format'
import { ReportControl } from './ReportControl'
import type { Post } from './types'
import type { Community } from '../communities'

export function DiscussionPost({
  post,
  community,
  full,
  open,
  openCommunity,
  currentUsername,
  onVote,
  onDelete,
  busy = false,
  error = '',
}: {
  post: Post;
  community?: Community;
  full?: boolean;
  open: () => void;
  openCommunity: () => void;
  currentUsername?: string;
  onVote?: (id: string, type: 'upvote' | 'downvote') => void;
  onDelete?: (id: string) => void;
  busy?: boolean;
  error?: string;
}) {
  return <article className={`discussion-post${full ? ' discussion-detail' : ''}`}>
    <div className="post-author">
      <Avatar name={post.author} />
      <strong>{post.author}</strong>
      <time dateTime={post.date}>{dateLabel(post.date)}</time>
    </div>

    <div className="post-context">
      <span className={post.category === 'Study Question' ? 'question-label' : ''}>
        {post.category === 'Study Question' && <Icon name="question" />}{post.category}
      </span>
      {post.course && <span>{post.course}</span>}
      {community && <button className="text-button" onClick={openCommunity}>{community.name}</button>}
    </div>

    {full ? <h2 className="discussion-detail-title">{post.title}</h2> : <h2><button className="post-title" onClick={open}>{post.title}</button></h2>}

    {full ? <div className="markdown-preview"><Markdown>{post.body}</Markdown></div> : <p className="post-excerpt">{post.body}</p>}

    <Tags tags={post.tags} />

    <div className="post-actions">

      <div className="vote-controls">
        <button
          className="button quiet"
          disabled={busy || !onVote}
          onClick={() => onVote?.(post.id, 'upvote')}
          aria-label={`Upvote ${post.title}`}
          aria-pressed={post.userVote === 1}
          title="Upvote"
        >
          ▲ {post.upvotes}
        </button>
        <button
          className="button quiet"
          disabled={busy || !onVote}
          onClick={() => onVote?.(post.id, 'downvote')}
          aria-label={`Downvote ${post.title}`}
          aria-pressed={post.userVote === -1}
          title="Downvote"
        >
          ▼ {post.downvotes}
        </button>
      </div>

      <Button className="button quiet" onClick={open}>
        {post.replies.length} {post.replies.length === 1 ? 'reply' : 'replies'}{!full && ' · Open discussion'}
      </Button>

      {post.canDelete && onDelete && (
        <Button
          className="button quiet error-text"
          disabled={busy}
          onClick={() => {
            if (window.confirm("Are you sure you want to delete this post?")) {
              onDelete(post.id)
            }
          }}
        >
          Delete
        </Button>
      )}
    </div>
    {error && <p className="error" role="alert">{error}</p>}

    <div className="post-report-action">
      <ReportControl target={{ kind: 'post', id: post.id }} author={post.author} currentUsername={currentUsername} reportable={post.reportable === true} />
    </div>
  </article>
}
