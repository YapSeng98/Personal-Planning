/** The phone's on-screen keyboard (2026-11-29 — owner: "when I add new habit
    from phone, need to scroll down only can see"). iOS keeps position: fixed
    things on the layout viewport, so a sheet anchored to the bottom of the
    screen ends up under the keyboard. The visible area (visualViewport) is
    published as --vvt (its top) and --vvh (its height); sheets sit in it
    (layout.css), so they rise above the keyboard and shrink to fit.
    Touch devices only — on a computer the two viewports are the same. */
export function trackKeyboard(): void {
  const vv = window.visualViewport
  if (!vv || !window.matchMedia('(pointer: coarse)').matches) return
  const root = document.documentElement
  let raf = 0
  const set = () => {
    raf = 0
    root.style.setProperty('--vvt', `${Math.round(vv.offsetTop)}px`)
    root.style.setProperty('--vvh', `${Math.round(vv.height)}px`)
    root.toggleAttribute('data-kb', window.innerHeight - vv.height > 120)
  }
  const on = () => { if (!raf) raf = requestAnimationFrame(set) }
  vv.addEventListener('resize', on)
  vv.addEventListener('scroll', on)
  set()
}
