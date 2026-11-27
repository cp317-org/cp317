import { ApiError, request } from './request'
import { isQuizAttempt, listDemoAttempts, saveDemoAttempt } from './quiz-attempts'
import type { QuizAttempt, QuizAttemptInput } from './quiz-attempts'
export type { QuizAttempt, QuizAttemptInput } from './quiz-attempts'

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
  listQuizAttempts(quizId: string): Promise<QuizAttempt[]>
  saveQuizAttempt(quizId: string, input: QuizAttemptInput): Promise<QuizAttempt>
  chat(note: Note, messages: ChatMessage[]): Promise<ChatMessage>
  generateQuiz(note: Note): Promise<QuizDraft>
  saveQuiz(draft: QuizDraft): Promise<Quiz>
}

export const DEMO_STORAGE_KEY = 'cp317.study.demo.v1'
export type SessionUser = { id: string; username: string }

function sessionUser(body: unknown): SessionUser {
  if (!record(body) || !record(body.user) || !nonempty(body.user.id) || !nonempty(body.user.username)) {
    throw new Error('We could not restore your session. Please sign in again.')
  }
  return { id: body.user.id, username: body.user.username }
}

export async function getSession(): Promise<SessionUser | null> {
  try { return sessionUser(await request('/auth/me/')) }
  catch (error) {
    if (error instanceof ApiError && [401, 403].includes(error.status)) return null
    throw error
  }
}

export async function signIn(username: string, password: string): Promise<SessionUser> {
  await request('/auth/csrf/')
  return sessionUser(await request('/auth/login/', 'POST', { username, password }))
}

export async function register(username: string, password: string): Promise<SessionUser> {
  await request('/auth/csrf/')
  return sessionUser(await request('/auth/register/', 'POST', { username, password }))
}

export async function signOut(): Promise<void> {
  try { await request('/auth/logout/', 'POST', {}) }
  catch (error) {
    // A second tab may already have ended the session. Confirm before clearing UI.
    if (!(error instanceof ApiError) || ![401, 403].includes(error.status) || await getSession() !== null) throw error
  }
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
  if (!validate(value)) throw new Error('Received an unexpected response. Refresh your library before trying again.')
  return value
}

function arrayOf<T>(validate: (value: unknown) => value is T) {
  return (value: unknown): value is T[] => Array.isArray(value) && value.every(validate)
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

function savedDemoQuiz(quizId: string): Quiz {
  const quiz = readDemo().quizzes.find(item => item.id === quizId)
  if (!quiz) throw new Error('This quiz is no longer in your demo library.')
  return quiz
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
      listQuizAttempts: async quizId => checked(
        await request(`/quizzes/${encodeURIComponent(quizId)}/attempts/`), arrayOf(isQuizAttempt),
      ),
      saveQuizAttempt: async (quizId, input) => checked(
        await request(`/quizzes/${encodeURIComponent(quizId)}/attempts/`, 'POST', input), isQuizAttempt,
      ),
      chat: async (note, messages) => {
        validatePrompt(messages)
        const message = checked(await request(`/notes/${encodeURIComponent(note.id)}/chat/`, 'POST', { messages }), isMessage)
        if (message.role !== 'assistant') throw new Error('We could not read the study response. Please try again.')
        return message
      },
      generateQuiz: async note => {
        const quiz = checked(await request(`/notes/${encodeURIComponent(note.id)}/quiz/`, 'POST', {}), isQuizDraft)
        if (quiz.note_id !== note.id) throw new Error('The quiz was generated for a different note. Please try again.')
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
    listQuizAttempts: async quizId => listDemoAttempts(savedDemoQuiz(quizId).id),
    saveQuizAttempt: async (quizId, input) => saveDemoAttempt(savedDemoQuiz(quizId), input),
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
