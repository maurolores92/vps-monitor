import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/roboto/400.css'
import '@fontsource/roboto/500.css'
import '@fontsource/roboto/700.css'
import './styles/telemetry.css'
import App from './App'

// Registro del Service Worker para PWA (permite descargar e instalar la app sin barra de URL en Chrome)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        if (reg.installing) {
          console.log('[NOC-PWA] Service Worker installing...');
        } else if (reg.active) {
          console.log('[NOC-PWA] Service Worker active & ready.');
        }
      })
      .catch((err) => {
        console.warn('[NOC-PWA] Service Worker registration failed:', err);
      });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
