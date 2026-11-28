import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import App from '../../App'
import { videoApi } from '../../shared/api/videos'
import type { Video } from '../../shared/api/videos'
import { useVideoLibrary } from './useVideoLibrary'

const note = { id: 'note-1', title: 'The water cycle', content: 'Water evaporates.', updated_at: '2026-11-25T10:00:00Z' }
const job: Video = {
  id: 'video-1', note_id: note.id, title: 'Water cycle preview', format: 'slides', status: 'queued', renderer: 'preview',
  saved: false, favorite: false, created_at: note.updated_at, updated_at: note.updated_at, error: null, playback_url: null, storyboard: [],
}
const ready: Video = { ...job, status: 'done', playback_url: '/api/videos/video-1/play/', storyboard: [{ title: 'Phase changes', text: 'Water evaporates.' }] }
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })
afterEach(() => { window.history.replaceState(null, '', '/'); window.sessionStorage.clear() })

function mockApi(handler: (path: string, method: string, body: Record<string, unknown>) => Response | Promise<Response>) {
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/auth/me/') return json({ user: { id: 's1', username: 'student' } })
    if (url === '/api/health/') return json({ status: 'ok', database: 'ok' })
    if (url === '/api/notes/') return json([note])
    if (url === '/api/quizzes/') return json([])
    return handler(url, options?.method ?? 'GET', options?.body ? JSON.parse(options.body as string) : {})
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

it('creates from a saved note, reuses a request ID after a dropped response, and restores the job after a reload', async () => {
  let row: Video | null = null
  const sent: Record<string, unknown>[] = []
  mockApi((path, method, body) => {
    if (path === '/api/videos/') return json(row ? [row] : [])
    if (path === '/api/notes/note-1/videos/' && method === 'POST') {
      sent.push(body)
      row = { ...job, format: 'animation' }
      if (sent.length === 1) throw new TypeError('lost response')
      return json(row, 202)
    }
    throw new Error(path)
  })
  window.history.replaceState(null, '', '/#videos')
  const { unmount } = render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: 'Notes' }))
  await waitFor(() => expect(screen.getByLabelText('Note title')).toHaveValue(note.title))
  fireEvent.click(within(screen.getByRole('complementary', { name: 'Your library' })).getByRole('button', { name: 'Videos' }))
  fireEvent.click(screen.getByRole('button', { name: 'Create video' }))
  fireEvent.click(screen.getByLabelText('Animated explainer'))
  const generate = screen.getByRole('button', { name: 'Generate video' })
  fireEvent.click(generate)
  expect(await screen.findByRole('alert')).toHaveTextContent('Cannot connect')
  fireEvent.click(generate)
  expect(await screen.findByRole('heading', { name: job.title })).toBeVisible()
  expect(within(screen.getByRole('main')).getByRole('status').textContent).toContain('Queued')
  expect(sent).toHaveLength(2)
  expect(sent[0]).toEqual({ format: 'animation', request_id: expect.stringMatching(/^[\da-f-]{36}$/) })
  expect(sent[1]).toEqual(sent[0])
  expect(window.location.hash).toBe('#videos/video-1')
  unmount()
  row = { ...ready, format: 'animation' }
  render(<App />)
  expect(await screen.findByLabelText('Test renderer sample video')).toHaveAttribute('src', '/api/videos/video-1/play/')
  expect(screen.getByText('Phase changes')).toBeVisible()
  expect(screen.getByText(/fixed clip/)).toBeVisible()
})

it('saves and names a draft, renames and favorites a saved video, filters the library and confirms deletion', async () => {
  let row: Video | null = { ...ready }
  mockApi((path, method, body) => {
    if (path === '/api/videos/') return json(row ? [row] : [])
    if (path === '/api/videos/video-1/' && method === 'PATCH') {
      row = { ...row!, ...body }
      return json(row)
    }
    if (path === '/api/videos/video-1/' && method === 'DELETE') {
      row = null
      return new Response(null, { status: 204 })
    }
    throw new Error(path)
  })
  window.history.replaceState(null, '', '/#videos/video-1')
  render(<App />)
  fireEvent.change(await screen.findByLabelText('Video name'), { target: { value: 'Review for Friday' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save video' }))
  expect(await screen.findByRole('heading', { name: 'Review for Friday' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
  fireEvent.change(screen.getByLabelText('Video name'), { target: { value: 'Exam review' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save name' }))
  expect(await screen.findByRole('heading', { name: 'Exam review' })).toBeVisible()
  fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'favorites' } })
  expect(screen.queryByRole('button', { name: 'Open video Exam review' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Add to favorites' }))
  expect(await screen.findByRole('button', { name: 'Open video Exam review' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Delete video' }))
  expect(row).not.toBeNull()
  fireEvent.click(within(screen.getByRole('group', { name: 'Confirm deletion' })).getByRole('button', { name: 'Confirm delete' }))
  expect(await screen.findByRole('heading', { name: 'Create a video' })).toBeVisible()
  expect(row).toBeNull()
})

it('keeps the last known job through poll failures and stops polling after completion', async () => {
  vi.useFakeTimers()
  const list = vi.spyOn(videoApi, 'list').mockResolvedValueOnce([job]).mockRejectedValueOnce(new Error('Disconnected')).mockResolvedValueOnce([ready])
  const { result } = renderHook(() => useVideoLibrary(true))
  await act(async () => {})
  expect(result.current.rows[0].status).toBe('queued')
  await act(async () => { await vi.advanceTimersByTimeAsync(2500) })
  expect(result.current.error).toBe('Disconnected')
  expect(result.current.rows).toEqual([job])
  await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
  expect(result.current.error).toBe('')
  expect(result.current.rows).toEqual([ready])
  await act(async () => { await vi.advanceTimersByTimeAsync(30000) })
  expect(list).toHaveBeenCalledTimes(3)
})

it('discards a list response that was in flight before a successful change', async () => {
  let stale!: (rows: Video[]) => void
  const saved = { ...ready, saved: true }
  vi.spyOn(videoApi, 'list').mockReturnValueOnce(new Promise(resolve => { stale = resolve })).mockResolvedValueOnce([saved])
  const { result } = renderHook(() => useVideoLibrary(true))
  await act(async () => { result.current.apply(saved) })
  await act(async () => { stale([job]) })
  expect(result.current.rows).toEqual([saved])
})

it('unmounts the player when leaving the workspace and restores the video when returning', async () => {
  mockApi(path => json(path === '/api/videos/' ? [ready] : []))
  window.history.replaceState(null, '', '/#videos/video-1')
  render(<App />)
  const original = await screen.findByLabelText('Test renderer sample video')
  fireEvent.click(screen.getByRole('button', { name: 'Discussions' }))
  expect(original).not.toBeInTheDocument()
  expect(window.location.hash).toBe('')
  fireEvent.click(screen.getByRole('button', { name: 'Study workspace' }))
  expect(await screen.findByLabelText('Test renderer sample video')).toBeVisible()
  expect(window.location.hash).toBe('#videos/video-1')
})

it.each([401, 403])('removes private rows and stops automatic polling after %s', async status => {
  vi.useFakeTimers()
  const { ApiError } = await import('../../shared/api/request')
  const list = vi.spyOn(videoApi, 'list').mockResolvedValueOnce([job]).mockRejectedValueOnce(new ApiError(status, 'Sign in again.')).mockResolvedValueOnce([ready])
  const { result } = renderHook(() => useVideoLibrary(true))
  await act(async () => {})
  await act(async () => { await vi.advanceTimersByTimeAsync(2500) })
  expect(result.current.rows).toEqual([])
  expect(result.current.accessDenied).toBe(true)
  await act(async () => { await vi.advanceTimersByTimeAsync(60000) })
  expect(list).toHaveBeenCalledTimes(2)
  await act(async () => { result.current.refresh() })
  expect(result.current.rows).toEqual([ready])
  expect(result.current.accessDenied).toBe(false)
})

it('tracks edited hashes and browser history so actions always apply to the visible video', async () => {
  const other = { ...ready, id: 'video-2', title: 'Another video' }
  let rows = [ready, other]
  const removals: string[] = []
  mockApi((path, method) => {
    if (path === '/api/videos/') return json(rows)
    if (method === 'DELETE') {
      removals.push(path)
      rows = rows.filter(video => path !== `/api/videos/${video.id}/`)
      return new Response(null, { status: 204 })
    }
    throw new Error(path)
  })
  window.history.replaceState(null, '', '/#videos/video-1')
  render(<App />)
  await screen.findByRole('heading', { name: ready.title })
  fireEvent.click(screen.getByRole('button', { name: 'Delete video' }))
  await act(async () => { window.location.hash = '#videos/video-2' })
  expect(await screen.findByRole('heading', { name: other.title })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Confirm delete' })).toBeNull()
  await act(async () => { window.history.back() })
  expect(await screen.findByRole('heading', { name: ready.title })).toBeVisible()
  await act(async () => { window.history.forward() })
  expect(await screen.findByRole('heading', { name: other.title })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Delete video' }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }))
  await screen.findByRole('heading', { name: 'Create a video' })
  expect(removals).toEqual(['/api/videos/video-2/'])
  await act(async () => { window.location.hash = '#study-tools' })
  expect(await screen.findByLabelText('Note title')).toHaveValue(note.title)
})

it('plays completed provider output with its own storyboard and without the fixed sample transcript', async () => {
  const real: Video = { ...ready, renderer: 'json2video', title: 'Water lesson' }
  mockApi(path => json(path === '/api/videos/' ? [real] : []))
  window.history.replaceState(null, '', '/#videos/video-1')
  render(<App />)
  const player = await screen.findByLabelText('Video player for Water lesson')
  expect(player).toHaveAttribute('src', '/api/videos/video-1/play/')
  expect(screen.getByText('Water evaporates.')).toBeVisible()
  expect(screen.queryByText('Sample transcript')).toBeNull()
  expect(screen.queryByText(/During evaporation/)).toBeNull()
})
