import './boot' // first: the update check starts before any other module runs (Architect M2)
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Lumen (2026-12-24, the owner's pick): the shared Lumen tokens and fonts
// (local files, no font host), the shared components in a low cascade layer,
// the Planner's own component styles, then the Lumen look for them last.
import './styles/lumen-layer.css'
import './styles/lumen/tokens.css'
import './styles/tokens.css'
import './styles/app.css'
import './styles/layout.css' // page structure: tasks, schedule, habits, Plan, Goals, Stats
import './styles/ai.css' // AI proposals: compact card, ghost preview, checklist sheet, suggestion chip
import './styles/readable.css' // easier to read and tap (P-009): 12px floor, 44px taps on touch — docs/design-guide.md
import './styles/focus.css'
import './styles/lumen-planner.css' // the Lumen look for every Planner screen (last)
import App from './App.tsx'
import { applyTheme } from './lib/theme'
import { startLumenLight } from './lib/lumenLight'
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
startLumenLight() // the light that follows the pointer on panels
trackKeyboard() // phones: sheets sit above the on-screen keyboard

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
