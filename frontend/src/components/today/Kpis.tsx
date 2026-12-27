// Today's day HUD (split out of pages/Today.tsx, Architect S8; Lumen
// 2026-12-24): Done today (tick ring), Focused, Streak and — on laptops —
// the last 7 days, in one panel, with the briefing as its AI line. Every
// figure is the Planner's own (today's list, its focus sessions, the streak
// from lib/streak.ts, the 7-day counts Today reads); nothing is sampled.
import { useEffect, useRef, useState } from 'react'
import { type Task } from '../../db/db'
import { type DayMark, type Streak } from '../../lib/streak'
import { type TFn } from '../../lib/i18n'
import { hm } from '../../lib/timer'
import Icon from '../Icon'
import { type Momentum } from './types'

/** Rule-based briefing (parameterized so it translates). */
export function briefingText(tasks: Task[], overdue: number, t: TFn): string {
  const open = tasks.filter((x) => x.state !== 'done' && x.state !== 'cancelled')
  const done = tasks.filter((x) => x.state === 'done')
  const left = overdue ? ' ' + t('brief.overdue', { n: overdue }) : ''
  if (tasks.length === 0) return overdue ? t('brief.onlyOverdue', { n: overdue }) : t('brief.cleanSlate')
  if (open.length === 0) return t('brief.allDone', { n: done.length }) + left
  const mit = open.find((x) => x.isMit)
  // the next block that hasn't ended yet (one moved over from an earlier day
  // may keep a time that's already gone)
  const nowHM = new Date().toTimeString().slice(0, 5)
  const next = open
    .filter((x) => x.timeBlockStart && (x.timeBlockEnd ?? x.timeBlockStart).slice(11, 16) > nowHM)
    .sort((a, b) => a.timeBlockStart!.localeCompare(b.timeBlockStart!))[0]
  const parts: string[] = []
  if (done.length > 0) parts.push(t('brief.momentum', { done: done.length, left: open.length }))
  else parts.push(t('brief.planned', { n: open.length }))
  if (mit) parts.push(t('brief.mit', { title: mit.title }))
  if (next?.timeBlockStart) parts.push(t('brief.next', { time: next.timeBlockStart.slice(11, 16) }))
  return parts.join(' ') + left
}

/** Types the briefing out a few characters at a time, like a terminal.
    Reduced-motion users get the full text at once. */
function Typewriter({ text, typeKey }: { text: string; typeKey: string }) {
  const [n, setN] = useState(0)
  // the briefing last typed out: a NEW one (the page opening, the AI's
  // arriving) types itself; the same one with updated words (a task ticked)
  // just changes — retyping it on every tick was most of a tick's work
  const typed = useRef<string | null>(null)
  useEffect(() => {
    if (typed.current === typeKey || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      typed.current = typeKey
      setN(Number.MAX_SAFE_INTEGER)
      return
    }
    typed.current = typeKey
    setN(0)
    const step = Math.max(1, Math.ceil(text.length / 90))
    const id = window.setInterval(() => {
      setN((c) => {
        if (c + step >= text.length) { window.clearInterval(id); return Number.MAX_SAFE_INTEGER }
        return c + step
      })
    }, 18)
    return () => window.clearInterval(id)
  }, [text, typeKey])
  const typing = n < text.length
  return (
    <>
      <span className="sr-only">{text}</span>
      {/* the whole text, unseen, holds the box at its final size, so the
          page doesn't move as the words appear (Back keeps its place) */}
      <span className="tw-box" aria-hidden>
        <span className="tw-ghost">{text}</span>
        <span className="tw-typed">{text.slice(0, n)}<span className={`tw-caret ${typing ? 'on' : ''}`} /></span>
      </span>
    </>
  )
}

export default function Kpis({ done, total, focusedMin, streak, streakTip, marks, mom, brief, t }: {
  done: number; total: number; focusedMin: number
  streak: Streak | null; streakTip: string
  /** the last 7 days' marks, oldest first, today last */
  marks: DayMark[]
  mom: Momentum
  /** the briefing line: its text, the key that decides when it types itself out, AI or rules, and its refresh */
  brief: { text: string; typeKey: string; ai: boolean; canRefresh: boolean; loading: boolean; onRefresh: () => void }
  t: TFn
}) {
  const pct = total ? Math.round((done / total) * 100) : 0
  const delta = mom.weekDone - mom.prevDone
  const peak = Math.max(1, ...mom.series)
  return (
    <section className="card panel hud-panel" aria-label={t('today.overview')}>
      <div className="hud">
        <div className="cell c-done">
          <div className="ring ring--glow fill" style={{ ['--p' as string]: pct, ['--size' as string]: '64px', ['--th' as string]: '6px' }}
            role="img" aria-label={t('today.doneOf', { done, n: total })}>
            <b className="num">{done}/{total}</b>
          </div>
          <div className="cell-txt">
            <div className="lbl">{t('kpi.doneToday')}</div>
            <div className="v num">{pct}<small>%</small></div>
          </div>
        </div>
        <div className="cell c-focus">
          <div className="lbl">{t('kpi.focusedLbl')}</div>
          <div className="v num">{hm(focusedMin / 60)}</div>
          <div className="meta">{t('kpi.today')}</div>
        </div>
        <div className={`cell c-streak ${streak?.atRisk ? 'risk' : ''}`} role="img" title={streakTip}
          aria-label={streak ? `${t('streak.aria', { n: streak.current, best: streak.best })} ${streakTip}` : t('kpi.streak')}>
          <div className="lbl">{t('kpi.streak')}</div>
          <div className="v num">{streak ? streak.current : '–'}<small>{t(streak?.current === 1 ? 'kpi.day' : 'kpi.days')}</small></div>
          <div className="meta num">
            {/* (still reading the past days: an empty line, not the "start a streak" hint) */}
            {/* short, so the cell stays one line on a phone; the full tip is the cell's title */}
            {!streak ? '\u00a0' : streak.current === 0 ? t('kpi.notStarted')
              : streak.atRisk ? <><span className="st-mark" aria-hidden>▲</span> {t('streak.risk')}</>
                : <><Icon name="flame" size={13} strokeWidth={2.2} className="ic-in st-flame" /> {t('kpi.bestN', { n: streak.best })}</>}
          </div>
          <div className="days" aria-hidden>
            {marks.map((m, i) => <i key={i} className={`${m} ${i === marks.length - 1 ? 'today' : ''}`} />)}
          </div>
        </div>
        <div className="cell wk c-week">
          <div className="lbl">{t('kpi.week')}</div>
          <div className="v num">{mom.weekDone}<small>{t('kpi.doneWord')}</small></div>
          <div className={`meta num ${delta > 0 ? 'up' : delta < 0 ? 'down' : ''}`}>
            {delta > 0 ? <><b aria-hidden>▲</b> {t('kpi.up', { n: delta })}</> : delta < 0 ? <><b aria-hidden>▼</b> {t('kpi.down', { n: -delta })}</> : t('kpi.same')}
          </div>
          <div className="spark" aria-hidden>
            {mom.series.map((n, i) => <i key={i} className={i === mom.series.length - 1 ? 'cur' : n ? 'on' : ''} style={{ ['--h' as string]: Math.max(8, (n / peak) * 100) }} />)}
          </div>
        </div>
      </div>
      <div className="hud-ai hero-brief">
        <div className="ai-top bl">
          <span className="ai-mark" aria-hidden>✦</span>
          <span className="lbl lbl--accent">{brief.ai ? t('today.aiBriefing') : t('today.briefing')}</span>
          {brief.canRefresh && (
            <button className="brief-refresh" onClick={brief.onRefresh} disabled={brief.loading} aria-label={t('today.refresh')} title={t('today.refresh')}>
              {brief.loading ? '…' : <Icon name="reload" size={14} strokeWidth={2.1} />}
            </button>
          )}
        </div>
        <p className="bt"><Typewriter text={brief.text} typeKey={brief.typeKey} /></p>
      </div>
    </section>
  )
}
