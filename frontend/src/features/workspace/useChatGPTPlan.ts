import { useEffect, useRef, useState } from 'react'
import { cancelLocalPairing, connectChatGPT, getStudyProviders, prepareLocalPairing } from '../../shared/api/chatgpt-auth'
import type { Pairing, PlanGrant, StudyProviders } from '../../shared/api/chatgpt-auth'
import { ChatGPTPlanAccessError, runLocalPlanStudy, runPlanStudy } from '../../shared/api/chatgpt-plan'
import { getSession, SESSION_CHANGED } from '../../shared/api/study-client'
import type { ChatMessage, Note } from '../../shared/api/study-client'

export function useChatGPTPlan(userId?: string) {
  const [providers, setProviders] = useState<StudyProviders | 'failed' | null>(null)
  const [configAttempt, setConfigAttempt] = useState(0)
  const config = providers === 'failed' ? null : providers
  const mode = config?.planMode ?? null
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const showPopup = useRef<(() => void) | null>(null)
  const [selected, setSelected] = useState(false)
  const [grant, setGrant] = useState<PlanGrant | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const attempt = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!userId) return
    let active = true
    const configRequest = new AbortController()
    // Offer a retry when provider discovery stalls.
    const timeout = window.setTimeout(() => configRequest.abort(), 5000)
    void getStudyProviders(configRequest.signal)
      .then(result => { if (active) setProviders(result) })
      .catch(() => { if (active) setProviders('failed') })
      .finally(() => window.clearTimeout(timeout))
    return () => {
      active = false
      configRequest.abort()
      window.clearTimeout(timeout)
    }
  }, [userId, configAttempt])

  function retryProviders() {
    setProviders(null)
    setConfigAttempt(value => value + 1)
  }

  useEffect(() => {
    if (!userId) return
    // A restored browser page must not reuse an old tab's grant or study history.
    function clear() {
      attempt.current?.abort()
      setPairing(null)
      showPopup.current = null
      setConnecting(false)
      setGrant(null)
      setSelected(false)
      setError('')
      setRevision(value => value + 1)
    }
    window.addEventListener('pagehide', clear)
    return () => {
      attempt.current?.abort()
      window.removeEventListener('pagehide', clear)
    }
  }, [userId])

  useEffect(() => {
    if (!grant) return
    const expiresAt = grant.expiresAt
    let timer: number
    function checkExpiry() {
      const remaining = expiresAt - Date.now()
      if (remaining <= 0) setGrant(null)
      else timer = window.setTimeout(checkExpiry, Math.min(remaining, 2_147_483_647))
    }
    checkExpiry()
    return () => window.clearTimeout(timer)
  }, [grant])

  useEffect(() => {
    if (!pairing) return
    const timer = window.setTimeout(() => {
      cancel()
      setError('Your Studyspace pairing code expired. Pair this Mac again for a new code.')
    }, Math.max(0, pairing.expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [pairing])

  async function verifyUser(signal: AbortSignal) {
    const user = await getSession(signal)
    signal.throwIfAborted()
    if (!user || user.id !== userId) {
      setGrant(null)
      setRevision(value => value + 1)
      window.dispatchEvent(new Event(SESSION_CHANGED))
      throw new Error('Your Studyspace account changed. Reopen the note in your current account.')
    }
  }

  async function connect() {
    if (!mode || !userId) return
    if (attempt.current) {
      try { showPopup.current?.() }
      catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not open the pairing page.') }
      return
    }
    const controller = new AbortController()
    attempt.current = controller
    setConnecting(true)
    setError('')
    try {
      if (mode === 'local' && !pairing) {
        const nextPairing = await prepareLocalPairing(controller.signal)
        if (controller.signal.aborted) {
          void cancelLocalPairing(nextPairing.state).catch(() => {})
          return
        }
        setPairing(nextPairing)
        return
      }
      const next = await connectChatGPT(controller.signal, pairing ?? undefined, show => { showPopup.current = show })
      await verifyUser(controller.signal)
      setPairing(null)
      setGrant(next)
      setSelected(true)
      setRevision(value => value + 1)
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not connect ChatGPT.')
    } finally {
      if (!controller.signal.aborted) setConnecting(false)
      if (attempt.current === controller) {
        attempt.current = null
        showPopup.current = null
      }
    }
  }

  function cancel() {
    // The server also expires the transaction when cancellation cannot be delivered.
    if (pairing) void cancelLocalPairing(pairing.state).catch(() => {})
    attempt.current?.abort()
    attempt.current = null
    showPopup.current = null
    setPairing(null)
    setConnecting(false)
  }

  function disconnect() {
    cancel()
    setGrant(null)
    setSelected(false)
    setError('')
    setRevision(value => value + 1)
  }

  async function run(task: 'summary' | 'chat' | 'quiz', note: Note, question: string, history: ChatMessage[], signal: AbortSignal) {
    await verifyUser(signal)
    if (!grant || Date.now() >= grant.expiresAt) {
      setGrant(null)
      throw new Error('Reconnect your ChatGPT plan to continue.')
    }
    const study = mode === 'local' ? runLocalPlanStudy : runPlanStudy
    try { return await study(grant.accessToken, task, note, question, history, signal) }
    catch (reason) {
      if (!signal.aborted && reason instanceof ChatGPTPlanAccessError) setGrant(null)
      throw reason
    }
  }

  return {
    sharedGemini: config?.sharedGemini === true, checkingProviders: !!userId && providers === null,
    providerCheckFailed: providers === 'failed', retryProviders,
    available: !!mode, localPairing: mode === 'local', pairing, selected, expired: selected && !grant,
    connecting, error, revision, connect, cancel, disconnect, verifyUser, run,
  }
}
export type ChatGPTPlan = ReturnType<typeof useChatGPTPlan>
