// Plan my day (P-010): the AI places today's open tasks that have no time
// around the blocks that do. Its plan shows as ghost blocks on Today's
// schedule (components/DaySchedule.tsx): tap one to keep it, "Accept all" for
// the rest, "Dismiss" to drop them. Keeping a block changes only the task's
// timeBlockStart / End (patchAndQueue), and one Undo puts back every time
// kept in that round. The plan is checked here, not trusted: a block that
// overlaps a fixed one, another block, the time already past or the end of
// the window is dropped. If the AI can't answer, the rule-based planner
// (command.ts → planSlots) fills in, and the strip says why.
import { useSyncExternalStore } from 'react'
import { db, todayStr, patchAndQueue, type Task } from '../db/db'
import { syncNow } from '../sync/engine'
import { askAIJson, aiErrorText } from './ai'
import { planSlots, hhmm, isOpen, WINDOWS, type PlanWindow } from './command'
import { showToast } from './toast'
import type { TFn } from './i18n'

export interface Ghost { taskId: string; title: string; start: number; end: number }
interface PlanState {
  /** the day the plan is for (ghosts only show on that day) */
  day: string
  status: 'idle' | 'thinking' | 'ready'
  ghosts: Ghost[]
  /** a line under the strip: why the plan is the simple one, or why it's empty */
  note?: string
  round: number
}

let st: PlanState = { day: '', status: 'idle', ghosts: [], round: 0 }
/** this round's kept blocks, for its one Undo */
let kept: { id: string; title: string; at: number; before: Pick<Task, 'timeBlockStart' | 'timeBlockEnd'> }[] = []
const subs = new Set<() => void>()
const set = (p: Partial<PlanState>) => { st = { ...st, ...p }; subs.forEach((f) => f()) }

export function usePlan(): PlanState {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => st)
}

const minOf = (iso?: string) => (iso ? +iso.slice(11, 13) * 60 + +iso.slice(14, 16) : NaN)
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() }
const toMin = (s: unknown) => (typeof s === 'string' && /^\d{1,2}:\d{2}$/.test(s) && +s.split(':')[0] < 24 && +s.split(':')[1] < 60 ? +s.split(':')[0] * 60 + +s.split(':')[1] : null)

/** The time a task already holds on the grid (as DaySchedule draws it). */
function busyOf(tasks: Task[]): [number, number][] {
  return tasks.filter((x) => x.timeBlockStart && x.state !== 'cancelled' && !x.deleted).map((x) => {
    const s = minOf(x.timeBlockStart), e = minOf(x.timeBlockEnd)
    return [s, e > s ? e : s + 30] as [number, number]
  })
}
const clashes = (busy: [number, number][], s: number, e: number) => busy.some(([bs, be]) => s < be && e > bs)

function scrollToSchedule() {
  const el = document.querySelector('.ga-sched')
  if (!el) return
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  window.setTimeout(() => el.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' }), 50)
}

/** Start a plan for today's window (the whole day by default). */
export async function startPlan(win: PlanWindow, t: TFn) {
  const day = todayStr()
  const round = st.round + 1
  kept = []
  set({ day, status: 'thinking', ghosts: [], note: undefined, round })
  scrollToSchedule()
  const r = await propose(win, day, t)
  if (st.round !== round) return // a newer plan, or dismissed
  set({ status: 'ready', ...r })
}

async function propose(win: PlanWindow, day: string, t: TFn): Promise<{ ghosts: Ghost[]; note?: string }> {
  const tasks = await db.tasks.where('due').equals(day).and((x) => !x.deleted).toArray()
  const todo = tasks.filter((x) => isOpen(x) && !x.timeBlockStart)
  const now = nowMin()
  const [w0, end] = WINDOWS[win]
  const from = Math.max(w0, Math.ceil((now + 5) / 15) * 15)
  if (!todo.length) return { ghosts: [], note: t(tasks.some(isOpen) ? 'ask.planAllTimed' : 'ask.planNothing') }
  if (from + 15 > end) return { ghosts: [], note: t('ask.planPassed', { win: t(`ask.win.${win}`) }) }

  const fixed = busyOf(tasks)
  const projects = new Map((await db.projects.toArray()).map((p) => [p.id, p.title]))
  const refs = todo.slice(0, 40)
  const dateLabel = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
  const fixedLines = tasks.filter((x) => x.timeBlockStart && x.state !== 'cancelled')
    .sort((a, c) => a.timeBlockStart!.localeCompare(c.timeBlockStart!))
    .map((x) => { const s = minOf(x.timeBlockStart), e = minOf(x.timeBlockEnd); return `${hhmm(s)}-${hhmm(e > s ? e : s + 30)} ${x.title.slice(0, 60)}` })
  const prompt = `Now: ${dateLabel}, ${hhmm(now)}. Plan my time from ${hhmm(from)} to ${hhmm(end)} today.\n\n`
    + `FIXED (already at a time; never overlap these):\n${fixedLines.join('\n') || '(none)'}\n\n`
    + `TO PLACE (ref | title | priority | estimate in minutes | notes):\n`
    + refs.map((x, i) => `t${i + 1} | ${x.title.replace(/\s+/g, ' ').slice(0, 70)} | ${x.priority <= 2 ? 'high' : x.priority === 3 ? 'medium' : 'low'} | ${x.estimatedHours ? Math.round(x.estimatedHours * 60) : 'none'}${[x.isMit ? 'top task' : '', x.projectId && projects.get(x.projectId) ? 'project ' + projects.get(x.projectId) : ''].filter(Boolean).map((s) => ' | ' + s).join('')}`).join('\n')
    + `\n\nReply with a JSON object {"blocks": [{"task": "t#", "start": "HH:MM", "end": "HH:MM"}]}.\n`
    + `Rules: every block between ${hhmm(from)} and ${hhmm(end)}; never overlapping a FIXED block or another block; `
    + `the top task and high priority first, demanding work earlier; a block lasts the task's estimate (30 minutes when none, at most 3 hours); `
    + `leave 5-15 minutes between blocks of an hour or more; leave out tasks that don't fit; times 24h on 5-minute marks.`
  const system = 'You plan a person\'s day in their planner app. Return ONLY a JSON object with the key blocks. The first character of your reply must be \'{\'. No markdown code fences, no reasoning, no extra text.'

  let blocks: unknown[] = []
  let note: string | undefined
  try {
    const j = await askAIJson<{ blocks?: unknown }>(prompt, system)
    blocks = Array.isArray(j.blocks) ? j.blocks : []
  } catch (e) {
    note = t('ai.planSimple', { why: aiErrorText(e, t) })
  }
  // only what fits: inside the window, after now, clear of the fixed blocks and each other
  const busy = [...fixed]
  const ghosts: Ghost[] = []
  const used = new Set<string>()
  for (const raw of blocks.slice(0, 40)) {
    const b = (raw ?? {}) as Record<string, unknown>
    const task = typeof b.task === 'string' && /^t\d+$/.test(b.task) ? refs[+b.task.slice(1) - 1] : undefined
    const s = toMin(b.start), e = toMin(b.end)
    if (!task || used.has(task.id) || s === null || e === null || e - s < 5 || e - s > 240 || s < from || e > end || clashes(busy, s, e)) continue
    used.add(task.id)
    busy.push([s, e])
    ghosts.push({ taskId: task.id, title: task.title, start: s, end: e })
  }
  if (!ghosts.length) {
    // the AI's plan didn't fit (or it didn't answer): the simple planner's
    // planSlots plans around open tasks' blocks only; a slot over a done
    // task's block would be refused when kept (keep() counts every block), so
    // it isn't offered
    const r = planSlots(tasks, win, now)
    for (const x of r.slots) if (!clashes(fixed, x.start, x.end)) ghosts.push({ taskId: x.task.id, title: x.task.title, start: x.start, end: x.end })
    if (!note && ghosts.length && blocks.length) note = t('ai.planSimple', { why: t('ai.planNoFit') })
  }
  if (!ghosts.length && !note) note = t('ai.planNoRoom', { end: hhmm(end) })
  return { ghosts: ghosts.sort((a, c) => a.start - c.start), note }
}

/** Keep one ghost block (it becomes the task's time). */
export async function acceptGhost(taskId: string, t: TFn) {
  if (!st.ghosts.some((x) => x.taskId === taskId)) return
  if (await keep(taskId)) undoToast(t)
  else showToast({ kind: 'note', text: t('ai.blockRefused') })
}

/** Keep every ghost block still shown. */
export async function acceptAll(t: TFn) {
  let n = 0, refused = 0
  for (const g of [...st.ghosts]) {
    if (await keep(g.taskId)) n++
    else refused++
  }
  set({ status: 'idle', ghosts: [] })
  // a block that can't be kept any more (its task changed, or the time is taken) is said, never dropped silently
  const no = refused ? (refused === 1 ? t('ai.blockRefused') : t('ai.blocksRefused', { n: refused })) : ''
  if (n) undoToast(t, no)
  else if (no) showToast({ kind: 'note', text: no })
}

export function dismissPlan() {
  set({ status: 'idle', ghosts: [], note: undefined, round: st.round + 1 })
}

/** Set the task's time from its ghost, if the task is still open, still has
    no time, is still today's, and the time is still free. */
async function keep(taskId: string): Promise<boolean> {
  const g = st.ghosts.find((x) => x.taskId === taskId)
  if (!g) return false
  set({ ghosts: st.ghosts.filter((x) => x.taskId !== taskId) })
  const refuse = () => { if (!st.ghosts.length) set({ status: 'idle' }); return false }
  const task = await db.tasks.get(taskId)
  if (!task || !isOpen(task) || task.timeBlockStart || task.due !== st.day) return refuse()
  const others = await db.tasks.where('due').equals(st.day).and((x) => !x.deleted && x.id !== taskId).toArray()
  if (clashes(busyOf(others), g.start, g.end)) return refuse()
  kept.push({ id: taskId, title: task.title, at: g.start, before: { timeBlockStart: task.timeBlockStart, timeBlockEnd: task.timeBlockEnd } })
  await patchAndQueue(db.tasks, 'task', taskId, { timeBlockStart: `${st.day}T${hhmm(g.start)}`, timeBlockEnd: `${st.day}T${hhmm(g.end)}` })
  syncNow()
  if (!st.ghosts.length) set({ status: 'idle' })
  return true
}

/** "… · Undo": puts back every time kept in this round so far. */
function undoToast(t: TFn, also = '') {
  const list = [...kept]
  const text = (list.length === 1
    ? t('ai.blockKept', { title: list[0].title.length > 40 ? list[0].title.slice(0, 39) + '…' : list[0].title, time: hhmm(list[0].at) })
    : t('ai.blocksKept', { n: list.length })) + (also ? ' · ' + also : '')
  showToast({
    kind: 'note', text,
    action: {
      label: t('ask.undo'),
      run: () => {
        void (async () => {
          for (const { id, before } of list) await patchAndQueue(db.tasks, 'task', id, before)
          kept = kept.filter((k) => !list.includes(k))
          syncNow()
        })()
      },
    },
  })
}
