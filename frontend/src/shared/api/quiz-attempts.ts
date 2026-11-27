import type { Quiz } from './study-client'

export type QuizAttemptInput = {
  request_id: string
  answers: Record<string, number>
  source_attempt_id?: string | null
}

export type QuizAttempt = {
  id: string
  created_at: string
  answers: Record<string, number>
  correct_count: number
  total_count: number
  missed_question_ids: string[]
  source_attempt_id: string | null
}

export function isQuizAttempt(value: unknown): value is QuizAttempt {
  if (typeof value !== 'object' || value === null) return false
  const attempt = value as Partial<QuizAttempt>
  const { answers, correct_count, total_count, missed_question_ids } = attempt
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return false
  return typeof attempt.id === 'string' && attempt.id.length > 0 &&
    typeof attempt.created_at === 'string' && Number.isFinite(Date.parse(attempt.created_at)) &&
    (attempt.source_attempt_id === null || typeof attempt.source_attempt_id === 'string') &&
    Object.values(answers).every(index => Number.isInteger(index) && index >= 0) &&
    typeof correct_count === 'number' && Number.isInteger(correct_count) && correct_count >= 0 &&
    typeof total_count === 'number' && total_count > 0 && total_count === Object.keys(answers).length &&
    Array.isArray(missed_question_ids) && missed_question_ids.length === total_count - correct_count &&
    new Set(missed_question_ids).size === missed_question_ids.length &&
    missed_question_ids.every(id => typeof id === 'string' && Object.hasOwn(answers, id))
}

// A separate key for each submission also keeps simultaneous demo tabs from overwriting each other's scores.
const demoPrefix = (quizId: string) => `cp317.study.demo.attempt.${encodeURIComponent(quizId)}.`

function readAttempt(key: string): QuizAttempt {
  const raw = window.localStorage.getItem(key)
  try {
    const attempt: unknown = JSON.parse(raw ?? 'null')
    if (isQuizAttempt(attempt)) return attempt
  } catch { /* Keep the original attempt available for recovery. */ }
  throw new Error('A saved quiz attempt could not be read from this browser.')
}

export function listDemoAttempts(quizId: string): QuizAttempt[] {
  const prefix = demoPrefix(quizId)
  return Object.keys(window.localStorage)
    .filter(key => key.startsWith(prefix))
    .map(readAttempt)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
}

export function saveDemoAttempt(quiz: Quiz, input: QuizAttemptInput): QuizAttempt {
  const prefix = demoPrefix(quiz.id)
  const key = prefix + input.request_id
  const sourceId = input.source_attempt_id ?? null
  if (window.localStorage.getItem(key) !== null) {
    const existing = readAttempt(key)
    if (existing.source_attempt_id === sourceId &&
      Object.keys(existing.answers).length === Object.keys(input.answers).length &&
      Object.entries(existing.answers).every(([id, index]) => input.answers[id] === index)) return existing
    throw new Error('This attempt was already saved with different answers.')
  }
  let questions = quiz.questions
  if (sourceId !== null) {
    const source = readAttempt(prefix + sourceId)
    questions = questions.filter(question => source.missed_question_ids.includes(question.id))
  }
  if (!questions.length || Object.keys(input.answers).length !== questions.length ||
    !questions.every(({ id, options }) => Object.hasOwn(input.answers, id) &&
      Number.isInteger(input.answers[id]) && input.answers[id] >= 0 && input.answers[id] < options.length)) {
    throw new Error('Choose an answer for each question in this attempt.')
  }
  const missedIds = questions.filter(question => input.answers[question.id] !== question.answer_index)
    .map(question => question.id)
  const attempt: QuizAttempt = {
    id: input.request_id, created_at: new Date().toISOString(), answers: input.answers,
    correct_count: questions.length - missedIds.length, total_count: questions.length,
    missed_question_ids: missedIds, source_attempt_id: sourceId,
  }
  try {
    window.localStorage.setItem(key, JSON.stringify(attempt))
  } catch {
    throw new Error('Your score could not be saved in this browser. Check available storage and try again.')
  }
  return attempt
}
