import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import {
  ApiKeysForum,
  createUserApiKey,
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

describe('createUserApiKey', () => {
  it('POSTs the key and returns the record', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(201, RECORD))
    globalThis.fetch = fetchMock

    const result = await createUserApiKey('sk_live')

    expect(result).toEqual(RECORD)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/keys/')
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('include')
    expect(JSON.parse(init.body as string)).toEqual({ api_key: 'sk_live' })
    const headers = new Headers(init.headers)
    expect(headers.get('X-CSRFToken')).toBe('tok')
    expect(headers.get('Content-Type')).toBe('application/json')
  })

  it('throws the server api_key error on 400', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      jsonResponse(400, { api_key: ['This field is required.'] }),
    )
    await expect(createUserApiKey('')).rejects.toThrow('This field is required.')
  })

  it('shows wrapped field validation and keeps only metadata from successful responses', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse(400, {
      detail: 'Check the submitted fields.', errors: { api_key: ['Enter a key without whitespace.'] },
    })).mockResolvedValueOnce(jsonResponse(201, { ...RECORD, api_key: 'must-not-be-retained', ciphertext: 'opaque' }))
    await expect(createUserApiKey('bad key')).rejects.toThrow('without whitespace')
    await expect(createUserApiKey('key')).resolves.toEqual(RECORD)
  })

  it('throws detail on 403', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      jsonResponse(403, { detail: 'CSRF failed.' }),
    )
    await expect(createUserApiKey('k')).rejects.toThrow('CSRF failed.')
  })

  it('rejects an unexpected response shape', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse(201, { nonsense: true }))
    await expect(createUserApiKey('k')).rejects.toThrow('Unexpected server response.')
  })
})

describe('listUserApiKeys', () => {
  it('GETs and returns the array', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, [RECORD]))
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

describe('ApiKeysForum', () => {
  it('renders existing keys', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse(200, [RECORD]))

    render(createElement(ApiKeysForum))

    expect(await screen.findByText('abc')).toBeInTheDocument()
    expect(screen.getByText(/2026-01-01/)).toBeInTheDocument()
  })

  it('shows empty state when no keys', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse(200, []))

    render(createElement(ApiKeysForum))

    expect(await screen.findByText('No keys saved yet.')).toBeInTheDocument()
  })

  it('submits the form and clears the input', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, []))
      .mockResolvedValueOnce(jsonResponse(201, RECORD))
      .mockResolvedValueOnce(jsonResponse(200, [RECORD]))

    render(createElement(ApiKeysForum))
    await screen.findByText('No keys saved yet.')

    const input = screen.getByLabelText('API key') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'sk_live_test' } })
    fireEvent.click(screen.getByRole('button', { name: /save key/i }))

    await waitFor(() => expect(input.value).toBe(''))
    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    expect(await screen.findByText('abc')).toBeInTheDocument()
  })

  it('shows server error message on failure', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, []))
      .mockResolvedValueOnce(jsonResponse(400, { api_key: ['Invalid key.'] }))

    render(createElement(ApiKeysForum))
    await screen.findByText('No keys saved yet.')

    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'bad' } })
    fireEvent.click(screen.getByRole('button', { name: /save key/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid key.')
  })

  it('rejects non-ASCII key input before sending it to the server', async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse(200, []))
    globalThis.fetch = fetch
    render(createElement(ApiKeysForum))
    await screen.findByText('No keys saved yet.')
    const input = screen.getByLabelText('API key') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'invalid-é' } })
    expect(input.checkValidity()).toBe(false)
    fireEvent.submit(input.closest('form')!)
    expect(screen.getByRole('alert')).toHaveTextContent('printable ASCII characters')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(input).toHaveValue('invalid-é')
  })

  it('locks the draft and prevents concurrent saves or deletion while a save is pending', async () => {
    let finish!: (value: Response) => void
    const fetch = vi.fn().mockResolvedValueOnce(jsonResponse(200, [RECORD]))
      .mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve }))
    globalThis.fetch = fetch
    render(createElement(ApiKeysForum))
    await screen.findByText('abc')
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'private-key' } })
    const form = screen.getByLabelText('API key').closest('form')!
    fireEvent.submit(form)
    fireEvent.submit(form)
    expect(screen.getByLabelText('API key')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled()
    expect(fetch).toHaveBeenCalledTimes(2)
    await act(async () => finish(jsonResponse(503, { detail: 'Try again later.' })))
    expect(screen.getByLabelText('API key')).toHaveValue('private-key')
    expect(screen.getByLabelText('API key')).toBeEnabled()
  })

  it('toggles password visibility', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse(200, []))

    render(createElement(ApiKeysForum))
    await screen.findByText('No keys saved yet.')
    const input = screen.getByLabelText('API key') as HTMLInputElement
    expect(input.type).toBe('password')

    fireEvent.click(screen.getByRole('button', { name: /show/i }))
    expect(input.type).toBe('text')

    fireEvent.click(screen.getByRole('button', { name: /hide/i }))
    expect(input.type).toBe('password')
  })

  it('deletes only after confirmation and a successful server response', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, [RECORD]))
      .mockResolvedValueOnce(jsonResponse(204))
      .mockResolvedValueOnce(jsonResponse(200, []))

    render(createElement(ApiKeysForum))
    await screen.findByText('abc')

    fireEvent.click(screen.getByRole('button', { name: /delete/i }))

    await waitFor(() => expect(screen.queryByText('abc')).not.toBeInTheDocument())
    expect(screen.getByText('No keys saved yet.')).toBeInTheDocument()
  })

  it('does not delete a key when confirmation is cancelled', async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse(200, [RECORD]))
    globalThis.fetch = fetch
    vi.mocked(window.confirm).mockReturnValue(false)
    render(createElement(ApiKeysForum))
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
    render(createElement(ApiKeysForum))
    expect(screen.getByLabelText('API key')).toBeDisabled()
    expect(screen.queryByText('No keys saved yet.')).not.toBeInTheDocument()
    await act(async () => finishLoad(jsonResponse(200, [RECORD])))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Save key' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Deleting…' }))
    expect(fetch).toHaveBeenCalledTimes(2)
    await act(async () => finishDelete(jsonResponse(503, { detail: 'Try again later.' })))
    expect(screen.getByText('abc')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Try again later.')
  })

  it('shows failed loading and retry without claiming that the saved-key list is empty', async () => {
    globalThis.fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(jsonResponse(200, [RECORD]))
    render(createElement(ApiKeysForum))
    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot connect')
    expect(screen.queryByText('No keys saved yet.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry loading keys' }))
    expect(await screen.findByText('abc')).toBeInTheDocument()
  })

  it('clears secret input and metadata only after a failed write confirms session expiry', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse(200, [RECORD]))
      .mockResolvedValueOnce(jsonResponse(403, { detail: 'Authentication required.' }))
      .mockResolvedValueOnce(jsonResponse(403, {}))
    render(createElement(ApiKeysForum))
    await screen.findByText('abc')
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'private-key' } })
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save key' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Your session has ended')
    expect(screen.getByLabelText('API key')).toHaveValue('')
    expect(screen.getByLabelText('API key')).toHaveAttribute('type', 'password')
    expect(screen.queryByText('abc')).not.toBeInTheDocument()
  })

  it('retains a failed save for retry without rendering an echoed key in an error', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse(200, []))
      .mockResolvedValueOnce(jsonResponse(400, { api_key: ['Invalid private-key.'] }))
    render(createElement(ApiKeysForum))
    await screen.findByText('No keys saved yet.')
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'private-key' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save key' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the key.')
    expect(screen.getByRole('alert')).not.toHaveTextContent('private-key')
    expect(screen.getByLabelText('API key')).toHaveValue('private-key')
  })

  it('keeps the draft after a CSRF rejection when the session remains active', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse(200, []))
      .mockResolvedValueOnce(jsonResponse(403, { detail: 'CSRF verification failed.' }))
      .mockResolvedValueOnce(jsonResponse(200, { user: { id: '1', username: 'student' } }))
    render(createElement(ApiKeysForum))
    await screen.findByText('No keys saved yet.')
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'private-key' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save key' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('CSRF verification failed.')
    expect(screen.getByLabelText('API key')).toHaveValue('private-key')
    expect(screen.getByRole('button', { name: 'Save key' })).toBeEnabled()
  })
})
