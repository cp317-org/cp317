export type ReportTarget = { kind: 'post' | 'comment'; id: string }
export type Report = {
  id: string
  reporter: string
  reporter_username: string
  forum: string | null
  comment: string | null
  reason: string
  is_resolved: boolean
  created_at: string
}
export type ForumCommentRecord = {
  id: string
  forum: string
  parent?: string | null
  owner_username: string
  content: string
  is_removed: boolean
  created_at: string
  updated_at: string
  upvotes: number
  downvotes: number
}
export type ForumPostRecord = {
  id: string
  title: string
  content: string
  category: 'General Discussion' | 'Study Question' | 'Resource Sharing'
  course: string
  tags: string[]
  owner_username: string
  group: string | null
  group_name: string | null
  is_removed: boolean
  comment_count: number
  replies: ForumCommentRecord[]
  created_at: string
  updated_at: string
  upvotes: number
  downvotes: number
}
export type NewForumPost = Pick<ForumPostRecord, 'title' | 'content' | 'category' | 'course' | 'tags'>

const apiBase = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '')
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function isReportableId(id: string) {
  return uuidPattern.test(id)
}

function csrfToken() {
  const cookie = document.cookie.split('; ').find(value => value.startsWith('csrftoken='))
  return cookie ? decodeURIComponent(cookie.slice('csrftoken='.length)) : ''
}

function isReport(value: unknown): value is Report {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const report = value as Record<string, unknown>
  return typeof report.id === 'string' && uuidPattern.test(report.id) &&
    typeof report.reporter === 'string' && typeof report.reporter_username === 'string' &&
    (typeof report.forum === 'string' || report.forum === null) &&
    (typeof report.comment === 'string' || report.comment === null) &&
    typeof report.reason === 'string' && typeof report.is_resolved === 'boolean' &&
    typeof report.created_at === 'string' && Number.isFinite(Date.parse(report.created_at))
}

function firstValidationMessage(value: unknown, depth = 0): string | undefined {
  if (typeof value === 'string') return value.slice(0, 500)
  if (depth >= 4) return undefined
  const entries = Array.isArray(value) ? value : typeof value === 'object' && value !== null ? Object.values(value) : []
  for (const entry of entries) {
    const message = firstValidationMessage(entry, depth + 1)
    if (message) return message
  }
}

function isForumComment(value: unknown): value is ForumCommentRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const item = value as Record<string, unknown>
  return typeof item.id === 'string' && uuidPattern.test(item.id) && typeof item.forum === 'string' &&
    uuidPattern.test(item.forum) && typeof item.owner_username === 'string' && typeof item.content === 'string' &&
    (item.parent === undefined || item.parent === null || (typeof item.parent === 'string' && uuidPattern.test(item.parent))) &&
    typeof item.is_removed === 'boolean' && typeof item.created_at === 'string' && Number.isFinite(Date.parse(item.created_at)) &&
    typeof item.updated_at === 'string' && Number.isFinite(Date.parse(item.updated_at)) &&
    typeof item.upvotes === 'number' && typeof item.downvotes === 'number'
}

function isForumPost(value: unknown): value is ForumPostRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const item = value as Record<string, unknown>
  return typeof item.id === 'string' && uuidPattern.test(item.id) && typeof item.title === 'string' &&
    typeof item.content === 'string' && ['General Discussion', 'Study Question', 'Resource Sharing'].includes(String(item.category)) &&
    typeof item.course === 'string' && Array.isArray(item.tags) && item.tags.every(tag => typeof tag === 'string') &&
    typeof item.owner_username === 'string' && (typeof item.group === 'string' || item.group === null) &&
    (typeof item.group_name === 'string' || item.group_name === null) && typeof item.is_removed === 'boolean' &&
    typeof item.comment_count === 'number' && Number.isInteger(item.comment_count) && Array.isArray(item.replies) &&
    item.replies.every(isForumComment) && typeof item.created_at === 'string' && Number.isFinite(Date.parse(item.created_at)) &&
    typeof item.updated_at === 'string' && Number.isFinite(Date.parse(item.updated_at)) &&
    typeof item.upvotes === 'number' && typeof item.downvotes === 'number'
}

async function requestForumApi<T>(path: string, validate: (value: unknown) => value is T, method = 'GET', body?: unknown): Promise<T> {
  let response: Response
  try {
    const csrf = csrfToken()
    response = await fetch(`${apiBase}${path}`, {
      method,
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : {
          'Content-Type': 'application/json',
          ...(csrf ? { 'X-CSRFToken': csrf } : {}),
        }),
        ...(method !== 'GET' && body === undefined && csrf ? { 'X-CSRFToken': csrf } : {}), // Ensure CSRF on DELETE
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  } catch {
    throw new Error('Cannot connect to Studyspace. Check your connection and try again.')
  }
  if (!response.ok) {
    const errorBody: unknown = await response.json().catch(() => null)
    if (response.status === 401 || response.status === 403) {
      throw new Error('Access denied. Sign in again and check that your session is active.')
    }
    if (response.status === 400) {
      throw new Error(firstValidationMessage(errorBody) || 'Check the submitted forum fields.')
    }
    const detail = typeof errorBody === 'object' && errorBody !== null && 'detail' in errorBody && typeof errorBody.detail === 'string'
      ? errorBody.detail : `The forum request failed (${response.status}).`
    throw new Error(detail)
  }
  
  if (response.status === 204) {
    return undefined as T
  }

  const result: unknown = await response.json().catch(() => null)
  if (!validate(result)) throw new Error('The server returned an unexpected forum response. Refresh and try again.')
  return result
}

const isCommentArray = (value: unknown): value is ForumCommentRecord[] => Array.isArray(value) && value.every(isForumComment)
const isPostArray = (value: unknown): value is ForumPostRecord[] => Array.isArray(value) && value.every(isForumPost)

export function listForumPosts() {
  return requestForumApi('/forums/posts/', isPostArray)
}

export function createForumPost(input: NewForumPost) {
  return requestForumApi('/forums/posts/', isForumPost, 'POST', input)
}

export function listForumComments(postId: string) {
  return requestForumApi(`/forums/posts/${encodeURIComponent(postId)}/comments/`, isCommentArray)
}

export function createForumComment(postId: string, content: string, parentId?: string | null) {
  const body = parentId ? { content, parent: parentId } : { content }
  const validate = (value: unknown): value is ForumCommentRecord =>
    isForumComment(value) && (!parentId || value.parent === parentId)
  return requestForumApi(`/forums/posts/${encodeURIComponent(postId)}/comments/`, validate, 'POST', body)
}

// --- NEW ACTIONS ---

export function deleteForumPost(postId: string) {
  return requestForumApi(`/forums/posts/${encodeURIComponent(postId)}/`, (val): val is void => val === undefined, 'DELETE')
}

export function deleteForumComment(commentId: string) {
  return requestForumApi(`/forums/comments/${encodeURIComponent(commentId)}/`, (val): val is void => val === undefined, 'DELETE')
}

export function voteForumPost(postId: string, type: 'upvote' | 'downvote') {
  const validate = (value: unknown): value is { upvotes: number; downvotes: number } => {
    if (typeof value !== 'object' || value === null) return false
    const item = value as Record<string, unknown>
    return typeof item.upvotes === 'number' && typeof item.downvotes === 'number'
  }
  return requestForumApi(`/forums/posts/${encodeURIComponent(postId)}/vote/`, validate, 'POST', { type })
}

export function voteForumComment(commentId: string, type: 'upvote' | 'downvote') {
  const validate = (value: unknown): value is { upvotes: number; downvotes: number } => {
    if (typeof value !== 'object' || value === null) return false
    const item = value as Record<string, unknown>
    return typeof item.upvotes === 'number' && typeof item.downvotes === 'number'
  }
  return requestForumApi(`/forums/comments/${encodeURIComponent(commentId)}/vote/`, validate, 'POST', { type })
}

export async function submitReport(target: ReportTarget, reason: string): Promise<Report> {
  const trimmedReason = reason.trim()
  if (!isReportableId(target.id)) throw new Error('This item is not connected to a reportable forum record yet.')
  if (!trimmedReason) throw new Error('Enter a reason for this report.')

  let response: Response
  try {
    const csrf = csrfToken()
    response = await fetch(`${apiBase}/forums/reports/`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(csrf ? { 'X-CSRFToken': csrf } : {}),
      },
      body: JSON.stringify({ [target.kind === 'post' ? 'forum' : 'comment']: target.id, reason: trimmedReason }),
    })
  } catch {
    throw new Error('Cannot connect to Studyspace. Check your connection and try again.')
  }

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    const detail = typeof body === 'object' && body !== null && 'detail' in body && typeof body.detail === 'string'
      ? body.detail : ''
    if (response.status === 401 || response.status === 403) {
      throw new Error('Access denied. Sign in again and check that your session is active.')
    }
    if (response.status === 400) {
      throw new Error(firstValidationMessage(body) || detail || 'The report could not be validated.')
    }
    throw new Error(detail || `The report could not be submitted (${response.status}).`)
  }

  const result: unknown = await response.json().catch(() => null)
  if (!isReport(result) || result.reason !== trimmedReason ||
      result[target.kind === 'post' ? 'forum' : 'comment'] !== target.id ||
      result[target.kind === 'post' ? 'comment' : 'forum'] !== null) {
    throw new Error('The server returned an unexpected report response. Check your reports before trying again.')
  }
  return result
}