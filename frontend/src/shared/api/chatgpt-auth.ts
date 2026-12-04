import { request } from './request'

export type PlanGrant = { accessToken: string; expiresAt: number }
type ConnectionMode = 'hosted' | 'local' | null
export type StudyProviders = { planMode: ConnectionMode; sharedGemini: boolean }
export type Pairing = { state: string; code: string; url: string; expiresAt: number }
const signInTimeout = 5 * 60_000

export function isLocalStudyspace() {
  return window.location.protocol === 'http:' && window.location.hostname === '127.0.0.1' && !!window.location.port
}

export async function getStudyProviders(signal?: AbortSignal): Promise<StudyProviders> {
  const config = await request('/chatgpt/config/', 'GET', undefined, signal)
  if (!config || typeof config !== 'object' || (!('enabled' in config) && !('shared_gemini' in config)) ||
      ('enabled' in config && typeof config.enabled !== 'boolean') ||
      ('shared_gemini' in config && typeof config.shared_gemini !== 'boolean') ||
      ('local_pairing' in config && typeof config.local_pairing !== 'boolean')) {
    throw new Error('Studyspace could not read the study tool settings.')
  }
  let planMode: ConnectionMode = null
  if ('enabled' in config && config.enabled === true) {
    if (!('local_pairing' in config) || config.local_pairing !== true) planMode = 'hosted'
    else if (isLocalStudyspace()) planMode = 'local'
  }
  return { planMode, sharedGemini: 'shared_gemini' in config && config.shared_gemini === true }
}

async function startTransaction(signal: AbortSignal) {
  const start = await request('/chatgpt/connect/', 'POST', {}, signal)
  if (!start || typeof start !== 'object' || !('state' in start) || typeof start.state !== 'string' || !start.state) {
    throw new Error('Could not start ChatGPT sign-in.')
  }
  return { start, state: start.state }
}

export async function prepareLocalPairing(signal: AbortSignal): Promise<Pairing> {
  const { start, state } = await startTransaction(signal)
  if (!('pairing_code' in start) || typeof start.pairing_code !== 'string' || !/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/i.test(start.pairing_code) ||
      !('verification_url' in start) || typeof start.verification_url !== 'string') {
    throw new Error('Studyspace could not issue a pairing code. Please try again.')
  }
  const url = new URL(start.verification_url, window.location.origin)
  const expected = new URL('/auth/openai/pair.html', window.location.origin)
  if (url.href !== expected.href) throw new Error('Studyspace received an invalid pairing address.')
  const raw = start.pairing_code.replace('-', '').toUpperCase()
  return { state, code: raw.slice(0, 4) + '-' + raw.slice(4), url: url.href, expiresAt: Date.now() + signInTimeout }
}

export function cancelLocalPairing(state: string) {
  return request('/chatgpt/cancel/', 'POST', { state })
}

type Authorization = { code: string; client_id?: string }
function waitForCode(
  getPopup: () => Window, state: string, signal: AbortSignal, navigate: () => void,
) {
  return new Promise<Authorization>((resolve, reject) => {
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(`studyspace:chatgpt:${state}`) : null
    function cleanup() {
      channel?.close()
      window.removeEventListener('message', receive)
      signal.removeEventListener('abort', cancel)
      window.clearInterval(checkClosed)
      window.clearTimeout(timeout)
    }
    function fail(message: string) { cleanup(); reject(new Error(message)) }
    function cancel() { fail('ChatGPT connection canceled.') }
    function receive(event: MessageEvent) {
      if (event.origin !== window.location.origin || event.source !== getPopup()) return
      accept(event.data)
    }
    function accept(message: unknown) {
      if (!message || typeof message !== 'object' || !('type' in message) || !('state' in message) || message.type !== 'studyspace:chatgpt-callback' || message.state !== state) return
      if (('error' in message && message.error) || !('code' in message) || typeof message.code !== 'string' || !message.code) {
        fail('The ChatGPT connection was not authorized. You can try again.')
        return
      }
      const client = 'client_id' in message ? message.client_id : undefined
      if (client != null && (typeof client !== 'string' || !client || client.length > 256)) {
        fail('OpenAI returned an invalid registration. Please try again.')
        return
      }
      cleanup()
      resolve(client ? { code: message.code, client_id: client } : { code: message.code })
    }

    const checkClosed = channel ? undefined : window.setInterval(() => { if (getPopup().closed) cancel() }, 500)
    const timeout = window.setTimeout(() => fail('Sign-in timed out. Open ChatGPT sign-in again.'), signInTimeout)
    if (channel) channel.onmessage = event => accept(event.data)
    window.addEventListener('message', receive)
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted || getPopup().closed) { cancel(); return }
    try { navigate() } catch { fail('Could not open the sign-in window. Please try again.') }
  })
}

function openPopup() {
  const popup = window.open('about:blank', '_blank', 'popup,width=520,height=720')
  if (!popup) throw new Error('Allow pop-ups for Studyspace, then continue with ChatGPT.')
  return popup
}

export async function connectChatGPT(
  signal: AbortSignal, pairing?: Pairing, onOpen?: (show: () => void) => void,
): Promise<PlanGrant> {
  // Open on the user's click so Safari recognizes the user gesture.
  let popup = openPopup()
  try {
    let url: string
    let state: string
    if (pairing) {
      state = pairing.state
      url = pairing.url
      onOpen?.(() => {
        if (popup.closed) {
          popup = openPopup()
          popup.location.replace(url)
        } else popup.focus()
      })
    } else {
      const transaction = await startTransaction(signal)
      state = transaction.state
      const start = transaction.start
      if (!('authorization_url' in start) || typeof start.authorization_url !== 'string') throw new Error('Could not start ChatGPT sign-in.')
      const provider = new URL(start.authorization_url)
      if (provider.origin !== 'https://auth.openai.com' || provider.pathname !== '/api/accounts/authorize' || provider.username || provider.password) {
        throw new Error('Studyspace received an invalid ChatGPT sign-in address.')
      }
      url = provider.href
    }
    const authorization = await waitForCode(() => popup, state, signal, () => popup.location.replace(url))
    const grant = await request('/chatgpt/exchange/', 'POST', { state, ...authorization }, signal)
    if (!grant || typeof grant !== 'object' || !('access_token' in grant) ||
        typeof grant.access_token !== 'string' || !grant.access_token || !('expires_in' in grant) ||
        typeof grant.expires_in !== 'number' || !Number.isFinite(grant.expires_in) || grant.expires_in <= 0) {
      throw new Error('ChatGPT did not return an active plan connection. Please try again.')
    }
    return { accessToken: grant.access_token, expiresAt: Date.now() + grant.expires_in * 1000 }
  } finally {
    popup.close()
  }
}
