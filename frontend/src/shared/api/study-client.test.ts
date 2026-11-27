// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createStudyClient, DEMO_STORAGE_KEY } from './study-client'
import type { Note, QuizDraft } from './study-client'

const note: Note = {
  id: 'note-1', title: 'Scrum', content: '# Scrum\n\nA useful increment.', updated_at: '2026-10-28T12:00:00Z',
}

const quiz: QuizDraft = {
  note_id: note.id, title: 'Scrum practice',
  questions: [{ id: 'q1', prompt: 'What is delivered?', options: ['An increment', 'Nothing'], answer_index: 0, explanation: 'A useful increment.' }],
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

beforeEach(() => {
  window.localStorage.clear()
  document.cookie = 'csrftoken=; Max-Age=0; path=/'
})

describe('demo storage', () => {
  it('seeds once, then persists created and edited notes across client instances', async () => {
    const client = createStudyClient('demo')
    const initial = await client.listNotes()
    expect(initial).toHaveLength(2)
    const saved = await client.saveNote({ title: '  New note  ', content: 'Original body' })
    await client.saveNote({ ...saved, content: 'Updated body' })
    const reloaded = await createStudyClient('demo').listNotes()
    expect(reloaded).toHaveLength(3)
    expect(reloaded.find(item => item.id === saved.id)).toMatchObject({ title: 'New note', content: 'Updated body' })
  })

  it('does not reseed an intentionally empty library', async () => {
    window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify({ notes: [], quizzes: [] }))
    expect(await createStudyClient('demo').listNotes()).toEqual([])
  })

  it('generates a sample quiz without saving until requested, then reloads it', async () => {
    const client = createStudyClient('demo')
    const [source] = await client.listNotes()
    const draft = await client.generateQuiz(source)
    expect(await client.listQuizzes()).toEqual([])
    expect(draft.note_id).toBe(source.id)
    const saved = await client.saveQuiz(draft)
    expect(await createStudyClient('demo').listQuizzes()).toEqual([saved])
    expect(await client.chat(source, [{ role: 'user', content: 'Explain this' }])).toMatchObject({
      role: 'assistant', content: expect.stringContaining('no AI provider connected'),
    })
  })

  it('keeps history for an existing demo quiz and grades only missed questions on a retry', async () => {
    const client = createStudyClient('demo')
    const [source] = await client.listNotes()
    const saved = await client.saveQuiz(await client.generateQuiz(source))
    const other = await client.saveQuiz(saved)
    expect(await client.listQuizAttempts(saved.id)).toEqual([])
    const [first, second] = saved.questions
    const full = { request_id: crypto.randomUUID(), answers: { [first.id]: first.answer_index, [second.id]: 0 } }
    const attempt = await client.saveQuizAttempt(saved.id, full)
    expect(attempt).toMatchObject({ correct_count: 1, total_count: 2, missed_question_ids: [second.id] })
    expect(await client.saveQuizAttempt(saved.id, full)).toEqual(attempt)
    const input = { request_id: crypto.randomUUID(), source_attempt_id: attempt.id, answers: { [second.id]: second.answer_index } }
    const retry = await client.saveQuizAttempt(saved.id, input)
    expect(retry).toMatchObject({ correct_count: 1, total_count: 1, missed_question_ids: [] })
    expect(await createStudyClient('demo').listQuizAttempts(saved.id)).toEqual(expect.arrayContaining([retry, attempt]))
    expect(await client.listQuizAttempts(saved.id)).toHaveLength(2)
    await expect(client.saveQuizAttempt(other.id, input)).rejects.toThrow()
    expect(await client.listQuizAttempts(other.id)).toEqual([])
  })

  it.each(['not json', JSON.stringify({ notes: [{}], quizzes: [] })])('preserves invalid stored data instead of resetting it', async raw => {
    window.localStorage.setItem(DEMO_STORAGE_KEY, raw)
    await expect(createStudyClient('demo').listNotes()).rejects.toThrow('Saved demo data is invalid')
    expect(window.localStorage.getItem(DEMO_STORAGE_KEY)).toBe(raw)
  })

  it('reports storage failures without claiming a successful save', async () => {
    const client = createStudyClient('demo')
    const [existing] = await client.listNotes()
    const original = window.localStorage.getItem(DEMO_STORAGE_KEY)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError') })
    await expect(client.saveNote({ ...existing, content: 'Not persisted' })).rejects.toThrow('could not be saved')
    expect(window.localStorage.getItem(DEMO_STORAGE_KEY)).toBe(original)
  })

  it('rejects empty content and overlong titles before changing storage', async () => {
    const client = createStudyClient('demo')
    await expect(client.saveNote({ title: 'Title', content: '  ' })).rejects.toThrow('Add some content')
    await expect(client.saveNote({ title: 'x'.repeat(201), content: 'Body' })).rejects.toThrow('200 characters')
    expect(window.localStorage.length).toBe(0)
  })
})

describe('API mode', () => {
  it('submits answers and reads validated quiz history through the session API', async () => {
    const input = { request_id: crypto.randomUUID(), answers: { q1: 1 } }
    const attempt = { id: 'attempt', created_at: note.updated_at, answers: input.answers,
      correct_count: 0, total_count: 1, missed_question_ids: ['q1'], source_attempt_id: null }
    const fetch = vi.fn().mockResolvedValueOnce(json(attempt, 201)).mockResolvedValueOnce(json([attempt]))
      .mockResolvedValueOnce(json([{ ...attempt, missed_question_ids: [] }]))
    vi.stubGlobal('fetch', fetch)
    const client = createStudyClient('api')
    expect(await client.saveQuizAttempt('quiz/id', input)).toEqual(attempt)
    expect(fetch).toHaveBeenCalledWith('/api/quizzes/quiz%2Fid/attempts/', expect.objectContaining({
      method: 'POST', body: JSON.stringify(input), credentials: 'include',
    }))
    expect(await client.listQuizAttempts('quiz/id')).toEqual([attempt])
    await expect(client.listQuizAttempts('quiz/id')).rejects.toThrow('unexpected response')
  })

  it('shows safe backend error details without automatically retrying a failed save', async () => {
    const fetch = vi.fn().mockResolvedValue(json({ detail: 'AI is not configured.' }, 503))
    vi.stubGlobal('fetch', fetch)
    await expect(createStudyClient('api').generateQuiz(note)).rejects.toThrow('AI is not configured.')
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('sends create/update requests with session credentials and CSRF, encoding the note id', async () => {
    document.cookie = 'csrftoken=csrf-value; path=/'
    const fetch = vi.fn().mockResolvedValue(json(note))
    vi.stubGlobal('fetch', fetch)
    const client = createStudyClient('api')
    await client.saveNote({ title: ' Scrum ', content: note.content })
    expect(fetch).toHaveBeenLastCalledWith('/api/notes/', expect.objectContaining({
      method: 'POST', credentials: 'include',
      headers: expect.objectContaining({ 'X-CSRFToken': 'csrf-value', 'Content-Type': 'application/json' }),
      body: JSON.stringify({ title: 'Scrum', content: note.content }),
    }))
    fetch.mockResolvedValueOnce(json(note))
    await client.saveNote({ ...note, id: 'notes/with spaces' })
    expect(fetch).toHaveBeenLastCalledWith('/api/notes/notes%2Fwith%20spaces/', expect.objectContaining({ method: 'PATCH' }))
  })

  it('uses the proposed chat, quiz-generation and quiz-save payloads', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(json({ role: 'assistant', content: 'Explanation' }))
      .mockResolvedValueOnce(json(quiz))
      .mockResolvedValueOnce(json({ ...quiz, id: 'saved-quiz', created_at: note.updated_at }))
    vi.stubGlobal('fetch', fetch)
    const client = createStudyClient('api')
    const messages = [{ role: 'user' as const, content: 'Explain the increment' }]
    await client.chat(note, messages)
    expect(fetch).toHaveBeenNthCalledWith(1, '/api/notes/note-1/chat/', expect.objectContaining({ body: JSON.stringify({ messages }) }))
    const draft = await client.generateQuiz(note)
    expect(fetch).toHaveBeenNthCalledWith(2, '/api/notes/note-1/quiz/', expect.objectContaining({ method: 'POST', body: '{}' }))
    await client.saveQuiz(draft)
    expect(fetch).toHaveBeenNthCalledWith(3, '/api/quizzes/', expect.objectContaining({ method: 'POST', body: JSON.stringify(quiz) }))
  })

  it.each([401, 403])('reports authentication/permission failures (%s)', async status => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({}, status)))
    await expect(createStudyClient('api').listNotes()).rejects.toThrow('Access denied')
  })

  it('shows how to recover when the server rejects a long conversation', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({
      detail: 'Check the submitted fields.',
      errors: { messages: ['Conversation is too long. Start a new conversation.'] },
    }, 400)))
    await expect(createStudyClient('api').chat(note, [{ role: 'user', content: 'Explain' }]))
      .rejects.toThrow('Start a new conversation.')
  })

  it('never substitutes demo notes when the backend route is missing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({}, 404)))
    await expect(createStudyClient('api').listNotes()).rejects.toThrow('404')
    expect(window.localStorage.length).toBe(0)
  })

  it.each([
    { results: [note] },
    [{ ...note, updated_at: 'not a date' }],
    [{ ...note, title: null }],
  ])('rejects malformed note-list responses', async body => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(body)))
    await expect(createStudyClient('api').listNotes()).rejects.toThrow('unexpected response')
  })

  it('rejects invalid quiz answers before they can be rendered or graded', async () => {
    const invalid = { ...quiz, questions: [{ ...quiz.questions[0], answer_index: 5 }] }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(invalid)))
    await expect(createStudyClient('api').generateQuiz(note)).rejects.toThrow('unexpected response')
  })

  it('rejects a quiz generated for a different source note', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ ...quiz, note_id: 'another-note' })))
    await expect(createStudyClient('api').generateQuiz(note)).rejects.toThrow('different note')
  })

  it('explains an HTML fallback response instead of treating it as a note library', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>Frontend fallback</html>')))
    await expect(createStudyClient('api').listNotes()).rejects.toThrow('temporarily unavailable')
  })
})
