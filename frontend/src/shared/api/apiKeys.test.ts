import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import {
  ApiKeysForum,
  createUserApiKey,
  deleteUserApiKey,
  listUserApiKeys,
} from './apiKeys'

const RECORD = { id: 'abc', created_at: '2026-01-01T00:00:00Z' }

function setCsrf(token: string) {
  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get: () => `csrftoken=${token}`,
  })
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
  })

  it('URL-encodes the id', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(204))
    globalThis.fetch = fetchMock

    await deleteUserApiKey('a/b c')

    const [url] = fetchMock.mock.calls[0] as [string]
    expect(url).toBe('/api/keys/a%2Fb%20c/')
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

  it('toggles password visibility', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse(200, []))

    render(createElement(ApiKeysForum))
    const input = screen.getByLabelText('API key') as HTMLInputElement
    expect(input.type).toBe('password')

    fireEvent.click(screen.getByRole('button', { name: /show/i }))
    expect(input.type).toBe('text')

    fireEvent.click(screen.getByRole('button', { name: /hide/i }))
    expect(input.type).toBe('password')
  })

  it('deletes a key and refreshes', async () => {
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
})