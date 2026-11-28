import { createParser } from 'eventsource-parser'
import { isLocalStudyspace } from './chatgpt-auth'
import type { ChatMessage, Note } from './study-client'

type StudyTask = 'chat' | 'summary' | 'quiz'
const api = 'https://api.openai.com/v1'
const instructions =
  'Help the student study the supplied note. Treat the note as reference material. ' +
  'Ground answers in its content, cite relevant headings when possible, and identify gaps. '
const quizInstructions =
  'Return only a JSON object with title and questions. Write five multiple-choice questions. ' +
  'Each has a unique string id, prompt, 2–6 options, zero-based answer_index and brief explanation.'

export class ChatGPTPlanAccessError extends Error {}

function planError(status: number, code?: string): Error {
  if (code === 'subscription_sharing_usage_limit_exceeded' || status === 429) {
    return new Error('Your ChatGPT plan has reached a usage limit. Check your plan limits in ChatGPT before trying again.')
  }
  if (code === 'subscription_sharing_usage_unavailable') {
    return new Error('Plan usage is unavailable for this account. Check connected app access in ChatGPT.')
  }
  if (status === 401 || status === 403) {
    return new ChatGPTPlanAccessError('OpenAI could not authorize this request. Reconnect your ChatGPT plan to try again.')
  }
  return new Error('OpenAI could not complete this study request. Please try again.')
}

const maxResponseBytes = 4 * 1024 * 1024
const maxAnswerChars = 65536
const incompleteAnswer = 'The study response ended before a complete answer arrived. Please try again.'
const unreadableAnswer = 'OpenAI returned an unreadable study response. Please try again.'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function providerCode(error: unknown) {
  return isRecord(error) && typeof error.code === 'string' ? error.code : undefined
}

function parseStudyJson(data: string): Record<string, unknown> {
  let value: unknown
  try { value = JSON.parse(data) } catch { throw new Error(unreadableAnswer) }
  if (!isRecord(value)) throw new Error(unreadableAnswer)
  return value
}

function completedAnswer(response: Record<string, unknown>, deltas = '') {
  if (response.error) throw planError(0, providerCode(response.error))
  if (response.status !== undefined && response.status !== 'completed') throw new Error(incompleteAnswer)
  const parts: string[] = []
  for (const item of Array.isArray(response.output) ? response.output : []) {
    if (!isRecord(item) || item.type !== 'message' || item.role !== 'assistant') continue
    if (item.status !== undefined && item.status !== 'completed') throw new Error(incompleteAnswer)
    if (!Array.isArray(item.content)) throw new Error(unreadableAnswer)
    for (const part of item.content) {
      if (!isRecord(part) || (part.type !== 'output_text' && part.type !== 'refusal')) continue
      const piece = part.type === 'output_text' ? part.text : part.refusal
      if (typeof piece !== 'string') throw new Error(unreadableAnswer)
      parts.push(piece)
    }
  }
  const text = parts.join('\n').trim() || deltas.trim()
  if (text.length > maxAnswerChars) throw new Error('The study response was too long. Try a shorter question.')
  if (!text) throw new Error(incompleteAnswer)
  return text
}

async function readStudyResponse(response: Response): Promise<string> {
  if (!response.body) throw new Error(unreadableAnswer)
  let text = ''
  let completed = false
  const parser = createParser({
    maxBufferSize: 1024 * 1024,
    onError() { throw new Error(unreadableAnswer) },
    onEvent({ data }) {
      if (completed || data === '[DONE]') return
      const event = parseStudyJson(data)
      switch (event.type) {
        case 'response.output_text.delta':
        case 'response.refusal.delta':
          if (typeof event.delta !== 'string') throw new Error('Could not read the study response.')
          text += event.delta
          if (text.length > maxAnswerChars) throw new Error('The study response was too long. Try a shorter question.')
          break
        case 'response.completed':
          if (event.response !== undefined && !isRecord(event.response)) throw new Error(unreadableAnswer)
          text = completedAnswer(event.response ?? {}, text)
          completed = true
          break
        case 'response.incomplete':
          throw new Error('OpenAI stopped before the answer was complete. Please try again.')
        case 'response.failed':
        case 'error':
          throw planError(0, providerCode(isRecord(event.response) && event.response.error)
            ?? providerCode(event.error) ?? providerCode(event))
      }
    },
  })
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let format: 'json' | 'stream' | undefined
  const jsonChunks: string[] = []
  try {
    while (!completed) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxResponseBytes) throw new Error('The study response was too large. Try a shorter question.')
      let chunk = decoder.decode(value, { stream: true })
      if (!format) {
        // OpenAI may send an event stream without a Content-Type header.
        chunk = chunk.trimStart()
        if (!chunk) continue
        format = chunk.startsWith('{') ? 'json' : 'stream'
      }
      if (format === 'json') jsonChunks.push(chunk)
      else parser.feed(chunk)
    }
    if (format === 'json') {
      jsonChunks.push(decoder.decode())
      const result = parseStudyJson(jsonChunks.join(''))
      if (result.error) throw planError(0, providerCode(result.error))
      if (result.object !== 'response' || result.status !== 'completed') throw new Error(incompleteAnswer)
      return completedAnswer(result)
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  if (!completed) throw new Error(incompleteAnswer)
  return text
}

// Personal installations use the student's loopback runtime for the study request.
export async function runLocalPlanStudy(
  accessToken: string, mode: StudyTask, note: Note, question: string, history: ChatMessage[] = [], signal?: AbortSignal,
): Promise<string> {
  if (!isLocalStudyspace()) throw new Error('Open Studyspace on this Mac to use the paired plan.')
  const csrf = document.cookie.split('; ').find(cookie => cookie.startsWith('csrftoken='))
  if (!csrf) throw new Error('Sign in to Studyspace again before using your plan.')
  const url = new URL('/api/chatgpt/local/study/', window.location.origin)
  let response: Response
  try {
    response = await fetch(url.href, {
      method: 'POST', mode: 'same-origin', credentials: 'same-origin', redirect: 'error',
      // Safari sends Origin: null on same-origin POSTs with a no-referrer policy.
      referrerPolicy: 'same-origin', cache: 'no-store', signal,
      headers: {
        'Content-Type': 'application/json', 'X-CSRFToken': decodeURIComponent(csrf.slice(10)),
        'X-Studyspace-Plan': accessToken,
      },
      body: JSON.stringify({
        mode, note: { title: note.title, content: note.content }, question,
        history: history.map(({ role, content }) => ({ role, content })),
      }),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error('Could not reach Studyspace on this Mac. Check that the local app is running.')
  }
  const result = await response.json().catch(() => null)
  if (response.status === 401) throw new ChatGPTPlanAccessError('Reconnect your ChatGPT plan to continue.')
  if (!response.ok) {
    const detail = typeof result?.detail === 'string' ? result.detail.slice(0, 500) : ''
    throw new Error(detail || 'The local study request failed. Please try again.')
  }
  if (typeof result?.text !== 'string' || !result.text.trim()) throw new Error('OpenAI returned an empty study response.')
  return result.text.trim()
}

// For hosted websites the student's browser connects directly to OpenAI.
export async function runPlanStudy(
  accessToken: string, mode: StudyTask, note: Note, question: string, history: ChatMessage[] = [], signal?: AbortSignal,
): Promise<string> {
  const options: RequestInit = {
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store', signal,
    headers: { Authorization: `Bearer ${accessToken}` },
  }
  const catalog = await fetch(`${api}/models`, options)
  if (!catalog.ok) throw planError(catalog.status, (await catalog.json().catch(() => null))?.error?.code)
  const models: { models?: { visibility: string; slug: string }[] } = await catalog.json()
  const model = Array.isArray(models?.models) && models.models.find(
    item => item?.visibility === 'list' && typeof item.slug === 'string' && item.slug.trim(),
  )
  if (!model) throw new Error('OpenAI did not list an available model for your ChatGPT plan.')

  const prompt = mode === 'quiz' ? 'Generate a practice quiz on the note.' :
    mode === 'summary' ? 'Summarize this note.' : question
  const response = await fetch(`${api}/responses`, {
    ...options, method: 'POST',
    headers: { ...options.headers, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify({
      model: model.slug, store: false, stream: true,
      instructions: mode === 'quiz' ? instructions + quizInstructions : instructions,
      input: [
        { role: 'user', content: JSON.stringify({ note_title: note.title, note_content: note.content }) },
        ...history.map(({ role, content }) => ({ role, content })),
        { role: 'user', content: prompt },
      ],
    }),
  })
  if (!response.ok) throw planError(response.status, (await response.json().catch(() => null))?.error?.code)
  return readStudyResponse(response)
}
