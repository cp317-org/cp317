import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import {
  SavedKeysPage,
  deleteUserApiKey,
  listUserApiKeys,
} from './apiKeys'

const RECORD = { id: 'abc', created_at: '2026-01-01T00:00:00Z' }

function setCsrf(token: string) {
  document.cookie = `csrftoken=${token}; path=/`
}

function jsonResponse(status: number, body?: unknown): Response {
  const text = body === undefined ? '' : JSON.stringify(body)
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => JSON.parse(text),
  } as unknown as Response
}

const originalFetch = globalThis.fetch

beforeEach(() => {
  setCsrf('tok')
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
})

describe('listUserApiKeys', () => {
  it('GETs and returns the array', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, [{ ...RECORD, ciphertext: 'private' }]))
    globalThis.fetch = fetchMock

    await expect(listUserApiKeys()).resolves.toEqual([RECORD])
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/keys/')
    expect(init.method).toBe('GET')
    expect(init.body).toBeUndefined()
  })

  it('returns [] on empty list', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse(200, []))
    await expect(listUserApiKeys()).resolves.toEqual([])
  })
})

describe('deleteUserApiKey', () => {
  it('DELETEs and resolves undefined on 204', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(204))
    globalThis.fetch = fetchMock

    await expect(deleteUserApiKey('abc')).resolves.toBeUndefined()
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/keys/abc/')
    expect(init.method).toBe('DELETE')
    expect(new Headers(init.headers).get('X-CSRFToken')).toBe('tok')
  })

  it('URL-encodes the id', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(204))
    globalThis.fetch = fetchMock

    await deleteUserApiKey('a/b c')

    const [url] = fetchMock.mock.calls[0] as [string]
    expect(url).toBe('/api/keys/a%2Fb%20c/')
  })

  it('does not accept an unexpected deletion response as a confirmed removal', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse(200, { detail: 'Unexpected response' }))
    await expect(deleteUserApiKey('abc')).rejects.toThrow('Unexpected server response.')
  })
})

describe('SavedKeysPage', () => {
  it('renders existing keys', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse(200, [RECORD]))

    render(createElement(SavedKeysPage))

    expect(await screen.findByText('abc')).toBeInTheDocument()
    expect(screen.getByText(/2026-01-01/)).toBeInTheDocument()
  })

  it('shows empty state when no keys', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse(200, []))

    render(createElement(SavedKeysPage))

    expect(await screen.findByText('No saved keys.')).toBeInTheDocument()
  })

  it('deletes only after confirmation and a successful server response', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, [RECORD]))
      .mockResolvedValueOnce(jsonResponse(204))
      .mockResolvedValueOnce(jsonResponse(200, []))

    render(createElement(SavedKeysPage))
    await screen.findByText('abc')

    fireEvent.click(screen.getByRole('button', { name: /delete/i }))

    await waitFor(() => expect(screen.queryByText('abc')).not.toBeInTheDocument())
    expect(screen.getByText('No saved keys.')).toBeInTheDocument()
  })

  it('does not delete a key when confirmation is cancelled', async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse(200, [RECORD]))
    globalThis.fetch = fetch
    vi.mocked(window.confirm).mockReturnValue(false)
    render(createElement(SavedKeysPage))
    await screen.findByText('abc')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(screen.getByText('abc')).toBeInTheDocument()
  })

  it('locks mutations while loading or deleting and preserves the key after failed deletion', async () => {
    let finishLoad!: (value: Response) => void
    let finishDelete!: (value: Response) => void
    const fetch = vi.fn().mockImplementationOnce(() => new Promise<Response>(resolve => { finishLoad = resolve }))
      .mockImplementationOnce(() => new Promise<Response>(resolve => { finishDelete = resolve }))
    globalThis.fetch = fetch
    render(createElement(SavedKeysPage))
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
    expect(screen.queryByText('No saved keys.')).not.toBeInTheDocument()
    await act(async () => finishLoad(jsonResponse(200, [RECORD])))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Deleting…' }))
    expect(fetch).toHaveBeenCalledTimes(2)
    await act(async () => finishDelete(jsonResponse(503, { detail: 'Try again later.' })))
    expect(screen.getByText('abc')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Try again later.')
  })

  it('shows failed loading and retry without claiming that the saved-key list is empty', async () => {
    globalThis.fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(jsonResponse(200, [RECORD]))
    render(createElement(SavedKeysPage))
    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot connect')
    expect(screen.queryByText('No saved keys.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry loading keys' }))
    expect(await screen.findByText('abc')).toBeInTheDocument()
  })

  it('clears metadata after a failed deletion confirms session expiry', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse(200, [RECORD]))
      .mockResolvedValueOnce(jsonResponse(403, { detail: 'Authentication required.' }))
      .mockResolvedValueOnce(jsonResponse(403, {}))
    render(createElement(SavedKeysPage))
    await screen.findByText('abc')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Your session has ended')
    expect(screen.queryByText('abc')).not.toBeInTheDocument()
  })

  it('keeps a saved key available after a CSRF rejection with an active session', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse(200, [RECORD]))
      .mockResolvedValueOnce(jsonResponse(403, { detail: 'CSRF verification failed.' }))
      .mockResolvedValueOnce(jsonResponse(200, { user: { id: '1', username: 'student' } }))
    render(createElement(SavedKeysPage))
    await screen.findByText('abc')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('CSRF verification failed.')
    expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled()
  })
})
