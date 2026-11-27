import { apiBase, request } from './request'

export type VideoFormat = 'slides' | 'animation'
export type Video = {
  id: string
  note_id: string
  title: string
  format: VideoFormat
  status: 'queued' | 'running' | 'done' | 'failed'
  renderer: 'preview' | 'json2video'
  saved: boolean
  favorite: boolean
  created_at: string
  updated_at: string
  error: string | null
  playback_url: string | null
  storyboard: { title: string; text: string }[]
}
export type VideoChanges = Partial<Pick<Video, 'saved' | 'favorite' | 'title'>>

function parseVideo(value: unknown): Video {
  const row = value as Partial<Video> | null
  if (!row || typeof row.id !== 'string' || !row.id || typeof row.note_id !== 'string' ||
    typeof row.title !== 'string' || !['slides', 'animation'].includes(String(row.format)) ||
    !['queued', 'running', 'done', 'failed'].includes(String(row.status)) ||
    !['preview', 'json2video'].includes(String(row.renderer)) || typeof row.saved !== 'boolean' || typeof row.favorite !== 'boolean' ||
    typeof row.created_at !== 'string' || typeof row.updated_at !== 'string' ||
    (row.error !== null && typeof row.error !== 'string') ||
    (row.playback_url !== null && typeof row.playback_url !== 'string') ||
    !Array.isArray(row.storyboard) || !row.storyboard.every(scene =>
      scene && typeof scene.title === 'string' && typeof scene.text === 'string')) {
    throw new Error('Studyspace returned an unreadable video. Refresh your video library.')
  }
  return row as Video
}

const detail = (id: string) => `/videos/${encodeURIComponent(id)}/`

export const videoApi = {
  async list() {
    const result = await request('/videos/')
    if (!Array.isArray(result)) throw new Error('The video library could not be read. Please refresh it.')
    return result.map(parseVideo)
  },
  async create(noteId: string, format: VideoFormat, requestId: string) {
    const result = await request(`/notes/${encodeURIComponent(noteId)}/videos/`, 'POST', { format, request_id: requestId })
    const job = parseVideo(result)
    if (job.note_id !== noteId || job.format !== format) throw new Error('The returned video did not match this request. Refresh your video library.')
    return job
  },
  async update(id: string, changes: VideoChanges) {
    const job = parseVideo(await request(detail(id), 'PATCH', changes))
    if (job.id !== id) throw new Error('The returned video did not match this request. Refresh your video library.')
    return job
  },
  async remove(id: string) { await request(detail(id), 'DELETE') },
  // Playback uses the authenticated API origin, including when the frontend is hosted separately.
  playback(id: string) { return `${apiBase}${detail(id)}play/` },
}
