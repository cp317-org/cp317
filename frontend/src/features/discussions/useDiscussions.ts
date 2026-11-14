import { useEffect, useRef, useState } from 'react'
import { createForumComment, createForumPost, listForumComments, listForumPosts } from '../../shared/api/forum-client'
import type { ForumCommentRecord, ForumPostRecord } from '../../shared/api/forum-client'
import type { Post, PostInput, Reply } from './types'

function mapReply(comment: ForumCommentRecord): Reply {
  return {
    id: comment.id, parentId: comment.parent ?? null, author: comment.owner_username, body: comment.content,
    date: comment.created_at, reportable: true,
  }
}

function mapPost(record: ForumPostRecord): Post {
  return {
    id: record.id, author: record.owner_username, title: record.title, body: record.content,
    category: record.category, course: record.course, communityId: record.group ?? '', tags: record.tags,
    date: record.created_at, replies: record.replies.map(mapReply), reportable: true,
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
  const mutation = useRef(0)
  const postWrites = useRef(new Map<string, number>())
  const commentWrites = useRef(new Map<string, number>())
  const commentRequest = useRef(0)
  const postRequest = useRef(0)
  const groupAccessVersion = useRef(new Map<string, number>())

  useEffect(() => {
    if (!active) return
    let mounted = true
    const requestId = ++postRequest.current
    const started = mutation.current
    setLoading(true)
    setError('')
    void listForumPosts().then(items => {
      if (mounted && requestId === postRequest.current) {
        const loaded = items.map(mapPost)
        setPosts(current => {
          const newer = current.filter(item => (postWrites.current.get(item.id) ?? 0) > started)
          const newerIds = new Set(newer.map(item => item.id))
          return [...newer, ...loaded.filter(item => !newerIds.has(item.id))]
        })
      }
    }).catch(reason => {
      if (mounted && requestId === postRequest.current) setError(reason instanceof Error ? reason.message : 'Could not load discussions.')
    }).finally(() => {
      if (mounted && requestId === postRequest.current) setLoading(false)
    })
    return () => { mounted = false }
  }, [active, revision])

  function retry() {
    postRequest.current += 1
    commentRequest.current += 1
    setCommentsLoading(false)
    setRevision(value => value + 1)
  }

  function refreshGroupAccess(groupId: string, clearPrivateContent: boolean) {
    if (clearPrivateContent) {
      groupAccessVersion.current.set(groupId, (groupAccessVersion.current.get(groupId) ?? 0) + 1)
      setPosts(current => current.filter(post => post.communityId !== groupId))
    }
    setCommentsError('')
    retry()
  }

  function updatePost(id: string, update: (post: Post) => Post) {
    setPosts(current => current.map(post => post.id === id ? update(post) : post))
  }

  async function createPost(input: PostInput, group?: string) {
    const accessVersion = groupAccessVersion.current.get(group ?? '') ?? 0
    const saved = await createForumPost({
      title: input.title.trim(), content: input.body.trim(), category: input.category,
      course: input.course.trim(), tags: input.tags,
      ...(group ? { group } : {}),
    })
    const post = mapPost(saved)
    if (accessVersion !== (groupAccessVersion.current.get(group ?? '') ?? 0)) return post
    postWrites.current.set(post.id, ++mutation.current)
    setError('')
    setPosts(current => [post, ...current.filter(item => item.id !== post.id)])
    return post
  }

  async function respond(id: string, body: string, parentId: string | null = null) {
    const saved = await createForumComment(id, body.trim(), parentId)
    const reply = mapReply(saved)
    commentWrites.current.set(reply.id, ++mutation.current)
    postWrites.current.set(id, mutation.current)
    setCommentsError('')
    updatePost(id, post => ({ ...post, replies: [...post.replies.filter(item => item.id !== reply.id), reply] }))
    return reply
  }

  async function loadComments(postId: string) {
    const started = mutation.current
    const requestId = ++commentRequest.current
    setCommentsLoading(true)
    setCommentsError('')
    try {
      const comments = await listForumComments(postId)
      if (requestId !== commentRequest.current) return
      updatePost(postId, post => {
        const loaded = comments.map(mapReply)
        const loadedIds = new Set(loaded.map(comment => comment.id))
        return { ...post, replies: [...loaded, ...post.replies.filter(reply => !loadedIds.has(reply.id) && (commentWrites.current.get(reply.id) ?? 0) > started)] }
      })
    } catch (reason) {
      if (requestId === commentRequest.current) setCommentsError(reason instanceof Error ? reason.message : 'Could not load responses.')
    } finally {
      if (requestId === commentRequest.current) setCommentsLoading(false)
    }
  }

  return {
    posts, filter, setFilter, loading, error, retry, createPost, refreshGroupAccess,
    respond, loadComments, commentsLoading, commentsError,
  }
}
export type DiscussionsModel = ReturnType<typeof useDiscussions>
