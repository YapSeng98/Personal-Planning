// Lumen's light (styles/lumen/lumen.js, ported): with a mouse, the panel
// under the pointer brightens its rim and fills with a soft Ion glow; on a
// touch screen a short light shows where the finger lands. One panel at a
// time, updated only on pointer events (no loop); off with reduced motion.

const PANELS = '.panel, .card'

export function startLumenLight(): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const place = (el: HTMLElement, e: PointerEvent) => {
    const r = el.getBoundingClientRect()
    el.style.setProperty('--mx', `${Math.round(e.clientX - r.left)}px`)
    el.style.setProperty('--my', `${Math.round(e.clientY - r.top)}px`)
  }
  const panelOf = (e: Event) => (e.target as Element | null)?.closest?.(PANELS) as HTMLElement | null
  if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    let lit: HTMLElement | null = null
    let frame = 0
    let last: PointerEvent | null = null
    const paint = () => {
      frame = 0
      if (!last) return
      const el = panelOf(last)
      if (el !== lit) { lit?.classList.remove('is-lit'); lit = el }
      if (lit) { place(lit, last); lit.classList.add('is-lit') }
    }
    document.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return
      last = e
      if (!frame) frame = requestAnimationFrame(paint)
    }, { passive: true })
    document.documentElement.addEventListener('pointerleave', () => { lit?.classList.remove('is-lit'); lit = null })
    return
  }
  document.addEventListener('pointerdown', (e) => {
    const el = panelOf(e)
    if (!el) return
    place(el, e)
    el.classList.add('is-lit')
    window.setTimeout(() => el.classList.remove('is-lit'), 420)
  }, { passive: true })
}
