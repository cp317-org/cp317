import { afterEach, expect, it, vi } from 'vitest'
import { connectChatGPT, getStudyProviders, prepareLocalPairing } from './chatgpt-auth'

const state = 'unique-server-state-for-this-attempt'
const authorization_url = 'https://auth.openai.com/api/accounts/authorize?state=' + state
const json = (value: unknown) => new Response(JSON.stringify(value))

function setup(url = authorization_url) {
  const popup = { location: { replace: vi.fn() }, close: vi.fn(), closed: false }
  vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)
  const fetch = vi.fn(async (path: string, _options?: RequestInit) => {
    if (path === '/api/chatgpt/connect/') return json({ authorization_url: url, state })
    if (path === '/api/chatgpt/exchange/') return json({ access_token: 'per-user-token', expires_in: 90 })
    throw Error('Unexpected URL')
  })
  vi.stubGlobal('fetch', fetch)
  return { popup, fetch }
}

function callback(source: unknown, origin: string, returnedState = state, code = 'authorized-code') {
  const event = new MessageEvent('message', {
    data: { type: 'studyspace:chatgpt-callback', code, state: returnedState }, origin,
  })
  Object.defineProperty(event, 'source', { value: source })
  window.dispatchEvent(event)
}

afterEach(() => vi.restoreAllMocks())

it('exchanges a callback only when its source, origin and random state match', async () => {
  const { popup, fetch } = setup()
  const pending = connectChatGPT(new AbortController().signal)
  await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(authorization_url))
  callback({}, window.location.origin)
  callback(popup, 'https://another.example')
  callback(popup, window.location.origin, 'different-state')
  expect(fetch).toHaveBeenCalledTimes(1)
  callback(popup, window.location.origin)
  expect(await pending).toMatchObject({ accessToken: 'per-user-token' })
  expect(fetch).toHaveBeenLastCalledWith('/api/chatgpt/exchange/', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ state, code: 'authorized-code' }),
  }))
  expect(popup.close).toHaveBeenCalledOnce()
})

it('allows the matching same-origin broadcast after an identity page isolates its opener', async () => {
  const { popup } = setup()
  const pending = connectChatGPT(new AbortController().signal)
  await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalled())
  popup.closed = true
  const channel = new BroadcastChannel('studyspace:chatgpt:' + state)
  try {
    channel.postMessage({ type: 'studyspace:chatgpt-callback', state, code: 'broadcast-code' })
    await expect(pending).resolves.toMatchObject({ accessToken: 'per-user-token' })
  } finally { channel.close() }
})

it('closes a canceled sign-in attempt and ignores later callbacks', async () => {
  const { popup, fetch } = setup()
  const controller = new AbortController()
  const pending = connectChatGPT(controller.signal)
  await vi.waitFor(() => expect(popup.location.replace).toHaveBeenCalled())
  controller.abort()
  await expect(pending).rejects.toThrow(/canceled/i)
  callback(popup, window.location.origin)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(popup.close).toHaveBeenCalledOnce()
})

it('rejects a sign-in URL outside the OpenAI authentication origin', async () => {
  const { popup, fetch } = setup('https://another.example/authorize')
  await expect(connectChatGPT(new AbortController().signal)).rejects.toThrow(/sign-in address/)
  expect(popup.location.replace).not.toHaveBeenCalled()
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('prepares a local code without opening a window, then exchanges the matching callback including its issued client ID', async () => {
  const { popup, fetch } = setup()
  fetch.mockResolvedValueOnce(json({ state, verification_url: '/auth/openai/pair.html', pairing_code: 'AB234C56' }))
  const signal = new AbortController().signal
  const pairing = await prepareLocalPairing(signal)
  expect(pairing.code).toBe('AB23-4C56')
  expect(window.open).not.toHaveBeenCalled()
  let focus: (() => void) | undefined
  const pending = connectChatGPT(signal, pairing, show => { focus = show })
  expect(popup.location.replace).toHaveBeenCalledWith(window.location.origin + '/auth/openai/pair.html')
  expect(fetch).toHaveBeenCalledTimes(1)

  popup.closed = true
  const replacement = { location: { replace: vi.fn() }, close: vi.fn(), closed: false }
  vi.mocked(window.open).mockReturnValueOnce(replacement as unknown as Window)
  focus!()
  expect(replacement.location.replace).toHaveBeenCalledWith(pairing.url)
  callback(popup, window.location.origin)
  expect(fetch).toHaveBeenCalledTimes(1)
  const event = new MessageEvent('message', {
    data: { type: 'studyspace:chatgpt-callback', state, code: 'code', client_id: 'oaiapp_local' }, origin: window.location.origin,
  })
  Object.defineProperty(event, 'source', { value: replacement })
  window.dispatchEvent(event)
  await expect(pending).resolves.toHaveProperty('accessToken', 'per-user-token')
  expect(fetch).toHaveBeenLastCalledWith('/api/chatgpt/exchange/', expect.objectContaining({
    body: JSON.stringify({ state, code: 'code', client_id: 'oaiapp_local' }),
  }))
})

it.each(['https://another.example/auth/openai/pair.html', '/auth/openai/pair.html?code=12345678', '/other'])(
  'rejects an unexpected local verification URL %s', async url => {
    const { fetch } = setup()
    fetch.mockResolvedValueOnce(json({ state, verification_url: url, pairing_code: 'AB23-4C56' }))
    await expect(prepareLocalPairing(new AbortController().signal)).rejects.toThrow(/pairing address/i)
    expect(window.open).not.toHaveBeenCalled()
  },
)

it.each([{}, { shared_gemini: false }])('keeps legacy hosted routing unless the server advertises shared Gemini', async fields => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ enabled: true, ...fields })))
  await expect(getStudyProviders()).resolves.toEqual({ planMode: 'hosted', sharedGemini: false })
})

it.each([[{}], [[]], [{ enabled: true, shared_gemini: 'true' }], [{ enabled: 'false' }]])('rejects unknown or malformed study settings', async config => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(config)))
  await expect(getStudyProviders()).rejects.toThrow('study tool settings')
})
