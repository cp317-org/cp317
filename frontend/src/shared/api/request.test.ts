import { beforeEach, expect, it, vi } from 'vitest'
import { request } from './request'
import { signOut } from './study-client'
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
beforeEach(() => vi.unstubAllGlobals())

it('shows the field correction inside actual wrapped DRF validation responses', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ detail: 'Check the submitted fields.', errors: { tags: ['Ensure this field has no more than 10 elements.'] } }, 400)))
  await expect(request('/forums/posts/', 'POST', {})).rejects.toThrow('no more than 10 elements')
})

it('sends multipart uploads with CSRF and lets the browser supply the boundary', async () => {
  document.cookie = 'csrftoken=upload-token; path=/'
  const fetch = vi.fn().mockResolvedValue(json({ id: 'upload' }))
  vi.stubGlobal('fetch', fetch)
  const body = new FormData(); body.set('file', new File(['# Notes'], 'notes.md'))
  await request('/resources/', 'POST', body)
  expect(fetch).toHaveBeenCalledWith('/api/resources/', expect.objectContaining({ body, credentials: 'include', headers: { Accept: 'application/json', 'X-CSRFToken': 'upload-token' } }))
})

it('treats a confirmed expired session as signed out but preserves CSRF and network errors', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({}, 403)).mockResolvedValueOnce(json({}, 403)))
  await expect(signOut()).resolves.toBeUndefined()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({ detail: 'CSRF verification failed.' }, 403)).mockResolvedValueOnce(json({ user: { id: '1', username: 'alice' } })))
  await expect(signOut()).rejects.toThrow('CSRF verification failed')
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
  await expect(signOut()).rejects.toThrow('Cannot connect')
})
