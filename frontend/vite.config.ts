import react from '@vitejs/plugin-react'
import type { Connect } from 'vite'
import { defineConfig } from 'vitest/config'

const backend = process.env.API_PROXY_TARGET || 'http://127.0.0.1:8000'

// OpenAI returns to the literal loopback callback registered by this installation.
// Serve the minimal callback document before SPA routing and omit the query from access logs.
const localCallback: Connect.NextHandleFunction = (req, res, next) => {
  if (req.method === 'GET' && req.url?.split('?', 1)[0] === '/auth/callback') {
    req.url = '/auth/openai/callback.html'
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
  }
  next()
}

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'local-studyspace-auth-callback',
      configureServer(server) { server.middlewares.use(localCallback) },
      configurePreviewServer(server) { server.middlewares.use(localCallback) },
    },
  ],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: backend },
      '/admin': { target: backend },
      '/static': { target: backend },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    clearMocks: true,
    restoreMocks: true,
  },
})
