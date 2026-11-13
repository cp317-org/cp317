import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { ApiKeysForum } from './shared/api/apiKeys'
import './shared/styles/collaboration.css'
import './shared/styles/theme.css'
import './shared/styles/styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {window.location.pathname === '/keys' ? <ApiKeysForum /> : <App />}
  </StrictMode>,
)