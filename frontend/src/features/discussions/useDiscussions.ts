import { useState } from 'react'
import { initialPosts } from './data'
import type { Post, PostInput } from './types'

/** Owns discussion data and interactions; lifetime is controlled by the app shell. */
export function useDiscussions(username?: string) {
  const [posts, setPosts] = useState<Post[]>(initialPosts)
  const [filter, setFilter] = useState('All Discussions')
  const [sort, setSort] = useState('Recent')

  function updatePost(id: string, update: (post: Post) => Post) {
    setPosts(current => current.map(post => post.id === id ? update(post) : post))
  }

  function createPost(input: PostInput) {
    const post: Post = {
      ...input, id: crypto.randomUUID(), author: username || 'You',
      date: new Date().toISOString(), likes: 0, liked: false, replies: [],
    }
    setPosts(current => [post, ...current])
    return post
  }

  function likePost(id: string) {
    updatePost(id, post => ({ ...post, liked: !post.liked, likes: post.likes + (post.liked ? -1 : 1) }))
  }

  function respond(id: string, body: string) {
    updatePost(id, post => ({
      ...post,
      replies: [...post.replies, {
        id: crypto.randomUUID(), author: username || 'You', body,
        date: new Date().toISOString(), likes: 0, liked: false,
      }],
    }))
  }

  function likeReply(postId: string, replyId: string) {
    updatePost(postId, post => ({
      ...post,
      replies: post.replies.map(reply => reply.id === replyId
        ? { ...reply, liked: !reply.liked, likes: reply.likes + (reply.liked ? -1 : 1) }
        : reply),
    }))
  }

  return { posts, filter, setFilter, sort, setSort, createPost, likePost, respond, likeReply }
}
export type DiscussionsModel = ReturnType<typeof useDiscussions>
