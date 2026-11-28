import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from '../App'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const note = { id: 'note', title: 'Saved note', content: '# Existing work', updated_at: '2026-11-13T12:00:00Z' }
beforeEach(() => { window.history.replaceState(null, '', '/'); localStorage.clear() })
afterEach(() => { window.history.replaceState(null, '', '/') })

it('requires sign-in for a direct /keys visit and opens the same panel after authentication', async () => {
  window.history.replaceState(null, '', '/keys')
  const fetch = vi.fn(async (url: string, _options?: RequestInit) => {
    if (url.endsWith('/auth/me/')) return json({}, 403)
    if (url.endsWith('/auth/csrf/')) { document.cookie = 'csrftoken=token; path=/'; return json({ csrfToken: 'token' }) }
    if (url.endsWith('/auth/login/')) return json({ user: { id: '1', username: 'student' } })
    if (url.endsWith('/health/')) return json({ status: 'ok', database: 'ok' })
    return json([])
  })
  vi.stubGlobal('fetch', fetch)
  render(<App />)
  await screen.findByRole('button', { name: 'Sign in' })
  expect(screen.queryByLabelText('API key')).not.toBeInTheDocument()
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/keys/'))).toBe(false)
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'student' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'test-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  expect(await screen.findByRole('heading', { name: 'Saved Gemini keys' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
  await screen.findByText('No saved keys.')
  expect(screen.queryByLabelText('API key')).not.toBeInTheDocument()
})

it('requests a summary for the saved note without looking up personal keys', async () => {
  const fetch = vi.fn(async (url: string, _options?: RequestInit) => {
    if (url.endsWith('/auth/me/')) return json({ user: { id: '1', username: 'student' } })
    if (url.endsWith('/health/')) return json({ status: 'ok', database: 'ok' })
    if (url.endsWith('/notes/')) return json([note])
    if (url.endsWith('/notes/note/chat/')) return json({ role: 'assistant', content: 'A summary of the saved note.' })
    return json([])
  })
  vi.stubGlobal('fetch', fetch)
  render(<App />)
  fireEvent.change(screen.getByRole('combobox', { name: 'Data source' }), { target: { value: 'api' } })
  await waitFor(() => expect(screen.getByLabelText('Note title')).toHaveValue('Saved note'))
  fireEvent.click(screen.getByRole('button', { name: 'Summarize this note' }))
  expect(await screen.findByText('A summary of the saved note.')).toBeInTheDocument()
  const summary = fetch.mock.calls.find(([url]) => url.endsWith('/notes/note/chat/'))
  expect(summary?.[1]?.method).toBe('POST')
  expect(JSON.parse(String(summary?.[1]?.body))).toEqual({ messages: [{ role: 'user', content: 'Summarize this note' }] })
  expect(screen.queryByRole('button', { name: /api keys/i })).not.toBeInTheDocument()
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/keys/'))).toBe(false)
})
