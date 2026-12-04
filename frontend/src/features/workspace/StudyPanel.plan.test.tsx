import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as auth from '../../shared/api/chatgpt-auth'
import * as inference from '../../shared/api/chatgpt-plan'
import * as study from '../../shared/api/study-client'
import { StudyPanel } from './StudyPanel'

const note = { id: 'note', title: 'Cells', content: 'Cell division', updated_at: '2026-11-01T09:00:00Z' }
const grant = { accessToken: 'private-access-token', expiresAt: Date.now() + 60_000 }
const question = { prompt: 'How?', options: ['Mitosis', 'Rain'], answer_index: 0, explanation: 'Mitosis is cell division.' }

function setup(enabled: boolean | 'local' = true) {
  vi.spyOn(auth, 'getStudyProviders').mockResolvedValue({ planMode: enabled === 'local' ? 'local' : enabled ? 'hosted' : null, sharedGemini: false })
  vi.spyOn(auth, 'connectChatGPT').mockResolvedValue(grant)
  const run = vi.spyOn(inference, 'runPlanStudy').mockResolvedValue('My plan answer')
  const me = vi.spyOn(study, 'getSession').mockResolvedValue({ id: 'student-a', username: 'Alice' })
  const hosted = { ...study.createStudyClient('api'), chat: vi.fn(), generateQuiz: vi.fn() }
  const save = vi.fn().mockResolvedValue({})
  const panel = (userId: string) => <StudyPanel client={hosted} mode="api" userId={userId} note={note} ready hidden={false} onSaveQuiz={save} />
  const rendered = render(panel('student-a'))
  async function connect() {
    const connectButton = await screen.findByRole('button', { name: 'Continue with ChatGPT' })
    await act(async () => { fireEvent.click(connectButton) })
    await screen.findByRole('button', { name: 'Disconnect ChatGPT' })
  }
  return { ...rendered, panel, run, me, hosted, save, connect }
}

afterEach(() => vi.restoreAllMocks())

it('prepares a hosted summary in ChatGPT when no plan connection is configured', async () => {
  const { run, hosted } = setup(false)
  fireEvent.click(await screen.findByRole('button', { name: 'Summarize this note' }))
  expect(screen.getByLabelText('Question for ChatGPT')).toHaveValue('Summarize this note')
  expect(hosted.chat).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: /continue with chatgpt/i })).toBeNull()
  expect(run).not.toHaveBeenCalled()
})

it('uses the personal plan for summaries and follow-ups, validates identity and clears history when disconnected', async () => {
  const { run, hosted, me, connect } = setup()
  await connect()
  expect(run).not.toHaveBeenCalled()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Summarize this note' })) })
  expect(screen.getByText('My plan answer')).toBeInTheDocument()
  expect(run).toHaveBeenCalledWith(grant.accessToken, 'summary', note, 'Summarize this note', [], expect.any(AbortSignal))
  fireEvent.change(screen.getByLabelText('Ask about this note'), { target: { value: 'Why?' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
  await waitFor(() => expect(run).toHaveBeenCalledTimes(2))
  expect(run).toHaveBeenLastCalledWith(grant.accessToken, 'chat', note, 'Why?', [
    { role: 'user', content: 'Summarize this note' }, { role: 'assistant', content: 'My plan answer' },
  ], expect.any(AbortSignal))
  expect(me).toHaveBeenCalledTimes(3)
  expect(screen.getByRole('link', { name: 'Manage usage' })).toHaveAttribute('href', 'https://chatgpt.com/settings/usage')
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect ChatGPT' }))
  expect(screen.queryByText('My plan answer')).toBeNull()
  expect(hosted.chat).not.toHaveBeenCalled()
  expect(JSON.stringify(localStorage)).not.toContain(grant.accessToken)
  expect(JSON.stringify(sessionStorage)).not.toContain(grant.accessToken)
})

it('validates a personal quiz, binds it to the active note and sends only the draft when explicitly saved', async () => {
  const { run, hosted, save, connect } = setup()
  run.mockResolvedValue(JSON.stringify({ title: 'Division', note_id: 'different-note', questions: [{ ...question, extra: 'ignored' }] }))
  await connect()
  fireEvent.click(screen.getByRole('button', { name: 'Practice quiz' }))
  fireEvent.click(screen.getByRole('button', { name: 'Generate quiz' }))
  await screen.findByRole('heading', { name: 'Division' })
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Save quiz' }))
  await waitFor(() => expect(save).toHaveBeenCalledWith({ title: 'Division', note_id: note.id, questions: [{ ...question, id: 'q1' }] }))
  run.mockResolvedValue(JSON.stringify({ title: 'Bad quiz', questions: [{ ...question, answer_index: 5 }] }))
  fireEvent.click(screen.getByRole('button', { name: 'Generate another quiz' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('incomplete quiz')
  expect(hosted.generateQuiz).not.toHaveBeenCalled()
})

it('blocks a personal request when the Studyspace session switched, and drops the grant on account change', async () => {
  const { run, me, hosted, connect, rerender, panel } = setup()
  await connect()
  me.mockResolvedValue({ id: 'student-b', username: 'Bob' })
  fireEvent.click(screen.getByRole('button', { name: 'Summarize this note' }))
  await screen.findByRole('button', { name: 'Reconnect with ChatGPT' })
  expect(run).not.toHaveBeenCalled()
  expect(hosted.chat).not.toHaveBeenCalled()
  rerender(panel('student-b'))
  expect(await screen.findByRole('button', { name: 'Continue with ChatGPT' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Disconnect ChatGPT' })).toBeNull()
})

it('requires reconnection or explicit provider selection after plan access ends', async () => {
  const { run, hosted, connect } = setup()
  run.mockRejectedValue(new inference.ChatGPTPlanAccessError('Reconnect to continue.'))
  await connect()
  fireEvent.click(screen.getByRole('button', { name: 'Summarize this note' }))
  await screen.findByRole('button', { name: 'Reconnect with ChatGPT' })
  expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled()
  expect(hosted.chat).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect ChatGPT' }))
  expect(screen.getByRole('button', { name: 'Summarize this note' })).toBeEnabled()
})

it('ignores a delayed personal reply after changing Studyspace accounts', async () => {
  const { run, connect, rerender, panel } = setup()
  let resolve!: (reply: string) => void
  run.mockImplementation(() => new Promise<string>(r => { resolve = r }))
  await connect()
  fireEvent.click(screen.getByRole('button', { name: 'Summarize this note' }))
  await waitFor(() => expect(run).toHaveBeenCalled())
  rerender(panel('student-b'))
  expect(run.mock.calls[0][5]?.aborted).toBe(true)
  await act(async () => resolve('Previous account reply'))
  expect(screen.queryByText('Previous account reply')).toBeNull()
})

it('shows the Studyspace code before opening a local pairing page, then removes it on cancel or success', async () => {
  const pairing = { code: 'ABCD-2345', state: 'test-state', url: 'http://127.0.0.1/auth/openai/pair.html', expiresAt: Date.now() + 300000 }
  const cancel = vi.spyOn(auth, 'cancelLocalPairing').mockResolvedValue(null)
  vi.spyOn(auth, 'prepareLocalPairing').mockResolvedValue(pairing)
  const localStudy = vi.spyOn(inference, 'runLocalPlanStudy').mockResolvedValue('Local study answer')
  const { run } = setup('local')
  const create = await screen.findByRole('button', { name: 'Pair this Mac' })
  fireEvent.click(create)
  expect(await screen.findByText(pairing.code)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Summarize this note' })).toBeDisabled()
  expect(auth.connectChatGPT).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel sign-in' }))
  expect(screen.queryByText(pairing.code)).toBeNull()
  expect(cancel).toHaveBeenCalledWith(pairing.state)
  fireEvent.click(screen.getByRole('button', { name: 'Pair this Mac' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Open pairing page' }))
  await screen.findByRole('button', { name: 'Disconnect ChatGPT' })
  expect(auth.connectChatGPT).toHaveBeenCalledWith(expect.any(AbortSignal), pairing, expect.any(Function))
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(screen.queryByText(pairing.code)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Summarize this note' }))
  await screen.findByText('Local study answer')
  expect(localStudy).toHaveBeenCalledOnce()
  expect(run).not.toHaveBeenCalled()
})

it.each([false, true])('uses shared Gemini directly for summaries, follow-ups and saved quizzes with plan sign-in enabled=%s', async enabled => {
  const draft = { note_id: note.id, title: 'Division review', questions: [{ ...question, id: 'q1' }] }
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
  const chatRequests: study.ChatMessage[][] = []
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/chatgpt/config/') return json({ enabled, shared_gemini: true })
    if (url === '/api/notes/note/chat/') {
      chatRequests.push(JSON.parse(String(options?.body)).messages)
      return json({ role: 'assistant', content: chatRequests.length === 1 ? 'The note discusses cell division.' : 'Mitosis.' })
    }
    if (url === '/api/notes/note/quiz/') return json(draft)
    if (url === '/api/quizzes/' && options?.method === 'POST') return json({ ...draft, id: 'quiz', created_at: note.updated_at })
    throw Error('Unexpected endpoint')
  })
  vi.stubGlobal('fetch', fetch)
  const client = study.createStudyClient('api')
  render(<StudyPanel client={client} mode="api" userId="student-a" note={note} ready hidden={false} onSaveQuiz={client.saveQuiz} />)
  expect(await screen.findByText(/sends your saved note to Google Gemini/)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Continue with ChatGPT' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Copy note and question' })).toBeNull()
  expect(screen.queryByText(/Amazon Bedrock/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Summarize this note' }))
  expect(await screen.findByText('The note discusses cell division.')).toBeVisible()
  expect(screen.getByText('Gemini')).toBeVisible()
  fireEvent.change(screen.getByLabelText('Ask about this note'), { target: { value: 'What is one example?' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
  expect(await screen.findByText('Mitosis.')).toBeVisible()
  expect(chatRequests[1]).toEqual([
    { role: 'user', content: 'Summarize this note' }, { role: 'assistant', content: 'The note discusses cell division.' },
    { role: 'user', content: 'What is one example?' },
  ])
  fireEvent.click(screen.getByRole('button', { name: 'Practice quiz' }))
  expect(screen.getByText(/Google Gemini to generate a quiz/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Generate quiz' }))
  expect(await screen.findByText('Division review')).toBeVisible()
  fireEvent.click(screen.getByRole('radio', { name: 'Mitosis' }))
  fireEvent.click(screen.getByRole('button', { name: 'Check answers' }))
  expect(screen.getByText('1 of 1 correct')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Save quiz' }))
  expect(await screen.findByText('Saved. Find it under Saved quizzes in your library.')).toBeVisible()
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/chatgpt/config/', '/api/notes/note/chat/', '/api/notes/note/chat/', '/api/notes/note/quiz/', '/api/quizzes/',
  ])
})

it('blocks chat and quizzes when discovery fails and resumes only after a successful retry', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 503 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ shared_gemini: true, enabled: false })))
    .mockResolvedValueOnce(new Response(JSON.stringify({ role: 'assistant', content: 'A shared Gemini answer.' })))
  vi.stubGlobal('fetch', fetch)
  const client = study.createStudyClient('api')
  render(<StudyPanel client={client} mode="api" userId="student-a" note={note} ready hidden={false} onSaveQuiz={client.saveQuiz} />)
  await screen.findByRole('button', { name: 'Retry study tools' })
  expect(screen.queryByText(/Gemini|Bedrock|ChatGPT/)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Copy note and question' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Send message' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Practice quiz' }))
  expect(screen.getByRole('button', { name: 'Generate quiz' })).toBeDisabled()
  expect(screen.queryByText(/Gemini|Bedrock|ChatGPT/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Retry study tools' }))
  expect(await screen.findByText(/Google Gemini to generate a quiz/)).toBeVisible()
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/chatgpt/config/', '/api/chatgpt/config/'])
  fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }))
  fireEvent.click(screen.getByRole('button', { name: 'Summarize this note' }))
  expect(await screen.findByText('A shared Gemini answer.')).toBeVisible()
})

it('offers a retry when the provider check times out', async () => {
  vi.useFakeTimers()
  try {
    vi.spyOn(auth, 'getStudyProviders').mockImplementation(signal => new Promise((_, reject) => {
      signal?.addEventListener('abort', () => reject(new Error('Aborted')), { once: true })
    }))
    const client = study.createStudyClient('api')
    render(<StudyPanel client={client} mode="api" userId="student-a" note={note} ready hidden={false} onSaveQuiz={client.saveQuiz} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(screen.getByRole('button', { name: 'Retry study tools' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Copy note and question' })).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})
