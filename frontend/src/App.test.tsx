import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import type { Note } from './shared/api/study-client'

const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const apiNote: Note = { id: 'n1', title: 'Backend note', content: '# A saved note', updated_at: '2026-10-28T12:00:00Z' }

beforeEach(() => { window.localStorage.clear() })
afterEach(() => { vi.unstubAllEnvs() })

async function openDemo() {
  const result = render(<App />)
  await waitFor(() => expect(screen.getByLabelText('Note title')).toHaveValue('Scrum fundamentals'))
  return result
}

describe('notes workspace', () => {
  it('keeps the study pane divider aligned with pointer movement', async () => {
    await openDemo()
    const workspace = document.querySelector('.workspace') as HTMLElement
    const divider = screen.getByRole('separator', { name: 'Resize study pane' })
    fireEvent.pointerDown(divider, { pointerId: 1, clientX: 500 })
    fireEvent.pointerMove(divider, { pointerId: 1, clientX: 520 })
    fireEvent.pointerUp(divider, { pointerId: 1, clientX: 520 })
    expect(workspace.style.getPropertyValue('--study-pane-width')).toBe('300px')
  })

  it('opens the phone library from Notes and returns focus after choosing a note', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    await openDemo()
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }))
    expect(screen.getByRole('button', { name: 'Close library' })).toBeVisible()
    expect(screen.getByRole('complementary', { name: 'Your library' })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Open note Designing a REST API' }))
    expect(screen.queryByRole('button', { name: 'Close library' })).toBeNull()
    expect(screen.getByLabelText('Note title')).toHaveValue('Designing a REST API')
    expect(screen.getByRole('main')).toHaveFocus()
  })

  it('protects a demo draft at the discussion sign-in shortcut and on the return trip', async () => {
    await openDemo()
    fireEvent.change(screen.getByLabelText('Markdown note'), { target: { value: 'My unfinished paragraph' } })
    fireEvent.click(screen.getByRole('button', { name: 'Discussions' }))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    fireEvent.click(screen.getByRole('button', { name: 'Switch to account workspace' }))
    expect(confirm).toHaveBeenCalledOnce()
    await act(async () => { window.history.back() })
    await waitFor(() => expect(screen.getByLabelText('Markdown note')).toBeVisible())
    expect(screen.getByLabelText('Markdown note')).toHaveValue('My unfinished paragraph')
    expect(screen.getByText('Not saved')).toBeVisible()
  })

  it('creates, edits, searches, previews, and reopens a persisted note without a backend', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const { unmount } = await openDemo()
    fireEvent.click(screen.getByRole('button', { name: /new note/i }))
    expect(screen.getByRole('button', { name: 'Save note' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Note title'), { target: { value: 'Integration plan' } })
    fireEvent.change(screen.getByLabelText('Markdown note'), { target: { value: '# Contract\n\n**Keep data safe.**' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
    expect(screen.getByRole('heading', { name: 'Contract' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }))
    expect(await screen.findByText('Saved in this browser.')).toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'integration' } })
    expect(screen.getByRole('button', { name: 'Open note Integration plan' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Designing a REST API/ })).not.toBeInTheDocument()
    unmount()
    render(<App />)
    await waitFor(() => expect(screen.getByLabelText('Note title')).toHaveValue('Integration plan'))
    expect(screen.getByLabelText('Markdown note')).toHaveValue('# Contract\n\n**Keep data safe.**')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('keeps unsaved work in its own note tab and guards leaving the workspace', async () => {
    await openDemo()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    fireEvent.change(screen.getByLabelText('Markdown note'), { target: { value: 'Unsaved important text' } })
    expect(screen.getByRole('button', { name: /explain this note/i })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /Designing a REST API/ }))
    expect(confirm).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Note title')).toHaveValue('Designing a REST API')
    expect(screen.getAllByRole('tab')).toHaveLength(2)
    fireEvent.click(screen.getByRole('tab', { name: 'Scrum fundamentals' }))
    expect(screen.getByLabelText('Markdown note')).toHaveValue('Unsaved important text')
    fireEvent.change(screen.getByRole('combobox', { name: 'Data source' }), { target: { value: 'api' } })
    expect(confirm).toHaveBeenCalledOnce()
    expect(screen.getByRole('combobox', { name: 'Data source' })).toHaveValue('demo')
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })

  it('supports chat follow-ups and saves a quiz for reopening and scoring', async () => {
    const { unmount } = await openDemo()
    fireEvent.click(screen.getByRole('button', { name: 'Explain this note' }))
    expect(await screen.findByText('Sample reply')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Ask about this note'), { target: { value: 'What is a sprint review?' } })
    fireEvent.click(screen.getByRole('button', { name: /send message/i }))
    await waitFor(() => expect(screen.getAllByText('Sample reply')).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: 'Saved quizzes' }))
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }))
    expect(screen.getAllByText('Sample reply')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }))
    expect(screen.queryByText('Sample reply')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Ask about this note')).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Explain this note' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Quizzes' }))
    fireEvent.click(screen.getByRole('button', { name: 'Generate quiz' }))
    await screen.findByRole('button', { name: 'Save quiz' })
    fireEvent.click(screen.getByRole('button', { name: 'Saved quizzes' }))
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Save quiz' }))
    expect(await screen.findByText(/Quiz saved. Open it to record your attempts/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Check answers' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open saved quiz' }))
    expect(screen.getByRole('heading', { name: 'Scrum fundamentals · practice', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Check answers' })).toBeDisabled()
    const questions = screen.getAllByRole('group')
    fireEvent.click(within(questions[0]).getAllByRole('radio')[0])
    fireEvent.click(within(questions[1]).getAllByRole('radio')[1])
    fireEvent.click(screen.getByRole('button', { name: 'Check answers' }))
    expect(await screen.findByRole('status')).toHaveTextContent('2 of 2 correct')
    unmount()
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Scrum fundamentals · practice', level: 1 })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Attempt history' }))
    const history = await screen.findByRole('table', { name: 'Quiz attempts, newest first' })
    expect(within(history).getByRole('row', { name: /#1 · Full quiz/ })).toHaveTextContent('2 / 2')
  })
})

describe('backend integration', () => {
  it('opens the account workspace in production without demo controls or sample data', async () => {
    vi.stubEnv('DEV', false)
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith('/auth/me/')) return response({ user: { id: '1', username: 'student' } })
      if (url.endsWith('/health/')) return response({ status: 'ok', database: 'ok' })
      return response(url.endsWith('/notes/') ? [apiNote] : [])
    })
    vi.stubGlobal('fetch', fetch)
    render(<App />)
    await waitFor(() => expect(screen.getByLabelText('Note title')).toHaveValue('Backend note'))
    expect(screen.queryByRole('combobox', { name: 'Data source' })).not.toBeInTheDocument()
    expect(screen.queryByText(/browser demo|sample responses/i)).not.toBeInTheDocument()
    expect(localStorage.length).toBe(0)
    expect(screen.getByText('AI can make mistakes. Check answers against your course materials.')).toBeInTheDocument()
  })

  it('requires sign-in in production and offers no browser-demo bypass', async () => {
    vi.stubEnv('DEV', false)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({}, 403)))
    render(<App />)
    await screen.findByRole('button', { name: 'Sign in' })
    expect(screen.queryByRole('button', { name: /browser demo/i })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Note title')).not.toBeInTheDocument()
  })

  it('keeps a newly saved quiz when an older library response arrives afterward', async () => {
    let resolveLibrary!: (response: Response) => void
    const quiz = { note_id: 'n1', title: 'New practice', questions: [{ id: 'q1', prompt: 'Which one?', options: ['A', 'B'], answer_index: 0, explanation: 'A is correct.' }] }
    vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
      if (url.endsWith('/auth/me/')) return response({ user: { id: '1', username: 'student' } })
      if (url.endsWith('/health/')) return response({ status: 'ok', database: 'ok' })
      if (url.endsWith('/notes/')) return response([apiNote])
      if (url.endsWith('/quiz/')) return response(quiz)
      if (options.method === 'POST') return response({ ...quiz, id: 'quiz1', created_at: apiNote.updated_at })
      return new Promise<Response>(resolve => { resolveLibrary = resolve })
    }))
    await openDemo()
    fireEvent.change(screen.getByRole('combobox', { name: 'Data source' }), { target: { value: 'api' } })
    await waitFor(() => expect(screen.getByLabelText('Note title')).toHaveValue('Backend note'))
    fireEvent.click(screen.getByRole('button', { name: 'Quizzes' }))
    fireEvent.click(screen.getByRole('button', { name: 'Generate quiz' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Save quiz' }))
    await screen.findByText(/Quiz saved. Open it to record your attempts/)
    await act(async () => { resolveLibrary(response([])) })
    fireEvent.click(screen.getByRole('button', { name: 'Saved quizzes' }))
    expect(screen.getByRole('heading', { level: 1, name: 'New practice' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open quiz New practice' })).toBeInTheDocument()
  })

  it('shows missing API routes without substituting demo notes, and can retry', async () => {
    let available = false
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith('/auth/me/')) return response({ user: { id: '1', username: 'student' } })
      if (url.endsWith('/health/')) return response({ status: 'ok', database: 'ok' })
      return available ? response(url.endsWith('/notes/') ? [apiNote] : []) : response({}, 404)
    })
    vi.stubGlobal('fetch', fetch)
    await openDemo()
    fireEvent.change(screen.getByRole('combobox', { name: 'Data source' }), { target: { value: 'api' } })
    expect(await screen.findByRole('alert')).toHaveTextContent('404')
    expect(screen.getByLabelText('Note title')).toHaveValue('')
    expect(screen.queryByRole('button', { name: /Scrum fundamentals/ })).not.toBeInTheDocument()
    expect(await screen.findByText('Connected')).toBeInTheDocument()
    available = true
    fireEvent.click(screen.getByRole('button', { name: 'Retry library' }))
    await waitFor(() => expect(screen.getByLabelText('Note title')).toHaveValue('Backend note'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('preserves edited content after a failed API save and sends the same data on retry', async () => {
    let failSave = true
    const fetch = vi.fn(async (url: string, options: RequestInit) => {
      if (url.endsWith('/auth/me/')) return response({ user: { id: '1', username: 'student' } })
      if (url.endsWith('/health/')) return response({ status: 'ok', database: 'ok' })
      if (options?.method === 'PATCH') return failSave ? response({}, 503) : response({ ...apiNote, content: 'Changed content' })
      return response(url.endsWith('/notes/') ? [apiNote] : [])
    })
    vi.stubGlobal('fetch', fetch)
    await openDemo()
    fireEvent.change(screen.getByRole('combobox', { name: 'Data source' }), { target: { value: 'api' } })
    await waitFor(() => expect(screen.getByLabelText('Note title')).toHaveValue('Backend note'))
    fireEvent.change(screen.getByLabelText('Markdown note'), { target: { value: 'Changed content' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('503')
    expect(screen.getByLabelText('Markdown note')).toHaveValue('Changed content')
    failSave = false
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }))
    expect(await screen.findByText('Saved to your account.')).toBeInTheDocument()
    expect(fetch).toHaveBeenLastCalledWith('/api/notes/n1/', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ title: 'Backend note', content: 'Changed content' }) }))
  })

  it('does not insert a late chat response into another note', async () => {
    let resolveChat!: (response: Response) => void
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith('/health/')) return response({ status: 'ok', database: 'ok' })
      if (url.endsWith('/auth/me/')) return response({ user: { id: '1', username: 'student' } })
      if (url.endsWith('/chat/')) return new Promise<Response>(resolve => { resolveChat = resolve })
      return response(url.endsWith('/notes/') ? [apiNote, { ...apiNote, id: 'n2', title: 'Another note' }] : [])
    })
    vi.stubGlobal('fetch', fetch)
    await openDemo()
    fireEvent.change(screen.getByRole('combobox', { name: 'Data source' }), { target: { value: 'api' } })
    await waitFor(() => expect(screen.getByLabelText('Note title')).toHaveValue('Backend note'))
    fireEvent.click(screen.getByRole('button', { name: 'Explain this note' }))
    fireEvent.click(screen.getByRole('button', { name: /Another note/ }))
    await act(async () => { resolveChat(response({ role: 'assistant', content: 'Late answer for old note' })) })
    expect(screen.getByLabelText('Note title')).toHaveValue('Another note')
    expect(screen.queryByText('Late answer for old note')).not.toBeInTheDocument()
  })
})
