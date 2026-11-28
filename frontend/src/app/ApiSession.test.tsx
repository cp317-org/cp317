import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import App from '../App'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => {
  localStorage.clear()
  document.cookie = 'csrftoken=; Max-Age=0; path=/'
})

it('signs in with CSRF, uses the rotated token, and clears private data on sign out', async () => {
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith('/auth/me/')) return json({}, 403)
    if (url.endsWith('/auth/csrf/')) { document.cookie = 'csrftoken=initial; path=/'; return json({ csrfToken: 'initial' }) }
    if (url.endsWith('/auth/login/')) { document.cookie = 'csrftoken=rotated; path=/'; return json({ user: { id: '1', username: 'student' } }) }
    if (url.endsWith('/auth/logout/')) return json({ detail: 'Signed out.' })
    if (url.endsWith('/health/')) return json({ status: 'ok', database: 'ok' })
    if (url.endsWith('/notes/')) return json([{ id: 'private', title: 'Private note', content: 'Private content', updated_at: '2026-10-29T12:00:00Z' }])
    return json([])
  })
  vi.stubGlobal('fetch', fetch)
  render(<App />)
  fireEvent.change(screen.getByRole('combobox', { name: 'Data source' }), { target: { value: 'api' } })
  await screen.findByRole('button', { name: 'Sign in' })
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/notes/'))).toBe(false)
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'student' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'test-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  await waitFor(() => expect(screen.getByLabelText('Note title')).toHaveValue('Private note'))
  expect(fetch).toHaveBeenCalledWith('/api/auth/login/', expect.objectContaining({
    headers: expect.objectContaining({ 'X-CSRFToken': 'initial' }),
  }))
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  await screen.findByRole('button', { name: 'Sign in' })
  expect(fetch).toHaveBeenLastCalledWith('/api/auth/logout/', expect.objectContaining({
    headers: expect.objectContaining({ 'X-CSRFToken': 'rotated' }),
  }))
  expect(screen.queryByDisplayValue('Private note')).not.toBeInTheDocument()
  expect(screen.queryByText('Private content')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Password')).toHaveValue('')
})

it('keeps failed authentication visible without opening a private workspace', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/auth/me/')) return json({}, 403)
    if (url.endsWith('/auth/csrf/')) return json({ csrfToken: 'token' })
    return json({ detail: 'Invalid username or password.' }, 403)
  }))
  render(<App />)
  fireEvent.change(screen.getByRole('combobox', { name: 'Data source' }), { target: { value: 'api' } })
  await screen.findByRole('button', { name: 'Sign in' })
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'student' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid username or password.')
  expect(screen.queryByLabelText('Note title')).not.toBeInTheDocument()
})

it('clears private state when sign out confirms the session already expired', async () => {
  let expired = false
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/auth/me/')) return expired ? json({}, 403) : json({ user: { id: '1', username: 'student' } })
    if (url.endsWith('/auth/logout/')) { expired = true; return json({}, 403) }
    if (url.endsWith('/health/')) return json({ status: 'ok', database: 'ok' })
    if (url.endsWith('/notes/')) return json([{ id: 'private', title: 'Private note', content: 'Private content', updated_at: '2026-10-29T12:00:00Z' }])
    return json([])
  }))
  render(<App />)
  fireEvent.change(screen.getByRole('combobox', { name: 'Data source' }), { target: { value: 'api' } })
  await waitFor(() => expect(screen.getByLabelText('Note title')).toHaveValue('Private note'))
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  await screen.findByRole('button', { name: 'Sign in' })
  expect(screen.queryByDisplayValue('Private note')).not.toBeInTheDocument()
})

it('shows logout network failures while browsing discussions', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/auth/me/')) return json({ user: { id: '1', username: 'student' } })
    if (url.endsWith('/auth/logout/')) throw new TypeError('offline')
    if (url.endsWith('/health/')) return json({ status: 'ok', database: 'ok' })
    return json([])
  }))
  render(<App />)
  fireEvent.change(screen.getByRole('combobox', { name: 'Data source' }), { target: { value: 'api' } })
  await screen.findByRole('button', { name: 'Sign out' })
  fireEvent.click(screen.getByRole('button', { name: 'Discussions' }))
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Cannot connect')
  expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
})

it('reloads the authenticated workspace when another tab switches accounts', async () => {
  let account = 'Alice'
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/auth/me/')) return json({ user: { id: account, username: account } })
    if (url.endsWith('/health/')) return json({ status: 'ok', database: 'ok' })
    if (url.endsWith('/notes/')) return json([{ id: account, title: account + ' note', content: 'Private', updated_at: '2026-11-27T09:00:00Z' }])
    return json([])
  }))
  render(<App />)
  fireEvent.change(screen.getByRole('combobox', { name: 'Data source' }), { target: { value: 'api' } })
  await waitFor(() => expect(screen.getByLabelText('Note title')).toHaveValue('Alice note'))
  fireEvent.change(screen.getByLabelText('Note title'), { target: { value: 'Alice draft' } })
  const restored = new Event('pageshow')
  Object.defineProperty(restored, 'persisted', { value: true })
  fireEvent(window, restored)
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/auth/me/')).toHaveLength(2))
  expect(screen.getByLabelText('Note title')).toHaveValue('Alice draft')
  account = 'Bob'
  fireEvent(window, new StorageEvent('storage', { key: 'studyspace:session-changed', newValue: 'changed' }))
  await waitFor(() => expect(screen.getByLabelText('Note title')).toHaveValue('Bob note'))
  expect(screen.queryByDisplayValue('Alice note')).toBeNull()
})

it('opens account creation directly at /signup and clears the path after registration', async () => {
  window.history.replaceState(null, '', '/signup')
  try {
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith('/auth/me/')) return json({}, 403)
      if (url.endsWith('/auth/register/')) return json({ user: { id: 'new', username: 'student' } })
      if (url.endsWith('/health/')) return json({ status: 'ok', database: 'ok' })
      return json([])
    })
    vi.stubGlobal('fetch', fetch)
    render(<App />)
    const button = await screen.findByRole('button', { name: 'Create account' })
    expect(window.location.pathname).toBe('/signup')
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'student' } })
    for (const label of ['Password', 'Confirm password']) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: 'test-password' } })
    }
    fireEvent.click(button)
    await screen.findByRole('button', { name: 'Sign out' })
    expect(window.location.pathname).toBe('/')
    expect(fetch.mock.calls.some(([path]) => path.endsWith('/auth/register/'))).toBe(true)
  } finally { window.history.replaceState(null, '', '/') }
})
