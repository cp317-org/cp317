import { request } from './request'
export type SharedResource = { id: string; forum: string; owner_username: string; name: string; size: number; content_type: string; created_at: string; download_url: string }
function isResource(value: unknown): value is SharedResource {
  const item = value as SharedResource | null
  return !!item && typeof item.id === 'string' && typeof item.forum === 'string' && typeof item.owner_username === 'string' &&
    typeof item.name === 'string' && typeof item.size === 'number' && typeof item.download_url === 'string' &&
    item.download_url === `/api/resources/${item.id}/download/`
}
export async function listResources(forum: string) {
  const value = await request(`/resources/?forum=${encodeURIComponent(forum)}`)
  if (!Array.isArray(value) || !value.every(isResource)) throw new Error('Unexpected resource response. Refresh and try again.')
  return value
}
export async function uploadResource(forum: string, file: File) {
  if (!/\.(md|pdf)$/i.test(file.name) || file.size > 10 * 1024 * 1024) throw new Error('Choose a Markdown (.md) or PDF file up to 10 MiB.')
  const form = new FormData()
  form.set('forum', forum); form.set('file', file)
  const value = await request('/resources/', 'POST', form)
  if (!isResource(value) || value.forum !== forum) throw new Error('Unexpected upload response. Refresh resources before trying again.')
  return value
}
