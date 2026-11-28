import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChatGPTPlanAccessError, runLocalPlanStudy, runPlanStudy } from './chatgpt-plan'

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

  it('reads a fragmented event stream with no Content-Type and terminal-only text', async () => {
    const response = stream({ type: 'response.completed', response: {
      status: 'completed', output: [{ type: 'message', role: 'assistant', content: [
        { type: 'output_text', text: 'Clouds ☁' },
      ] }],
    } })
    response.headers.delete('Content-Type')
    provider(response)
    await expect(runPlanStudy('test-plan', 'chat', note, 'Explain.')).resolves.toBe('Clouds ☁')
  })

  it('reads a completed JSON response and displays the assistant refusal', async () => {
    provider(new Response(JSON.stringify({ object: 'response', status: 'completed', output: [
      { type: 'message', role: 'user', content: [{ type: 'output_text', text: 'User input' }] },
      { type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'refusal', refusal: 'Cannot answer.' }] },
    ] }), { headers: { 'Content-Type': 'application/octet-stream' } }))
    await expect(runPlanStudy('test-plan', 'summary', note, '')).resolves.toBe('Cannot answer.')
  })

  it('rejects unfinished or unrecognized JSON and preserves a plan error received with HTTP 200', async () => {
    for (const [body, error] of [
      [{ object: 'response', status: 'incomplete', output: [] }, /complete answer/],
      [{ status: 'completed', output: [] }, /complete answer/],
      [{ error: { code: 'subscription_sharing_usage_unavailable' } }, /Plan usage is unavailable/],
    ] as const) {
      provider(Response.json(body))
      await expect(runPlanStudy('test-plan', 'summary', note, '')).rejects.toThrow(error)
    }
    provider(stream({ type: 'response.output_text.delta', delta: 'Partial' }, {
      type: 'response.completed', response: { status: 'incomplete' },
    }))
    await expect(runPlanStudy('test-plan', 'summary', note, '')).rejects.toThrow(/complete answer/)
  })

  it('enforces wire and visible-answer limits even without streaming deltas', async () => {
    provider(new Response(' '.repeat(4 * 1024 * 1024 + 1)))
    await expect(runPlanStudy('test-plan', 'quiz', note, '')).rejects.toThrow(/too large/)
    provider(Response.json({ object: 'response', status: 'completed', output: [
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'x'.repeat(65537) }] },
    ] }))
    await expect(runPlanStudy('test-plan', 'quiz', note, '')).rejects.toThrow(/too long/)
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

const { jsdom } = globalThis as unknown as { jsdom: { reconfigure(options: { url: string }): void } }

describe('using a locally paired plan', () => {
  const originalUrl = window.location.href
  afterEach(() => {
    document.cookie = 'csrftoken=; max-age=0; path=/'
    jsdom.reconfigure({ url: originalUrl })
  })

  it('sends one study task to the current loopback origin with CSRF and session credentials', async () => {
    jsdom.reconfigure({ url: 'http://127.0.0.1:15173/' })
    document.cookie = 'csrftoken=test-csrf; path=/'
    const fetch = vi.fn<typeof window.fetch>().mockResolvedValue(Response.json({ text: 'Condensation.' }))
    vi.stubGlobal('fetch', fetch)
    const history = [{ role: 'assistant' as const, content: 'Water cools.' }]
    await expect(runLocalPlanStudy('fixture', 'chat', note, 'What happens next?', history)).resolves.toBe('Condensation.')
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledWith('http://127.0.0.1:15173/api/chatgpt/local/study/', expect.objectContaining({
      method: 'POST', credentials: 'same-origin', mode: 'same-origin', redirect: 'error', referrerPolicy: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRFToken': 'test-csrf', 'X-Studyspace-Plan': 'fixture' },
      body: JSON.stringify({
        mode: 'chat', note: { title: note.title, content: note.content }, question: 'What happens next?', history,
      }),
    }))
  })

  it('refuses to send a local grant from a hosted origin or without a CSRF session', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    jsdom.reconfigure({ url: 'https://studyspace.example/' })
    await expect(runLocalPlanStudy('fixture', 'summary', note, '')).rejects.toThrow(/this Mac/)
    jsdom.reconfigure({ url: 'http://127.0.0.1:15173/' })
    await expect(runLocalPlanStudy('fixture', 'summary', note, '')).rejects.toThrow(/sign in/i)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('preserves quota feedback and requires re-pairing only on a rejected grant', async () => {
    jsdom.reconfigure({ url: 'http://127.0.0.1:15173/' })
    document.cookie = 'csrftoken=test-csrf; path=/'
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ detail: 'Usage limit reached.' }, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ detail: 'Grant expired.' }, { status: 401 }))
    vi.stubGlobal('fetch', fetch)
    await expect(runLocalPlanStudy('fixture', 'quiz', note, '')).rejects.toThrow('Usage limit reached.')
    await expect(runLocalPlanStudy('fixture', 'quiz', note, '')).rejects.toBeInstanceOf(ChatGPTPlanAccessError)
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})
