import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// The app's stylesheet is linked in index.html, ahead of the shop theme's (lib/shop.ts)
// Light or dark mode, set before the first render
import './lib/theme'
// The theme bought in the shop, from this device, so it's there from the first frame (lib/shop.ts)
import { applySavedSkin } from './lib/shop'
applySavedSkin()
import App from './App.tsx'
import ErrorBoundary from './components/ErrorBoundary'
import { registerServiceWorker } from './lib/notifications'

// Shows push notifications (public/sw.js). It caches nothing, so the app still loads fresh every time.
registerServiceWorker()?.catch(console.error)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* Last resort, for a crash outside the pages (App.tsx has one around the pages that keeps the nav) */}
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
