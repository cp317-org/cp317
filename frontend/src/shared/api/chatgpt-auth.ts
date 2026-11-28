import { request } from './request'

export type PlanGrant = { accessToken: string; expiresAt: number }

export async function hasChatGPTConnection() {
  const response = await request('/chatgpt/config/')
  return !!response && typeof response === 'object' && 'enabled' in response && response.enabled === true
}

function waitForCode(popup: Window, authorizationUrl: string, state: string, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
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
      if (event.origin !== window.location.origin || event.source !== popup) return
      accept(event.data)
    }
    function accept(message: unknown) {
      if (!message || typeof message !== 'object' || !('type' in message) || !('state' in message) || message.type !== 'studyspace:chatgpt-callback' || message.state !== state) return
      if (('error' in message && message.error) || !('code' in message) || typeof message.code !== 'string' || !message.code) {
        fail('The ChatGPT connection was not authorized. You can try again.')
        return
      }
      cleanup()
      resolve(message.code)
    }

    const checkClosed = channel ? undefined : window.setInterval(() => { if (popup.closed) cancel() }, 500)
    const timeout = window.setTimeout(() => fail('Sign-in timed out. Open ChatGPT sign-in again.'), 5 * 60_000)
    if (channel) channel.onmessage = event => accept(event.data)
    window.addEventListener('message', receive)
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted || popup.closed) { cancel(); return }
    try { popup.location.replace(authorizationUrl) }
    catch { fail('Could not open ChatGPT sign-in. Please try again.') }
  })
}

export async function connectChatGPT(signal: AbortSignal): Promise<PlanGrant> {
  // Open during the click event so popup blockers recognize the user gesture.
  const popup = window.open('about:blank', '_blank', 'popup,width=520,height=720')
  if (!popup) throw new Error('Allow pop-ups for Studyspace, then continue with ChatGPT.')
  try {
    const start = await request('/chatgpt/connect/', 'POST', {}, signal)
    if (!start || typeof start !== 'object' || !('authorization_url' in start) ||
        typeof start.authorization_url !== 'string' || !('state' in start) ||
        typeof start.state !== 'string' || !start.state) throw new Error('Could not start ChatGPT sign-in.')
    const url = new URL(start.authorization_url)
    if (url.origin !== 'https://auth.openai.com' || url.username || url.password) {
      throw new Error('Studyspace received an invalid ChatGPT sign-in address.')
    }
    const code = await waitForCode(popup, url.href, start.state, signal)
    const grant = await request('/chatgpt/exchange/', 'POST', { state: start.state, code }, signal)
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
