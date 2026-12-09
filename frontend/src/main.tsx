import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter/index.css'
import './styles/tokens.css'
import './styles/app.css'
import './styles/glass.css'
import '@fontsource-variable/sora/index.css'
import './styles/cosmic.css'
import './styles/nebula.css'
import './styles/lunar.css'
import './styles/galaxy.css'
import './styles/pro.css'
import './styles/sky.css'
// after sky.css: it reshapes the sky's own scenes in 3D
import './styles/depth3d.css'
import './styles/vision.css' // after every look: the app in one floating window (Vision)
import './styles/layout.css' // the pro layout (Vision Pro + Executive): menu, top bar, Today/Plan/Stats
import './styles/ai.css' // AI proposals: compact card, ghost preview, checklist sheet, suggestion chip
import './styles/readable.css' // easier to read and tap (P-009): greys, 12px floor, colour jobs, 44px taps on touch — docs/design-guide.md
import './styles/focus.css'
import App from './App.tsx'
import { applyTheme } from './lib/theme'
import { applyBg } from './lib/bg'
import { startGlassLight } from './lib/glassLight'
import { startUpdates } from './lib/pwaUpdate'
import { trackKeyboard } from './lib/keyboard'

// iPhone / iPad Safari zooms into any text box under 16px when it's tapped,
// and the page then no longer fits the screen. maximum-scale=1 stops that
// zoom; iOS still lets you pinch-zoom. (Android doesn't zoom on a tap — and
// there maximum-scale would stop pinch-zoom too, so it's iOS only.)
if (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
  const vp = document.querySelector('meta[name="viewport"]')
  if (vp && !/maximum-scale/.test(vp.getAttribute('content') ?? '')) vp.setAttribute('content', `${vp.getAttribute('content')}, maximum-scale=1`)
}

applyTheme() // before first paint, so the saved theme doesn't flash
applyBg()
startUpdates()
startGlassLight()
trackKeyboard() // phones: sheets sit above the on-screen keyboard

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
