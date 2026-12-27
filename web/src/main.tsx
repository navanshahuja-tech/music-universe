import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { isSearchEngine } from './lib/crawler'

// Search engines keep the text page the server sent (index.html, artistPage.ts). Google
// reads only the first 2 MB of a file, so for it the 23 MB map never loads, and the app
// would replace that text with an error. It also saves the concert and preview lookups
// that every artist page opened by a robot would use up.
if (!isSearchEngine(navigator.userAgent)) {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
