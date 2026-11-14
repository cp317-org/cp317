import { useState } from 'react'
import { Button } from '../../shared/components/Button'
import { Avatar } from '../../shared/components/Avatar'
import { dateLabel } from '../../shared/utils/format'
import type { Reply } from './types'

export function PostComments({
  postId,
  replies,
  respond,
  loading,
  error,
  retry,
  currentUsername,
  onVoteComment,
  onDeleteComment
}: {
  postId: string
  replies: Reply[]
  respond: (parentId: string | null, body: string) => Promise<any>
  loading: boolean
  error: string
  retry: () => void
  currentUsername?: string
  onVoteComment?: (commentId: string, type: 'upvote' | 'downvote') => void
  onDeleteComment?: (commentId: string) => void
}) {
  const [replyBody, setReplyBody] = useState('')
  const [replyingTo, setReplyingTo] = useState<string | null>(null)
  const [inlineReplyBody, setInlineReplyBody] = useState('')
  const [submittingInline, setSubmittingInline] = useState(false)

  const handleInlineReply = async (parentId: string) => {
    if (!inlineReplyBody.trim()) return
    setSubmittingInline(true)
    try {
      await respond(parentId, inlineReplyBody)
      setInlineReplyBody('')
      setReplyingTo(null)
    } catch (err) {
      console.error('Failed to reply', err)
    } finally {
      setSubmittingInline(false)
    }
  }

  // Recursive function to render the tree
  const renderReplies = (parentId: string | null = null, depth = 0) => {
    // Find all comments that belong to this specific parent
    const children = replies.filter(r => r.parentId === parentId)
    
    return children.map(reply => {
      const isReplying = replyingTo === reply.id

      return (
        <div 
          key={reply.id} 
          className="comment-item" 
          style={{ 
            marginBottom: '1.5rem', 
            marginLeft: depth > 0 ? '1.5rem' : '0', 
            borderLeft: depth > 0 ? '2px solid #eaeaea' : 'none', 
            paddingLeft: depth > 0 ? '1rem' : '0' 
          }}
        >
          <div className="post-author">
            <Avatar name={reply.author} />
            <strong>{reply.author}</strong>
            <time dateTime={reply.date}>{dateLabel(reply.date)}</time>
          </div>
          
          <p className="comment-body" style={{ margin: '0.5rem 0' }}>{reply.body}</p>

          <div className="comment-actions" style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginTop: '0.5rem' }}>
            
            <div className="vote-controls" style={{ display: 'flex', gap: '0.25rem' }}>
              <button 
                className="button quiet" 
                onClick={() => onVoteComment?.(reply.id, 'upvote')}
                title="Upvote comment"
              >
                ▲ {reply.upvotes || 0}
              </button>
              <button 
                className="button quiet" 
                onClick={() => onVoteComment?.(reply.id, 'downvote')}
                title="Downvote comment"
              >
                ▼ {reply.downvotes || 0}
              </button>
            </div>

            <Button 
              className="button quiet" 
              onClick={() => setReplyingTo(isReplying ? null : reply.id)}
            >
              {isReplying ? 'Cancel' : 'Reply'}
            </Button>

            {currentUsername === reply.author && onDeleteComment && (
              <Button 
                className="button quiet error-text" 
                onClick={() => {
                  if (window.confirm("Delete this comment?")) {
                    onDeleteComment(reply.id)
                  }
                }}
              >
                Delete
              </Button>
            )}
          </div>

          {/* Inline Reply Box */}
          {isReplying && (
            <div style={{ marginTop: '1rem', padding: '1rem', backgroundColor: '#f9f9f9', borderRadius: '4px' }}>
              <textarea
                value={inlineReplyBody}
                onChange={(e) => setInlineReplyBody(e.target.value)}
                rows={2}
                placeholder={`Reply to ${reply.author}...`}
                style={{ width: '100%', boxSizing: 'border-box', padding: '0.5rem', borderRadius: '4px', border: '1px solid #ccc' }}
              />
              <div style={{ marginTop: '0.5rem' }}>
                <Button 
                  className="button primary" 
                  disabled={submittingInline || !inlineReplyBody.trim()}
                  onClick={() => handleInlineReply(reply.id)}
                >
                  {submittingInline ? 'Sending…' : 'Send Reply'}
                </Button>
              </div>
            </div>
          )}

          {/* Recursively render children replies */}
          {renderReplies(reply.id, depth + 1)}
        </div>
      )
    })
  }

  return (
    <div className="post-comments" style={{ marginTop: '2rem' }}>
      <h3>Responses ({replies.length})</h3>

      {error && (
        <div className="error" role="alert">
          {error} <Button onClick={retry}>Retry</Button>
        </div>
      )}

      {loading && <p className="text-muted">Loading responses…</p>}

      {!loading && !error && replies.length === 0 && (
        <p className="text-muted">No responses yet. Be the first to reply!</p>
      )}

      <div className="comments-list" style={{ marginBottom: '2rem' }}>
        {/* Start the recursive render with root comments (parentId = null) */}
        {renderReplies(null, 0)}
      </div>

      {/* Main Reply Form */}
      <form 
        className="comment-form" 
        style={{ marginTop: '2rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}
        onSubmit={async (e) => {
          e.preventDefault()
          if (!replyBody.trim()) return
          await respond(null, replyBody)
          setReplyBody('')
        }}
      >
        <label htmlFor="reply-body" style={{ fontWeight: 'bold' }}>
          Your response
        </label>
        <textarea
          id="reply-body"
          value={replyBody}
          onChange={(e) => setReplyBody(e.target.value)}
          rows={4}
          required
          placeholder="Share your thoughts..."
          style={{ 
            width: '100%', 
            boxSizing: 'border-box', 
            padding: '0.75rem', 
            fontFamily: 'inherit', 
            resize: 'vertical',
            borderRadius: '4px',
            border: '1px solid #ccc'
          }}
        />
        <div style={{ marginTop: '0.5rem' }}>
          <Button type="submit" className="button primary" disabled={!replyBody.trim()}>
            Submit response
          </Button>
        </div>
      </form>
    </div>
  )
}