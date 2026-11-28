const apiBase = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '')

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

function firstError(value: unknown, depth = 0): string | undefined {
  if (typeof value === 'string') return value.slice(0, 500)
  if (depth >= 4) return undefined
  const children = Array.isArray(value) ? value : value && typeof value === 'object' ? Object.values(value) : []
  for (const child of children) {
    const message = firstError(child, depth + 1)
    if (message) return message
  }
}

export async function request(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<unknown> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (method !== 'GET') {
    const cookie = document.cookie.split('; ').find(value => value.startsWith('csrftoken='))
    if (cookie) headers['X-CSRFToken'] = decodeURIComponent(cookie.slice('csrftoken='.length))
  }
  const multipart = body instanceof FormData
  if (body !== undefined && !multipart) headers['Content-Type'] = 'application/json'
  let response: Response
  try {
    response = await fetch(`${apiBase}${path}`, {
      method, headers, credentials: 'include',
      ...(signal ? { signal } : {}),
      ...(body === undefined ? {} : { body: multipart ? body : JSON.stringify(body) }),
    })
  } catch {
    throw new Error('Cannot connect to Studyspace. Check your connection and try again.')
  }
  if (response.status === 204) return null
  const result: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const payload = result && typeof result === 'object' ? result as Record<string, unknown> : {}
    const correction = response.status === 400 ? firstError(payload.errors ?? result) : undefined
    const detail = typeof payload.detail === 'string' ? payload.detail.slice(0, 1000) : undefined
    const fallback = response.status === 401 || response.status === 403
      ? 'Access denied. Sign in again and check that your session is active.'
      : response.status === 404 ? 'This item or service could not be found. Try refreshing.'
        : 'The request failed. Your changes have not been confirmed; refresh before repeating a save.'
    throw new ApiError(response.status, `${correction || detail || fallback} (${response.status})`)
  }
  if (result === null) throw new Error('Studyspace is temporarily unavailable. Please try again.')
  return result
}
