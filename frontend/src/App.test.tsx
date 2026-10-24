import { StrictMode } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import App from './App'

function healthResponse(body: unknown = { status: 'ok', database: 'ok' }, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('development connection', () => {
  it('shows a pending check before services respond', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    render(<App />)
    expect(screen.getByRole('status')).toHaveTextContent('Checking services')
    expect(screen.getByRole('button', { name: /check connection/i })).toBeDisabled()
    expect(screen.getByText(/features are not implemented yet/i)).toBeInTheDocument()
  })

  it('confirms both the API and database through the relative API URL', async () => {
    const request = vi.fn().mockResolvedValue(healthResponse())
    vi.stubGlobal('fetch', request)
    render(<App />)
    expect(await screen.findByText('Ready for development')).toBeInTheDocument()
    expect(request).toHaveBeenCalledWith('/api/health/', { signal: expect.any(AbortSignal) })
    expect(screen.getByRole('status')).toHaveTextContent('PostgreSQL database are connected')
  })

  it.each([
    ['an unavailable backend', () => Promise.resolve(healthResponse({}, 503))],
    ['a network failure', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['an invalid health response', () => Promise.resolve(healthResponse({ status: 'ok' }))],
  ])('shows a recovery action for %s', async (_label, respond) => {
    vi.stubGlobal('fetch', vi.fn(respond))
    render(<App />)
    expect(await screen.findByText('Services unavailable')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /retry connection/i })).toBeEnabled()
  })

  it('retries a failed check and recovers when services are ready', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(healthResponse({}, 503))
      .mockResolvedValueOnce(healthResponse())
    vi.stubGlobal('fetch', request)
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: /retry connection/i }))
    expect(await screen.findByText('Ready for development')).toBeInTheDocument()
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('times out a stalled check instead of leaving the page connecting forever', async () => {
    vi.useFakeTimers()
    const request = vi.fn(() => new Promise(() => {}))
    vi.stubGlobal('fetch', request)
    render(<App />)
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(screen.getByText('Services unavailable')).toBeInTheDocument()
    const [, options] = request.mock.calls[0] as unknown as [string, RequestInit]
    expect(options.signal?.aborted).toBe(true)
  })

  it('cancels stale checks when StrictMode re-runs the effect and on unmount', async () => {
    const request = vi.fn().mockImplementation(() => Promise.resolve(healthResponse()))
    vi.stubGlobal('fetch', request)
    const { unmount } = render(<StrictMode><App /></StrictMode>)
    await waitFor(() => expect(screen.getByText('Ready for development')).toBeInTheDocument())
    expect(request).toHaveBeenCalledTimes(2)
    expect(request.mock.calls[0][1].signal.aborted).toBe(true)
    expect(request.mock.calls[1][1].signal.aborted).toBe(false)
    unmount()
    expect(request.mock.calls[1][1].signal.aborted).toBe(true)
  })
})
