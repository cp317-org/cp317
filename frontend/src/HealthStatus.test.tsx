import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { HealthStatus } from './HealthStatus'

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('API health status', () => {
  it('retries an offline API and confirms both API and database readiness', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(response({}, 503))
      .mockResolvedValueOnce(response({ status: 'ok', database: 'ok' }))
    vi.stubGlobal('fetch', request)
    render(<HealthStatus />)
    expect(screen.getByRole('status')).toHaveTextContent('Checking API')
    fireEvent.click(await screen.findByRole('button', { name: 'Retry connection' }))
    expect(await screen.findByText('API + database online')).toBeInTheDocument()
    expect(request).toHaveBeenLastCalledWith('/api/health/', {
      signal: expect.any(AbortSignal), credentials: 'include',
    })
    expect(screen.queryByRole('button', { name: 'Retry connection' })).not.toBeInTheDocument()
  })

  it('does not report readiness when the database result is missing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ status: 'ok' })))
    render(<HealthStatus />)
    expect(await screen.findByText('API unavailable')).toBeInTheDocument()
  })

  it('aborts a stalled request after five seconds and offers retry', async () => {
    vi.useFakeTimers()
    const request = vi.fn(() => new Promise(() => {}))
    vi.stubGlobal('fetch', request)
    render(<HealthStatus />)
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(screen.getByRole('status')).toHaveTextContent('API unavailable')
    expect(screen.getByRole('button', { name: 'Retry connection' })).toBeEnabled()
    const [, options] = request.mock.calls[0] as unknown as [string, RequestInit]
    expect(options.signal?.aborted).toBe(true)
  })
})
