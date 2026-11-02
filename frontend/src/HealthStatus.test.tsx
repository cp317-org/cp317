import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { HealthStatus } from './HealthStatus'
import { StrictMode } from 'react'

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('API health status', () => {
  it('checks once on mount, never polls, and allows a voluntary recheck', async () => {
    vi.useFakeTimers()
    const request = vi.fn(async () => response({ status: 'ok', database: 'ok' }))
    vi.stubGlobal('fetch', request)
    const { rerender } = render(<StrictMode><HealthStatus /></StrictMode>)
    await act(() => vi.advanceTimersByTimeAsync(0))
    rerender(<StrictMode><HealthStatus /></StrictMode>)
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(request).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('retries an offline API and confirms both API and database readiness', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(response({}, 503))
      .mockResolvedValueOnce(response({ status: 'ok', database: 'ok' }))
    vi.stubGlobal('fetch', request)
    render(<HealthStatus />)
    expect(screen.getByRole('status')).toHaveTextContent('Checking connection')
    fireEvent.click(await screen.findByRole('button', { name: 'Retry connection' }))
    expect(await screen.findByText('Connected')).toBeInTheDocument()
    expect(request).toHaveBeenLastCalledWith('/api/health/', {
      signal: expect.any(AbortSignal), credentials: 'include',
    })
    expect(screen.queryByRole('button', { name: 'Retry connection' })).not.toBeInTheDocument()
  })

  it('does not report readiness when the database result is missing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ status: 'ok' })))
    render(<HealthStatus />)
    expect(await screen.findByText('Connection unavailable')).toBeInTheDocument()
  })

  it('aborts a stalled request after five seconds and offers retry', async () => {
    vi.useFakeTimers()
    const request = vi.fn((_url: string, options: RequestInit) => new Promise((_resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    }))
    vi.stubGlobal('fetch', request)
    render(<HealthStatus />)
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(screen.getByRole('status')).toHaveTextContent('Connection unavailable')
    expect(screen.getByRole('button', { name: 'Retry connection' })).toBeEnabled()
    const [, options] = request.mock.calls[0] as unknown as [string, RequestInit]
    expect(options.signal?.aborted).toBe(true)
  })
})
