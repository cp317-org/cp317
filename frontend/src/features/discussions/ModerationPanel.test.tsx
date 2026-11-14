import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { ModerationPanel } from './ModerationPanel'
const report = { id: '11111111-1111-4111-8111-111111111111', reporter: '2', reporter_username: 'bob', forum: '22222222-2222-4222-8222-222222222222', comment: null, resource: null, reason: 'Spam', is_resolved: false, created_at: '2026-11-12T12:00:00Z', target_kind: 'post', target_title: 'Reported post', target_content: 'Unwanted content' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
beforeEach(() => vi.unstubAllGlobals())
it('removes only after server approval and refreshes shared content', async () => {
  const fetch = vi.fn(async (_url: string, options: RequestInit) => json(options.method === 'PATCH' ? { ...report, is_resolved: true } : [report]))
  vi.stubGlobal('fetch', fetch)
  const changed = vi.fn()
  render(<ModerationPanel changed={changed} />)
  await screen.findByText('Reported post')
  fireEvent.click(screen.getByRole('button', { name: 'Remove content' }))
  await waitFor(() => expect(changed).toHaveBeenCalledOnce())
  expect(fetch).toHaveBeenLastCalledWith(`/api/forums/reports/${report.id}/`, expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ action: 'remove' }) }))
  expect(screen.queryByText('Reported post')).not.toBeInTheDocument()
})
it('keeps the report and shows a denied moderation attempt', async () => {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, options: RequestInit) => options.method === 'PATCH' ? json({}, 404) : json([report])))
  const changed = vi.fn()
  render(<ModerationPanel changed={changed} />)
  await screen.findByText('Reported post')
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss report' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('404')
  expect(screen.getByText('Reported post')).toBeInTheDocument()
  expect(changed).not.toHaveBeenCalled()
})

it('waits for an outstanding refresh before allowing report resolution', async () => {
  let finishRefresh!: (value: Response) => void
  let reads = 0
  const fetch = vi.fn(async (_url: string, options: RequestInit) => {
    if (options.method === 'PATCH') return json({ ...report, is_resolved: true })
    if (++reads === 1) return json([report])
    return new Promise<Response>(resolve => { finishRefresh = resolve })
  })
  vi.stubGlobal('fetch', fetch)
  const changed = vi.fn()
  render(<ModerationPanel changed={changed} />)
  await screen.findByText('Reported post')
  fireEvent.click(screen.getByRole('button', { name: 'Refresh reports' }))
  const remove = screen.getByRole('button', { name: 'Remove content' })
  expect(remove).toBeDisabled()
  fireEvent.click(remove)
  expect(fetch.mock.calls.some(([, options]) => options.method === 'PATCH')).toBe(false)
  await act(async () => finishRefresh(json([report])))
  fireEvent.click(screen.getByRole('button', { name: 'Remove content' }))
  await waitFor(() => expect(changed).toHaveBeenCalledOnce())
  expect(screen.queryByText('Reported post')).not.toBeInTheDocument()
})
