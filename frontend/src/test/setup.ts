import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// Node 25's built-in storage can shadow jsdom's browser storage in Vitest.
const { jsdom } = globalThis as unknown as { jsdom: { window: { localStorage: Storage } } }
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: jsdom.window.localStorage })

// jsdom does not implement the native dialog lifecycle.
HTMLDialogElement.prototype.close = function () { this.open = false }

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
