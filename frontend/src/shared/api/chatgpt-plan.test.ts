import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChatGPTPlanAccessError, runPlanStudy } from './chatgpt-plan'

const note = { id: 'private-note-id', title: 'Water cycle', content: 'Water condenses into clouds.', updated_at: '' }

function stream(...events: object[]) {
  const data = new TextEncoder().encode(events.map(event => 'data: ' + JSON.stringify(event) + '\r\n\r\n').join(''))
  const body = new ReadableStream({ start(controller) {
    // Deliberately split inside events, line terminators and UTF-8 characters.
    for (let i = 0; i < data.length; i += 3) controller.enqueue(data.slice(i, i + 3))
    controller.close()
  } })
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })
}

function provider(response: Response) {
  const fetch = vi.fn<typeof window.fetch>()
    .mockResolvedValueOnce(Response.json({ models: [
      { slug: 'hidden', visibility: 'hide' }, { slug: 'fixture-model', visibility: 'list' },
    ] }))
    .mockResolvedValueOnce(response)
  vi.stubGlobal('fetch', fetch)
  return fetch
}

afterEach(() => vi.unstubAllGlobals())

describe('using a personal ChatGPT plan', () => {
  it('sends only the study content directly to OpenAI and waits for a completed stream', async () => {
    const fetch = provider(stream(
      { type: 'response.output_text.delta', delta: 'Nuées' },
      { type: 'response.output_text.delta', delta: ' ☁' },
      { type: 'response.completed' },
    ))
    const history = [{ role: 'user' as const, content: 'What condenses?' }, { role: 'assistant' as const, content: 'Water.' }]
    expect(await runPlanStudy('test-plan', 'chat', note, 'Give an example.', history)).toBe('Nuées ☁')
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://api.openai.com/v1/models', 'https://api.openai.com/v1/responses'])
    for (const [, init] of fetch.mock.calls) {
      expect(init).toMatchObject({ redirect: 'error', credentials: 'omit', headers: { Authorization: 'Bearer test-plan' } })
    }
    const body = JSON.parse(String(fetch.mock.calls[1][1]?.body))
    expect(body).toMatchObject({ model: 'fixture-model', store: false, stream: true })
    expect(body.input.slice(1)).toEqual([...history, { role: 'user', content: 'Give an example.' }])
    expect(JSON.parse(body.input[0].content)).toEqual({ note_title: note.title, note_content: note.content })
    expect(JSON.stringify(body)).not.toContain(note.id)
  })

  it('discards partial text if a quota error arrives after the first delta', async () => {
    provider(stream({ type: 'response.output_text.delta', delta: 'Partial answer' },
      { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } }))
    await expect(runPlanStudy('test-plan', 'summary', note, '')).rejects.toThrow(/usage limit/)
  })

  it('rejects an interrupted or incomplete response', async () => {
    provider(stream({ type: 'response.output_text.delta', delta: 'Partial answer' }))
    await expect(runPlanStudy('test-plan', 'quiz', note, '')).rejects.toThrow(/complete answer/)
  })

  it('does not send the note when the user has no eligible models or a revoked connection', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ models: [] }))
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
    vi.stubGlobal('fetch', fetch)
    await expect(runPlanStudy('test-plan', 'summary', note, '')).rejects.toThrow(/available model/)
    await expect(runPlanStudy('test-plan', 'summary', note, '')).rejects.toBeInstanceOf(ChatGPTPlanAccessError)
    expect(fetch.mock.calls.every(([url]) => url.endsWith('/models'))).toBe(true)
  })
})
