import { type Task, type Project } from '../db/db'
import { projectColorVar } from '../lib/projectColors'
import { hm } from '../lib/timer'
import { useLang } from '../lib/i18n'
import { useState } from 'react'
import { aiEnabled } from '../lib/ai'
import { useToday } from '../lib/today'
import { usePlan, startPlan, acceptGhost, acceptAll, dismissPlan } from '../lib/planDay'
import { hhmm, isOpen } from '../lib/command'

/** How the schedule colours its blocks (2026-12-01 — the owner: "make it can
    change color, so can differentiate": three tasks of one project were three
    identical green blocks). Each = a colour per block in time order, so
    neighbours always differ; priority = the task list's stripes; project =
    the project's colour. Per device. */
export type SchedColor = 'each' | 'priority' | 'project'
const KEY = 'planner_sched_color'
export function useSchedColor(): [SchedColor, (c: SchedColor) => void] {
  const read = (): SchedColor => { const v = localStorage.getItem(KEY); return v === 'priority' || v === 'project' ? v : 'each' }
  const [c, setC] = useState<SchedColor>(read)
  return [c, (v) => { localStorage.setItem(KEY, v); setC(v) }]
}
/** distinct, readable on dark and light glass; neighbours far apart on the wheel */
const EACH = ['#7C83FF', '#2EC4B6', '#FF9F43', '#FF6FA8', '#5CC8FF', '#B07CFF', '#9BD65A', '#FF7A59']
const byPriority = (p: number) => (p <= 2 ? 'var(--accent)' : p === 3 ? 'var(--amber)' : 'var(--ok)')

export function SchedColorPick({ value, onChange }: { value: SchedColor; onChange: (c: SchedColor) => void }) {
  const { t } = useLang()
  return (
    <div className="view-seg sched-color" role="radiogroup" aria-label={t('sched.colorBy')} title={t('sched.colorBy')}>
      {(['each', 'priority', 'project'] as const).map((v) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
          <i className={`sc-dot ${v}`} aria-hidden />{t(`sched.c.${v}`)}
        </button>
      ))}
    </div>
  )
}

/** Hours as a number (9.5 = 09:30) from a task's "YYYY-MM-DDTHH:MM". */
const hours = (s: string) => Number(s.slice(11, 13)) + Number(s.slice(14, 16)) / 60
const pad = (n: number) => String(n).padStart(2, '0')

interface Block { task: Task; s: number; e: number; col: number; cols: number }

/** Side by side where blocks overlap: each block takes the first free column
    of its cluster, and the cluster shares the width. */
function layout(tasks: Task[]): Block[] {
  const list = tasks
    .filter((x) => x.timeBlockStart && x.state !== 'cancelled')
    .map((task) => {
      const s = hours(task.timeBlockStart!)
      const e0 = task.timeBlockEnd ? hours(task.timeBlockEnd) : s + 0.5
      return { task, s, e: Math.max(e0, s + 0.25), col: 0, cols: 1 }
    })
    .sort((a, b) => a.s - b.s || b.e - a.e)
  let cluster: Block[] = []
  let end = -1
  const close = () => { const n = Math.max(1, ...cluster.map((b) => b.col + 1)); cluster.forEach((b) => { b.cols = n }) }
  for (const b of list) {
    if (b.s >= end) { close(); cluster = []; end = -1 }
    const used = new Set(cluster.filter((x) => x.e > b.s).map((x) => x.col))
    let c = 0
    while (used.has(c)) c++
    b.col = c
    cluster.push(b)
    end = Math.max(end, b.e)
  }
  close()
  return list
}

/** Today's time blocks on an hour grid, with a line at the time now. A block
    opens its task. */
export default function DaySchedule({ tasks, now, projects, onOpen, color = 'each' }: {
  tasks: Task[]
  color?: SchedColor
  /** minutes since midnight, updated by the page */
  now: number
  projects: Record<string, Project>
  onOpen: (task: Task) => void
}) {
  const { t } = useLang()
  const today = useToday()
  // Plan my day's proposals (lib/planDay.ts): drawn as ghosts where they'd go
  const plan = usePlan()
  const planOn = plan.day === today && plan.status !== 'idle'
  const ghosts = planOn ? plan.ghosts.filter((g) => tasks.some((x) => x.id === g.taskId && isOpen(x) && !x.timeBlockStart)) : []
  const ghostIds = new Set(ghosts.map((g) => g.taskId))
  const blocks = layout([
    ...tasks.filter((x) => !ghostIds.has(x.id)),
    ...ghosts.map((g) => ({ ...tasks.find((x) => x.id === g.taskId)!, timeBlockStart: `${today}T${hhmm(g.start)}`, timeBlockEnd: `${today}T${hhmm(g.end)}` })),
  ])
  const planBtn = aiEnabled() && tasks.some((x) => isOpen(x) && !x.timeBlockStart) && (
    <button type="button" className="ai-suggest sched-plan" disabled={plan.status === 'thinking' && planOn} onClick={() => startPlan('day', t)}>
      {t('ai.plan')}
    </button>
  )
  const strip = planOn && (
    <div className="ask-answer ai-card compact" role="status" aria-live="polite">
      <span className="ask-who" aria-hidden>✦</span>
      {plan.status === 'thinking'
        ? <span className="ask-a ask-thinking">{t('ai.planning')}</span>
        : <span className="ask-a">{ghosts.length ? t(ghosts.length === 1 ? 'ai.blocks1' : 'ai.blocksN', { n: ghosts.length }) : plan.note}</span>}
      <div className="ask-acts">
        {plan.status === 'ready' && !!ghosts.length && <button type="button" className="btn btn-primary" onClick={() => acceptAll(t)}>{t('ai.acceptAll')}</button>}
        <button type="button" className="btn" onClick={dismissPlan}>{t(ghosts.length || plan.status === 'thinking' ? 'ai.dismiss' : 'common.close')}</button>
      </div>
      {plan.status === 'ready' && !!ghosts.length && plan.note && <span className="ai-suggest-why sched-plan-why">{plan.note}</span>}
    </div>
  )
  if (!blocks.length) {
    return (
      <div className="card sched-card sched-empty">
        {strip}
        {t('sched.empty')}
        {planBtn && <div className="sched-plan-row">{planBtn}</div>}
      </div>
    )
  }
  const nowH = now / 60
  const first = Math.min(8, Math.floor(Math.min(...blocks.map((b) => b.s))))
  const last = Math.max(20, Math.ceil(Math.max(...blocks.map((b) => b.e))))
  const H0 = Math.max(0, first), H1 = Math.min(24, last)
  const open = blocks.filter((b) => b.task.state !== 'done' && !ghostIds.has(b.task.id))
  const planned = open.reduce((n, b) => n + (b.e - b.s), 0)
  const pct = (h: number) => `${((h - H0) / (H1 - H0)) * 100}%`
  return (
    <div className="card sched-card">
      {strip}
      <div className="sched-h">
        <span className="num">{open.length === 1 ? t('sched.sum1', { time: hm(planned) }) : t('sched.sum', { n: open.length, time: hm(planned) })}</span>
        {planBtn}
      </div>
      <div className="sched-grid" style={{ ['--hrs' as string]: H1 - H0 }}>
        {Array.from({ length: H1 - H0 }, (_, i) => (
          <div key={i} className="sched-hr"><span className="num">{pad(H0 + i)}:00</span></div>
        ))}
        <div className="sched-lane">
          {blocks.map((b, bi) => {
            const proj = b.task.projectId ? projects[b.task.projectId] : undefined
            const c = color === 'each' ? EACH[bi % EACH.length] : color === 'priority' ? byPriority(b.task.priority) : proj ? projectColorVar(proj.color) : 'var(--accent)'
            const tall = b.e - b.s >= 0.9
            const span = `${b.task.timeBlockStart!.slice(11, 16)}${b.task.timeBlockEnd ? '–' + b.task.timeBlockEnd.slice(11, 16) : ''}`
            const ghost = ghostIds.has(b.task.id)
            return (
              <button
                key={(ghost ? 'ghost-' : '') + b.task.id}
                type="button"
                className={`sched-blk ${b.task.state === 'done' ? 'done' : ''} ${tall ? 'tall' : 'short'} ${!ghost && nowH >= b.s && nowH < b.e && b.task.state !== 'done' ? 'now' : ''} ${ghost ? 'ai-ghost' : ''}`}
                style={{
                  top: pct(Math.max(b.s, H0)),
                  height: `calc(${((Math.min(b.e, H1) - Math.max(b.s, H0)) / (H1 - H0)) * 100}% - 2px)`,
                  left: `${(b.col / b.cols) * 100}%`,
                  width: `calc(${100 / b.cols}% - 3px)`,
                  ['--c' as string]: c,
                }}
                onClick={() => (ghost ? acceptGhost(b.task.id, t) : onOpen(b.task))}
                aria-label={ghost ? t('ai.ghost', { title: b.task.title, time: span }) : `${b.task.title}, ${span}`}
                title={`${b.task.title} · ${span}`}
              >
                <span className="sb-t">{b.task.title}</span>
                {/* a short block: the name and its time on one line, so the name always shows */}
                {tall ? <span className="sb-s num">{span}{proj ? ` · ${proj.title}` : ''}</span> : <span className="sb-s num">{span}</span>}
              </button>
            )
          })}
          {nowH >= H0 && nowH <= H1 && (
            <div className="sched-now" style={{ top: pct(nowH) }} aria-label={t('sched.now')}><b className="num">{pad(Math.floor(nowH))}:{pad(now % 60)}</b></div>
          )}
        </div>
      </div>
    </div>
  )
}
