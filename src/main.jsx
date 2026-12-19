import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { captureAcquisition } from './utils/acquisition.js'

// D'où vient le visiteur (première page, site d'origine, utm) : rangé à
// l'inscription dans les métadonnées du compte.
captureAcquisition()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
