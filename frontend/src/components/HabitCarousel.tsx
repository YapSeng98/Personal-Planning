import { useEffect, useRef, useState, type PointerEvent as RPointerEvent, type KeyboardEvent as RKeyboardEvent } from 'react'
import { cleanEmoji, type Habit } from '../db/db'
import { useLang } from '../lib/i18n'
import Icon from './Icon'

export interface CarouselHabit extends Habit {
  doneToday: number
  streak: number
  /** last 7 days, oldest → today: did the day reach the target? */
  week: boolean[]
}

const R = 46
const C = 2 * Math.PI * R

/** Today's habits as cards you swipe through (2026-11-29, the owner's ask:
    "move to right to show right habit, move to left shows left habit"): one
    big in the middle, the ones before and after it at the sides, turned back
    in 3D; it goes round in a loop. Drag / swipe (a flick moves one), the
    arrows (on hover), ← →, a trackpad's sideways swipe, the dots. Tap the
    middle ring to log (the same tick as before), a side card to bring it to
    the middle, the name to open the habit's page. Transforms only. */
export default function HabitCarousel({ habits, onTick, onOpen, onAdd, best, onBest }: {
  habits: CarouselHabit[]
  onTick: (h: CarouselHabit) => void
  onOpen: (h: CarouselHabit) => void
  onAdd: () => void
  /** the best habit streak (it was the Overview's card), one tap to that habit */
  best?: { name: string; emoji: string; n: number }
  onBest?: () => void
}) {
  const { t } = useLang()
  const n = habits.length
  const loop = n > 2
  const [idx, setIdx] = useState(0)
  const [drag, setDrag] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [pop, setPop] = useState<string | null>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(320)
  // open on the first habit not done yet — once, when they first arrive
  const placed = useRef(false)
  useEffect(() => {
    if (placed.current || !n) return
    placed.current = true
    const i = habits.findIndex((h) => h.doneToday < h.targetPerDay)
    setIdx(i < 0 ? 0 : i)
  }, [habits, n])
  useEffect(() => { if (idx > n - 1) setIdx(Math.max(0, n - 1)) }, [n, idx])
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [n])
  const step = Math.min(124, w * 0.33)
  // a drag counts in cards a little wider than the spacing, so an ordinary
  // swipe on a narrow screen moves one habit, not two
  const unit = step * 1.25
  const go = (i: number) => { setDrag(0); setIdx(loop ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i))) }

  // the pointer: a drag once it moves 6px (then it's captured); a quick flick moves one
  const g = useRef<{ x: number; t: number; moved: boolean; id: number } | null>(null)
  const swallowClick = useRef(false)
  const down = (e: RPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.hcx-arrow')) return
    g.current = { x: e.clientX, t: performance.now(), moved: false, id: e.pointerId }
  }
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    const s = g.current
    if (!s) return
    const dx = e.clientX - s.x
    if (!s.moved) {
      if (Math.abs(dx) < 6) return
      s.moved = true
      setDragging(true)
      try { stage.current?.setPointerCapture(s.id) } catch { /* the pointer is gone */ }
    }
    let d = dx / unit
    if (!loop && ((idx === 0 && d > 0) || (idx === n - 1 && d < 0))) d *= 0.35
    setDrag(d)
  }
  const up = (e: RPointerEvent<HTMLDivElement>) => {
    const s = g.current
    g.current = null
    if (!s || !s.moved) return
    setDragging(false)
    swallowClick.current = true
    window.setTimeout(() => { swallowClick.current = false }, 60)
    const dx = e.clientX - s.x
    const v = dx / Math.max(1, performance.now() - s.t)
    const cards = Math.round(dx / unit)
    let to = idx - cards
    if (cards === 0 && (Math.abs(v) > 0.45 || Math.abs(dx) > unit * 0.3)) to = idx - Math.sign(dx)
    go(to)
  }
  // a trackpad's sideways swipe: one habit per gesture
  const wheelAt = useRef(0)
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const on = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) < Math.abs(e.deltaY) || Math.abs(e.deltaX) < 12) return
      e.preventDefault()
      const now = Date.now()
      if (now - wheelAt.current < 380) return
      wheelAt.current = now
      setIdx((i) => (loop ? (((i + Math.sign(e.deltaX)) % n) + n) % n : Math.max(0, Math.min(n - 1, i + Math.sign(e.deltaX)))))
    }
    el.addEventListener('wheel', on, { passive: false })
    return () => el.removeEventListener('wheel', on)
  }, [n, loop])
  const key = (e: RKeyboardEvent) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(idx - 1) }
    if (e.key === 'ArrowRight') { e.preventDefault(); go(idx + 1) }
  }

  const doneN = habits.filter((h) => h.doneToday >= h.targetPerDay).length
  return (
    <section className="card hcx" aria-label={t('today.habits')}>
      <div className="hcx-h">
        <b>{t('today.habits')}</b>
        {n > 0 && <span className="hcx-sub num">{t('hab.doneToday', { done: doneN, n })}</span>}
        {best && best.n > 0 && (
          <button type="button" className="hx-best num" onClick={onBest} title={t('hab.best', { name: best.name, n: best.n })} aria-label={t('hab.best', { name: best.name, n: best.n })}>
            <Icon name="flame" size={13} strokeWidth={2.3} className="hx-best-f" />
            <span className="hx-best-e" aria-hidden>{best.emoji}</span><span className="hx-best-n">{best.name}</span>
            <b>{best.n}</b>
          </button>
        )}
        <button type="button" className="hcx-add" onClick={onAdd} aria-label={t('today.newHabit')} title={t('today.newHabit')}><Icon name="plus" size={15} strokeWidth={2.4} /></button>
      </div>
      {n === 0 ? (
        <button type="button" className="hcx-empty" onClick={onAdd}>
          <span className="hcx-empty-plus"><Icon name="plus" size={20} strokeWidth={2.2} /></span>
          {t('today.addFirstHabit')}
        </button>
      ) : (
        <>
          <div
            ref={stage}
            className={`hcx-stage ${dragging ? 'dragging' : ''}`}
            tabIndex={0}
            role="region"
            aria-roledescription="carousel"
            aria-label={t('hab.carousel')}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            onKeyDown={key}
            onClickCapture={(e) => { if (swallowClick.current) { e.stopPropagation(); e.preventDefault() } }}
          >
            {habits.map((h, i) => {
              let k = i - idx + drag
              if (loop) { k = ((k % n) + n) % n; if (k > n / 2) k -= n }
              const a = Math.abs(k)
              const center = a < 0.5
              const far = a > 1.5
              const done = h.doneToday >= h.targetPerDay
              const p = Math.min(1, h.doneToday / h.targetPerDay)
              return (
                <div
                  key={h.id}
                  className={`hcx-card ${center ? 'center' : ''} ${done ? 'done' : ''} ${pop === h.id ? 'pop' : ''}`}
                  role="group"
                  aria-roledescription="slide"
                  aria-label={t('hab.of', { i: i + 1, n, name: h.name })}
                  aria-hidden={!center}
                  style={{
                    transform: `translate(-50%, -50%) translateX(${k * step}px) translateZ(${-a * 56}px) rotateY(${Math.max(-1, Math.min(1, k)) * -30}deg) scale(${1 - Math.min(a, 2.2) * 0.18})`,
                    opacity: a > 2.4 ? 0 : 1 - a * 0.34,
                    zIndex: 100 - Math.round(a * 10),
                    pointerEvents: a > 1.5 ? 'none' : undefined,
                    transition: dragging ? 'none' : undefined,
                  }}
                  onClick={() => { if (!center) go(i) }}
                >
                  {far ? (
                    // the faint outer cards are pictures, not controls (they run off the edge)
                    <span className="hcx-ring" aria-hidden>
                      <svg viewBox="0 0 104 104" aria-hidden>
                        <circle className="tr" cx="52" cy="52" r={R} />
                        <circle className="pr" cx="52" cy="52" r={R} style={{ strokeDasharray: `${C * p} ${C}`, opacity: p > 0 ? 1 : 0 }} />
                      </svg>
                      <span className="em">{cleanEmoji(h.emoji, h.name)}</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="hcx-ring"
                      tabIndex={center ? 0 : -1}
                      aria-label={t('hab.log', { name: h.name, n: h.doneToday, t: h.targetPerDay })}
                      onClick={(e) => {
                        if (!center) return
                        e.stopPropagation()
                        onTick(h)
                        setPop(null)
                        window.requestAnimationFrame(() => setPop(h.id))
                      }}
                    >
                      <svg viewBox="0 0 104 104" aria-hidden>
                        <circle className="tr" cx="52" cy="52" r={R} />
                        <circle className="pr" cx="52" cy="52" r={R} style={{ strokeDasharray: `${C * p} ${C}`, opacity: p > 0 ? 1 : 0 }} />
                      </svg>
                      <span className="em">{cleanEmoji(h.emoji, h.name)}</span>
                      <span className="pl" aria-hidden>+1</span>
                    </button>
                  )}
                  {far ? <span className="hcx-name">{h.name}</span> : (
                    <button type="button" className="hcx-name" tabIndex={center ? 0 : -1} onClick={(e) => { if (!center) return; e.stopPropagation(); onOpen(h) }} title={t('habit.viewDetail')}>
                      {h.name}
                    </button>
                  )}
                  <div className="hcx-count num">
                    {done ? <><b>{t('hab.done')}</b> · {h.doneToday}/{h.targetPerDay}</> : <><b>{h.doneToday}</b> / {h.targetPerDay}</>}
                  </div>
                  <div className="hcx-meta">
                    <span className="hcx-streak num"><Icon name="flame" size={11} strokeWidth={2.3} />{h.streak}</span>
                    <span className="hcx-week" role="img" aria-label={t('habit.week7', { n: h.week.filter(Boolean).length })}>
                      {h.week.map((on, d) => <i key={d} className={`${on ? 'on' : ''} ${d === 6 ? 'today' : ''}`} />)}
                    </span>
                  </div>
                </div>
              )
            })}
            {n > 1 && (
              <>
                <button type="button" className="hcx-arrow l" onClick={() => go(idx - 1)} aria-label={t('hab.prev')} disabled={!loop && idx === 0}><Icon name="chevronLeft" size={16} strokeWidth={2.4} /></button>
                <button type="button" className="hcx-arrow r" onClick={() => go(idx + 1)} aria-label={t('hab.next')} disabled={!loop && idx === n - 1}><Icon name="chevronRight" size={16} strokeWidth={2.4} /></button>
              </>
            )}
          </div>
          {n > 1 && (
            <div className="hcx-dots">
              {habits.map((h, i) => (
                <button key={h.id} type="button"
                  className={`hcx-dot ${i === idx ? 'on' : ''} ${h.doneToday >= h.targetPerDay ? 'ok' : h.doneToday > 0 ? 'part' : ''}`}
                  aria-label={h.name} aria-current={i === idx} onClick={() => go(i)} />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}
