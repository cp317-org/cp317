import { fireEvent, render, screen, waitFor } from '@testing-library/react'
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
    return json([])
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
