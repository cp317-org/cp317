import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { SharedResources } from './SharedResources'
const id = '11111111-1111-4111-8111-111111111111'
const resource = { id: '22222222-2222-4222-8222-222222222222', forum: id, owner_username: 'alice', name: 'notes.md', size: 12, content_type: 'text/markdown', created_at: '2026-11-12T12:00:00Z', download_url: '/api/resources/22222222-2222-4222-8222-222222222222/download/' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
beforeEach(() => vi.unstubAllGlobals())
it('keeps a failed upload selected and supports retry, download, and reporting', async () => {
  let submissions = 0
  const fetch = vi.fn(async (_url: string, options: RequestInit) => {
    if (options.method === 'POST') return ++submissions === 1 ? json({ detail: 'Storage unavailable' }, 503) : json(resource, 201)
    return json(submissions > 1 ? [resource] : [])
  })
  vi.stubGlobal('fetch', fetch)
  render(<SharedResources forum={id} canUpload username="alice" />)
  await screen.findByText('No shared files yet.')
  const file = new File(['# Study notes'], 'notes.md', { type: 'text/markdown' })
  fireEvent.change(screen.getByLabelText(/Share a Markdown/), { target: { files: [file] } })
  fireEvent.click(screen.getByRole('button', { name: 'Upload file' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Storage unavailable')
  expect(screen.getByRole('button', { name: 'Upload file' })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: 'Upload file' }))
  expect(await screen.findByRole('link', { name: 'notes.md' })).toHaveAttribute('href', resource.download_url)
  expect(screen.getByRole('link', { name: 'notes.md' })).toHaveAttribute('target', '_blank')
  await waitFor(() => expect(screen.getByRole('button', { name: 'Upload file' })).toBeDisabled())
  expect(screen.getByRole('button', { name: 'Report file' })).toBeInTheDocument()
  const posts = fetch.mock.calls.filter(([, options]) => options.method === 'POST')
  expect((posts[1][1].body as FormData).get('file')).toBe(file)
})
it('offers no upload to non-members reading a public group', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json([resource])))
  render(<SharedResources forum={id} canUpload={false} />)
  await screen.findByRole('link', { name: 'notes.md' })
  expect(screen.queryByLabelText(/Share a Markdown/)).not.toBeInTheDocument()
})

it('keeps a confirmed upload when a pre-upload moderation refresh arrives afterward', async () => {
  let reads = 0
  let finishUpload!: (value: Response) => void
  let finishRefresh!: (value: Response) => void
  vi.stubGlobal('fetch', vi.fn(async (_url: string, options: RequestInit) => {
    if (options.method === 'POST') return new Promise<Response>(resolve => { finishUpload = resolve })
    if (++reads === 1) return json([])
    if (reads === 2) return new Promise<Response>(resolve => { finishRefresh = resolve })
    return json([resource])
  }))
  const view = render(<SharedResources forum={id} canUpload refreshVersion={0} />)
  await screen.findByText('No shared files yet.')
  fireEvent.change(screen.getByLabelText(/Share a Markdown/), { target: { files: [new File(['# Notes'], 'notes.md')] } })
  fireEvent.click(screen.getByRole('button', { name: 'Upload file' }))
  view.rerender(<SharedResources forum={id} canUpload refreshVersion={1} />)
  await act(async () => finishUpload(json(resource, 201)))
  await screen.findByRole('link', { name: resource.name })
  await act(async () => finishRefresh(json([])))
  expect(screen.getByRole('link', { name: resource.name })).toBeInTheDocument()
  expect(screen.getByLabelText(/Share a Markdown/)).toHaveValue('')
})
