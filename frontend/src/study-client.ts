export type Mode = 'demo' | 'api'
export type Note = { id: string; title: string; content: string; updated_at: string }
export type NoteInput = { id?: string; title: string; content: string }
export type ChatMessage = { role: 'user' | 'assistant'; content: string }
export type QuizQuestion = {
  id: string
  prompt: string
  options: string[]
  answer_index: number
  explanation: string
}
export type QuizDraft = { note_id: string; title: string; questions: QuizQuestion[] }
export type Quiz = QuizDraft & { id: string; created_at: string }

export interface StudyClient {
  listNotes(): Promise<Note[]>
  saveNote(input: NoteInput): Promise<Note>
  listQuizzes(): Promise<Quiz[]>
  chat(note: Note, messages: ChatMessage[]): Promise<ChatMessage>
  generateQuiz(note: Note): Promise<QuizDraft>
  saveQuiz(draft: QuizDraft): Promise<Quiz>
}

export const DEMO_STORAGE_KEY = 'cp317.study.demo.v1'
const API_TIMEOUT_MS = 15_000
const apiBase = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '')

class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export type SessionUser = { id: string; username: string }

function sessionUser(body: unknown): SessionUser {
  if (!record(body) || !record(body.user) || !nonempty(body.user.id) || !nonempty(body.user.username)) {
    throw new Error('The API returned an unexpected session response.')
  }
  return { id: body.user.id, username: body.user.username }
}

export async function getSession(): Promise<SessionUser | null> {
  try { return sessionUser(await request('/auth/me/')) }
  catch (error) {
    if (error instanceof ApiError && error.status === 403) return null
    throw error
  }
}

export async function signIn(username: string, password: string): Promise<SessionUser> {
  await request('/auth/csrf/')
  return sessionUser(await request('/auth/login/', 'POST', { username, password }))
}

export async function signOut(): Promise<void> {
  await request('/auth/logout/', 'POST', {})
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function timestamp(value: unknown): value is string {
  return nonempty(value) && Number.isFinite(Date.parse(value))
}

function isNote(value: unknown): value is Note {
  return record(value) && nonempty(value.id) && nonempty(value.title) &&
    typeof value.content === 'string' && timestamp(value.updated_at)
}

function isMessage(value: unknown): value is ChatMessage {
  return record(value) && (value.role === 'user' || value.role === 'assistant') && nonempty(value.content)
}

function isQuestion(value: unknown): value is QuizQuestion {
  return record(value) && nonempty(value.id) && nonempty(value.prompt) &&
    Array.isArray(value.options) && value.options.length >= 2 && value.options.every(nonempty) &&
    typeof value.answer_index === 'number' && Number.isInteger(value.answer_index) &&
    value.answer_index >= 0 && value.answer_index < value.options.length &&
    typeof value.explanation === 'string'
}

function isQuizDraft(value: unknown): value is QuizDraft {
  return record(value) && nonempty(value.note_id) && nonempty(value.title) &&
    Array.isArray(value.questions) && value.questions.length > 0 && value.questions.every(isQuestion) &&
    new Set(value.questions.map(question => question.id)).size === value.questions.length
}

function isQuiz(value: unknown): value is Quiz {
  return isQuizDraft(value) && 'id' in value && nonempty(value.id) &&
    'created_at' in value && timestamp(value.created_at)
}

function checked<T>(value: unknown, validate: (value: unknown) => value is T): T {
  if (!validate(value)) throw new Error('The API returned an unexpected response. Check the frontend API contract.')
  return value
}

function arrayOf<T>(validate: (value: unknown) => value is T) {
  return (value: unknown): value is T[] => Array.isArray(value) && value.every(validate)
}

function csrfToken() {
  const cookie = document.cookie.split('; ').find(value => value.startsWith('csrftoken='))
  return cookie ? decodeURIComponent(cookie.slice('csrftoken='.length)) : ''
}

// DRF nests field errors. Keep the first useful correction visible, including
// the instruction to start a new conversation when its history limit is reached.
function firstValidationError(value: unknown, depth = 0): string | undefined {
  if (typeof value === 'string') return value.slice(0, 500)
  if (depth >= 4) return undefined
  const children = Array.isArray(value) ? value : record(value) ? Object.values(value) : []
  for (const child of children) {
    const message = firstValidationError(child, depth + 1)
    if (message) return message
  }
}

async function request(path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS)
  try {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      const csrf = csrfToken()
      if (csrf) headers['X-CSRFToken'] = csrf
    }
    const response = await fetch(`${apiBase}${path}`, {
      method, headers, credentials: 'include', signal: controller.signal,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null)
      if (record(body) && nonempty(body.detail) && body.detail.length <= 1000) {
        const correction = response.status === 400 ? firstValidationError(body.errors) : undefined
        throw new ApiError(response.status, `${body.detail}${correction ? ` ${correction}` : ''} (${response.status})`)
      }
      if (response.status === 401 || response.status === 403) {
        throw new ApiError(response.status, 'Access denied. Sign in to the backend and check session, ownership, and CSRF settings.')
      }
      if (response.status === 404) {
        throw new Error('The API route or item was not found (404). Check the frontend API contract.')
      }
      throw new ApiError(response.status, `The request failed (${response.status}). Your changes have not been confirmed; refresh the library before repeating a save.`)
    }
    try {
      return await response.json()
    } catch {
      throw new Error('The API did not return JSON. Check the API URL and proxy configuration.')
    }
  } catch (error) {
    if (controller.signal.aborted) throw new Error('The request timed out. Refresh the library before repeating a save; it may already have succeeded.')
    if (error instanceof TypeError) throw new Error('Cannot reach the API. Check that the backend is running, then retry.')
    throw error
  } finally {
    clearTimeout(timer)
  }
}

type DemoData = { notes: Note[]; quizzes: Quiz[] }

function writeDemo(data: DemoData) {
  try {
    window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(data))
  } catch {
    throw new Error('Demo data could not be saved in this browser. Check available storage and browser permissions.')
  }
}

function readDemo(): DemoData {
  let raw: string | null
  try {
    raw = window.localStorage.getItem(DEMO_STORAGE_KEY)
  } catch {
    throw new Error('Demo storage is unavailable. Enable browser storage or switch to API mode.')
  }
  if (raw === null) {
    const updated_at = new Date().toISOString()
    const data: DemoData = {
      notes: [
        {
          id: 'demo-scrum', title: 'Scrum fundamentals', updated_at,
          content: '# Scrum fundamentals\n\nScrum helps a team deliver a useful increment in short, focused sprints.\n\n## Three accountabilities\n\n- **Product Owner:** orders the backlog and clarifies value.\n- **Scrum Master:** helps the team use Scrum effectively.\n- **Developers:** plan, build, and verify the increment.\n\n## A useful distinction\n\nA Sprint Review inspects the product. A Sprint Retrospective improves how the team works.\n\n> A story is done when it meets the team’s Definition of Done, not simply when the code is written.\n',
        },
        {
          id: 'demo-rest', title: 'Designing a REST API', updated_at,
          content: '# Designing a REST API\n\nAn API contract makes the frontend and backend agree on requests, responses, and errors.\n\n## Notes resource\n\n- `GET /api/notes/` retrieves notes.\n- `POST /api/notes/` creates a note.\n- `PATCH /api/notes/:id/` updates a note.\n\n## Before calling it finished\n\n1. Validate the request.\n2. Check the current user owns the resource.\n3. Return a consistent JSON response.\n4. Test success and failure paths.\n',
        },
      ],
      quizzes: [],
    }
    writeDemo(data)
    return data
  }
  try {
    const data: unknown = JSON.parse(raw)
    if (record(data) && arrayOf(isNote)(data.notes) && arrayOf(isQuiz)(data.quizzes)) {
      return { notes: data.notes, quizzes: data.quizzes }
    }
  } catch { /* Preserve the original data so it can be recovered. */ }
  throw new Error('Saved demo data is invalid. Back up or remove the cp317.study.demo.v1 browser-storage entry before retrying.')
}

function validateInput(input: NoteInput) {
  if (!input.title.trim()) throw new Error('Give your note a title before saving.')
  if (input.title.length > 200) throw new Error('Keep the note title to 200 characters or fewer.')
  if (!input.content.trim()) throw new Error('Add some content before saving your note.')
  if (input.content.length > 100_000) throw new Error('Keep the note to 100,000 characters or fewer.')
}

function validatePrompt(messages: ChatMessage[]) {
  const prompt = messages.at(-1)
  if (!prompt || prompt.role !== 'user' || !prompt.content.trim()) throw new Error('Enter a question first.')
  if (prompt.content.length > 4000) throw new Error('Keep your question to 4,000 characters or fewer.')
}

export function createStudyClient(mode: Mode): StudyClient {
  if (mode === 'api') {
    return {
      listNotes: async () => checked(await request('/notes/'), arrayOf(isNote)),
      saveNote: async input => {
        validateInput(input)
        const body = { title: input.title.trim(), content: input.content }
        return checked(await request(
          input.id ? `/notes/${encodeURIComponent(input.id)}/` : '/notes/',
          input.id ? 'PATCH' : 'POST', body,
        ), isNote)
      },
      listQuizzes: async () => checked(await request('/quizzes/'), arrayOf(isQuiz)),
      chat: async (note, messages) => {
        validatePrompt(messages)
        const message = checked(await request(`/notes/${encodeURIComponent(note.id)}/chat/`, 'POST', { messages }), isMessage)
        if (message.role !== 'assistant') throw new Error('The API did not return an assistant message.')
        return message
      },
      generateQuiz: async note => {
        const quiz = checked(await request(`/notes/${encodeURIComponent(note.id)}/quiz/`, 'POST', {}), isQuizDraft)
        if (quiz.note_id !== note.id) throw new Error('The API returned a quiz for a different note. Please retry.')
        return quiz
      },
      saveQuiz: async draft => checked(await request('/quizzes/', 'POST', draft), isQuiz),
    }
  }

  return {
    listNotes: async () => readDemo().notes,
    saveNote: async input => {
      validateInput(input)
      const data = readDemo()
      if (input.id && !data.notes.some(note => note.id === input.id)) throw new Error('That demo note no longer exists. Reload the library.')
      const note: Note = {
        id: input.id || crypto.randomUUID(), title: input.title.trim(),
        content: input.content, updated_at: new Date().toISOString(),
      }
      data.notes = [note, ...data.notes.filter(item => item.id !== note.id)]
      writeDemo(data)
      return note
    },
    listQuizzes: async () => readDemo().quizzes,
    chat: async (note, messages) => {
      validatePrompt(messages)
      const prompt = messages.at(-1)!.content.trim()
      return {
        role: 'assistant',
        content: `**Demo response · no AI provider connected**\n\nFor “${note.title}”, try explaining one key idea in your own words, giving an example, and noting anything that is still unclear.\n\nYour question was: “${prompt}”\n\nIn API mode, the backend will use your saved note and conversation to provide a real explanation.`,
      }
    },
    generateQuiz: async note => {
      const excerpt = note.content.split('\n').map(line => line.replace(/^[#>*\-\d.\s]+/, '').trim()).find(Boolean)
      if (!excerpt) throw new Error('Add some content to your note before generating a quiz.')
      // shortcut: a deterministic sample checks the UI; the backend supplies real study questions.
      return {
        note_id: note.id,
        title: `${note.title} · practice`,
        questions: [
          {
            id: 'sample-excerpt', prompt: `Which excerpt appears in “${note.title}”?`,
            options: [excerpt, 'Keep every response in plain text.', 'Every request must create a new resource.'],
            answer_index: 0,
            explanation: 'This sample question uses a line from your note. API mode replaces sample questions with backend-generated study questions.',
          },
          {
            id: 'sample-recall', prompt: 'Which approach helps you check your understanding of these notes?',
            options: ['Only reread the title.', 'Explain an idea from memory, then check it against the note.', 'Skip any point that is unclear.'],
            answer_index: 1,
            explanation: 'Explaining an idea without looking can expose gaps to review. This is a fixed demo question, not AI output.',
          },
        ],
      }
    },
    saveQuiz: async draft => {
      if (!isQuizDraft(draft)) throw new Error('The quiz is incomplete and cannot be saved.')
      const data = readDemo()
      if (!data.notes.some(note => note.id === draft.note_id)) throw new Error('Save the source note before saving its quiz.')
      const quiz: Quiz = { ...draft, id: crypto.randomUUID(), created_at: new Date().toISOString() }
      data.quizzes = [quiz, ...data.quizzes]
      writeDemo(data)
      return quiz
    },
  }
}
