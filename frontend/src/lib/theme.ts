// Theme: 'system' follows the device; 'light'/'dark' pin it. Lumen's tokens
// (styles/lumen/tokens.css) are dark by default and light under
// [data-theme='light'], so data-theme always carries the theme in use —
// 'system' resolves it from the device, and follows it when it changes.

export type Theme = 'system' | 'light' | 'dark'

const KEY = 'planner_theme'

// Once per device (CEO, 2026-12-25): the looks before Lumen (lib/bg.ts) were
// dark whatever the theme, except the ones that followed it (Liquid, None and
// the soft glows). Someone who had a dark one (Nebula, every device's default
// since 17 Nov; Galaxy, Moon, Cosmic, Graphite, Ops) and never chose a theme
// keeps Dark. A theme someone chose stays; new people get System. index.html's
// first-paint script reads the same rule (keep the two in step).
const STEP = 'planner_theme_v2'
const FOLLOWED_THEME = ['liquid', 'none', 'sunrise', 'aurora', 'dusk', 'ember', 'bloom']
export function keepOldDark(): void {
  try {
    if (localStorage.getItem(STEP)) return
    localStorage.setItem(STEP, '1')
    if (localStorage.getItem(KEY)) return
    const bg = localStorage.getItem('planner_bg')
    const used = bg !== null || localStorage.getItem('planner_bg_v3') !== null || localStorage.getItem('planner_bg_v4') !== null
    if (used && !FOLLOWED_THEME.includes(bg ?? '')) localStorage.setItem(KEY, 'dark')
  } catch { /* storage blocked: System for this visit */ }
}
keepOldDark()

export function getTheme(): Theme {
  const t = localStorage.getItem(KEY)
  return t === 'light' || t === 'dark' ? t : 'system'
}

// the installed app's title bar / the phone's status bar: Lumen's page colour
const BAR = { light: '#E8EDF4', dark: '#05080F' }

export function applyTheme(t: Theme = getTheme()) {
  const root = document.documentElement
  const dark = t === 'dark' || (t === 'system' && !window.matchMedia('(prefers-color-scheme: light)').matches)
  root.setAttribute('data-theme', dark ? 'dark' : 'light')
  let meta = document.querySelector('meta[name="theme-color"]')
  if (!meta) { meta = document.createElement('meta'); meta.setAttribute('name', 'theme-color'); document.head.appendChild(meta) }
  meta.setAttribute('content', dark ? BAR.dark : BAR.light)
}

// following the system: the theme and the bar change when the device's do
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (getTheme() === 'system') applyTheme('system') })

// a choice made anywhere (Settings, the top bar's light/dark button) reaches every screen showing it
const CHANGED = 'planner-theme'
export function setTheme(t: Theme) {
  localStorage.setItem(KEY, t)
  applyTheme(t)
  window.dispatchEvent(new Event(CHANGED))
}
export function onThemeChange(cb: () => void): () => void {
  window.addEventListener(CHANGED, cb)
  return () => window.removeEventListener(CHANGED, cb)
}
