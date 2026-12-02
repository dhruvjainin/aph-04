import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { SkpApp } from './SkpApp'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {location.pathname.replace(/\/+$/, '') === '/dmr' ? <SkpApp /> : <App />}
  </StrictMode>,
)
