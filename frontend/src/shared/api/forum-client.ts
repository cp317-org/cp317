import { request } from './request'

export type ReportTarget = { kind: 'post' | 'comment' | 'resource'; id: string }
export type Report = {
  id: string
  reporter: string
  reporter_username: string
  forum: string | null
  comment: string | null
  resource?: string | null
  reason: string
  is_resolved: boolean
  created_at: string
  target_kind?: 'post' | 'comment' | 'resource'
  target_title?: string
  target_content?: string
  target_author_username?: string
  group?: string | null
  group_name?: string | null
  target_is_removed?: boolean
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
  user_vote: 1 | -1 | null
  can_delete: boolean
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
  user_vote: 1 | -1 | null
  can_delete: boolean
}
export type NewForumPost = Pick<ForumPostRecord, 'title' | 'content' | 'category' | 'course' | 'tags'> & { group?: string }
export type GroupRole = 'owner' | 'co-owner' | 'moderator' | 'member'
export type GroupRecord = {
  id: string; name: string; description: string; tags: string[]; visibility: 'public' | 'private'
  owner_username: string; created_at: string; joined: boolean; member_count: number; role: GroupRole | null
  can_post: boolean; can_view_members: boolean
}
export type GroupInput = Pick<GroupRecord, 'name' | 'description' | 'tags' | 'visibility'>
export type GroupMember = { id: string; username: string; role: GroupRole }

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function isReportableId(id: string) {
  return uuidPattern.test(id)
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

function isForumComment(value: unknown): value is ForumCommentRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const item = value as Record<string, unknown>
  return typeof item.id === 'string' && uuidPattern.test(item.id) && typeof item.forum === 'string' &&
    uuidPattern.test(item.forum) && typeof item.owner_username === 'string' && typeof item.content === 'string' &&
    (item.parent === undefined || item.parent === null || (typeof item.parent === 'string' && uuidPattern.test(item.parent))) &&
    typeof item.is_removed === 'boolean' && typeof item.created_at === 'string' && Number.isFinite(Date.parse(item.created_at)) &&
    typeof item.updated_at === 'string' && Number.isFinite(Date.parse(item.updated_at)) &&
    typeof item.can_delete === 'boolean' && isVoteCounts(item)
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
    typeof item.can_delete === 'boolean' && isVoteCounts(item)
}

async function requestForumApi<T>(path: string, validate: (value: unknown) => value is T, method = 'GET', body?: unknown): Promise<T> {
  const result = await request(path, method, body)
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

export async function deleteForumPost(postId: string) {
  await requestForumApi(`/forums/posts/${encodeURIComponent(postId)}/`, (value): value is null => value === null, 'DELETE')
}

export async function deleteForumComment(commentId: string) {
  await requestForumApi(`/forums/comments/${encodeURIComponent(commentId)}/`, (value): value is null => value === null, 'DELETE')
}

type VoteCounts = { upvotes: number; downvotes: number; user_vote: 1 | -1 | null }
function isVoteCounts(value: unknown): value is VoteCounts {
  if (typeof value !== 'object' || value === null) return false
  const item = value as VoteCounts
  return Number.isInteger(item.upvotes) && item.upvotes >= 0 && Number.isInteger(item.downvotes) && item.downvotes >= 0 &&
    (item.user_vote === null || item.user_vote === 1 || item.user_vote === -1)
}

export function voteForumPost(postId: string, type: 'upvote' | 'downvote') {
  return requestForumApi(`/forums/posts/${encodeURIComponent(postId)}/vote/`, isVoteCounts, 'POST', { type })
}

export function voteForumComment(commentId: string, type: 'upvote' | 'downvote') {
  return requestForumApi(`/forums/comments/${encodeURIComponent(commentId)}/vote/`, isVoteCounts, 'POST', { type })
}

export async function submitReport(target: ReportTarget, reason: string): Promise<Report> {
  const trimmedReason = reason.trim()
  if (!isReportableId(target.id)) throw new Error('This item is not connected to a reportable forum record yet.')
  if (!trimmedReason) throw new Error('Enter a reason for this report.')

  const field = target.kind === 'post' ? 'forum' : target.kind
  const result = await request('/forums/reports/', 'POST', { [field]: target.id, reason: trimmedReason })
  if (!isReport(result) || result.reason !== trimmedReason ||
      result[field] !== target.id || ['forum', 'comment', 'resource'].some(key => key !== field && result[key as 'forum' | 'comment' | 'resource'] != null)) {
    throw new Error('The server returned an unexpected report response. Check your reports before trying again.')
  }
  return result
}

function isGroup(value: unknown): value is GroupRecord {
  if (!value || typeof value !== 'object') return false
  const item = value as GroupRecord
  return typeof item.id === 'string' && isReportableId(item.id) && typeof item.name === 'string' &&
    typeof item.description === 'string' && Array.isArray(item.tags) && item.tags.every(tag => typeof tag === 'string') &&
    ['public', 'private'].includes(item.visibility) && typeof item.joined === 'boolean' && Number.isInteger(item.member_count) &&
    typeof item.can_post === 'boolean' && typeof item.can_view_members === 'boolean' &&
    (item.role === null || ['owner', 'co-owner', 'moderator', 'member'].includes(item.role))
}
function isMember(value: unknown): value is GroupMember {
  const item = value as GroupMember | null
  return !!item && typeof item.id === 'string' && typeof item.username === 'string' && ['owner', 'co-owner', 'moderator', 'member'].includes(item.role)
}
export const listGroups = () => requestForumApi('/forums/groups/', (value): value is GroupRecord[] => Array.isArray(value) && value.every(isGroup))
export const createGroup = (input: GroupInput) => requestForumApi('/forums/groups/', isGroup, 'POST', input)
export const joinGroup = (id: string) => requestForumApi(`/forums/groups/${encodeURIComponent(id)}/membership/`, isGroup, 'POST', {})
export const leaveGroup = (id: string) => request(`/forums/groups/${encodeURIComponent(id)}/membership/`, 'DELETE')
export const listGroupMembers = (id: string) => requestForumApi(`/forums/groups/${encodeURIComponent(id)}/members/`, (value): value is GroupMember[] => Array.isArray(value) && value.every(isMember))
export const addGroupMember = (id: string, username: string, role: GroupRole) => requestForumApi(`/forums/groups/${encodeURIComponent(id)}/members/`, isMember, 'POST', { username, role })
export const changeGroupRole = (id: string, member: string, role: GroupRole) => requestForumApi(`/forums/groups/${encodeURIComponent(id)}/members/${encodeURIComponent(member)}/`, isMember, 'PATCH', { role })
export const removeGroupMember = (id: string, member: string) => request(`/forums/groups/${encodeURIComponent(id)}/members/${encodeURIComponent(member)}/`, 'DELETE')
export const listReports = () => requestForumApi('/forums/reports/', (value): value is Report[] => Array.isArray(value) && value.every(isReport))
export const moderateReport = (id: string, action: 'remove' | 'dismiss') => requestForumApi(`/forums/reports/${encodeURIComponent(id)}/`, isReport, 'PATCH', { action })
