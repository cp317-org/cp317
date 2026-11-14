import { useEffect, useState } from 'react'
import { 
  createForumComment, createForumPost, listForumComments, listForumPosts,
  voteForumPost, deleteForumPost, voteForumComment, deleteForumComment
} from '../../shared/api/forum-client'
import type { ForumCommentRecord, ForumPostRecord } from '../../shared/api/forum-client'
import type { Post, PostInput, Reply } from './types'

function mapReply(comment: ForumCommentRecord): Reply {
  return {
    id: comment.id, parentId: comment.parent ?? null, author: comment.owner_username, body: comment.content,
    date: comment.created_at, reportable: true,
    upvotes: comment.upvotes || 0,
    downvotes: comment.downvotes || 0,
  }
}

function mapPost(record: ForumPostRecord): Post {
  return {
    id: record.id, author: record.owner_username, title: record.title, body: record.content,
    category: record.category, course: record.course, communityId: '', tags: record.tags,
    date: record.created_at, replies: record.replies.map(mapReply), reportable: true,
    upvotes: record.upvotes || 0,
    downvotes: record.downvotes || 0,
  }
}

/** Loads and writes shared forum content through the authenticated API only. */
export function useDiscussions(active = true) {
  const [posts, setPosts] = useState<Post[]>([])
  const [filter, setFilter] = useState('All Discussions')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [commentsLoading, setCommentsLoading] = useState(false)
  const [commentsError, setCommentsError] = useState('')

  useEffect(() => {
    if (!active) return
    let mounted = true
    setLoading(true)
    setError('')
    void listForumPosts().then(items => {
      if (mounted) {
        const loaded = items.map(mapPost)
        setPosts(current => {
          const loadedIds = new Set(loaded.map(item => item.id))
          return [...current.filter(item => !loadedIds.has(item.id)), ...loaded]
        })
      }
    }).catch(reason => {
      if (mounted) setError(reason instanceof Error ? reason.message : 'Could not load discussions.')
    }).finally(() => {
      if (mounted) setLoading(false)
    })
    return () => { mounted = false }
  }, [active, revision])

  function retry() {
    setRevision(value => value + 1)
  }

  function updatePost(id: string, update: (post: Post) => Post) {
    setPosts(current => current.map(post => post.id === id ? update(post) : post))
  }

  async function createPost(input: PostInput) {
    const saved = await createForumPost({
      title: input.title.trim(), content: input.body.trim(), category: input.category,
      course: input.course.trim(), tags: input.tags,
    })
    const post = mapPost(saved)
    setError('')
    setPosts(current => [post, ...current.filter(item => item.id !== post.id)])
    return post
  }

  async function respond(id: string, body: string, parentId: string | null = null) {
    const saved = await createForumComment(id, body.trim(), parentId)
    const reply = mapReply(saved)
    setCommentsError('')
    updatePost(id, post => ({ ...post, replies: [...post.replies, reply] }))
    return reply
  }

  async function loadComments(postId: string) {
    setCommentsLoading(true)
    setCommentsError('')
    try {
      const comments = await listForumComments(postId)
      updatePost(postId, post => {
        const loaded = comments.map(mapReply)
        const loadedIds = new Set(loaded.map(comment => comment.id))
        return { ...post, replies: [...loaded, ...post.replies.filter(reply => !loadedIds.has(reply.id))] }
      })
    } catch (reason) {
      setCommentsError(reason instanceof Error ? reason.message : 'Could not load responses.')
    } finally {
      setCommentsLoading(false)
    }
  }

  async function votePost(id: string, type: 'upvote' | 'downvote') {
    try {
      const data = await voteForumPost(id, type)
      updatePost(id, post => ({ ...post, upvotes: data.upvotes, downvotes: data.downvotes }))
    } catch (err) {
      console.error('Failed to vote on post', err)
    }
  }

  async function deletePost(id: string) {
    try {
      await deleteForumPost(id)
      setPosts(current => current.filter(p => p.id !== id))
    } catch (err) {
      console.error('Failed to delete post', err)
    }
  }

  async function voteComment(postId: string, commentId: string, type: 'upvote' | 'downvote') {
    try {
      const data = await voteForumComment(commentId, type)
      updatePost(postId, post => ({
        ...post,
        replies: post.replies.map(reply => 
          reply.id === commentId 
            ? { ...reply, upvotes: data.upvotes, downvotes: data.downvotes } 
            : reply
        )
      }))
    } catch (err) {
      console.error('Failed to vote on comment', err)
    }
  }

  async function deleteComment(postId: string, commentId: string) {
    try {
      await deleteForumComment(commentId)
      updatePost(postId, post => ({
        ...post,
        replies: post.replies.filter(reply => reply.id !== commentId)
      }))
    } catch (err) {
      console.error('Failed to delete comment', err)
    }
  }

  return {
    posts, filter, setFilter, loading, error, retry, createPost,
    respond, loadComments, commentsLoading, commentsError,
    votePost, deletePost, voteComment, deleteComment,
  }
}
export type DiscussionsModel = ReturnType<typeof useDiscussions>