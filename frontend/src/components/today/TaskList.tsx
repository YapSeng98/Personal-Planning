// Today's tasks (split out of pages/Today.tsx, Architect S8; Lumen 2026-12-24):
// the header with the view switch, the evening wrap-up, overdue, the list in
// one of three views (By time — with the Now card first —, My order, By
// priority) and Plan tomorrow. Handlers and data come from Today unchanged.
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import {
  DndContext, DragOverlay, useDroppable, MeasuringStrategy, closestCenter, pointerWithin, getFirstCollision,
  type CollisionDetection, type UniqueIdentifier, type DragEndEvent, type DragOverEvent, type DragMoveEvent, type DragStartEvent, type SensorDescriptor, type SensorOptions,
} from '@dnd-kit/core'
import { SortableContext, useSortable, arrayMove, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { byOrder, type Task, type Project } from '../../db/db'
import { projectColorVar } from '../../lib/projectColors'
import Icon from '../Icon'
import { describeRepeat } from '../../lib/repeat'
import { useLang, type TFn } from '../../lib/i18n'
import { useElapsed, clock, hm } from '../../lib/timer'
import { openFocus } from '../../lib/focus'
import { spentHours, stepCount } from '../../lib/items'
import { fromDailyBrief } from '../../lib/tasks'
import { fromKnowledge, type KbCount } from '../../lib/knowledge'
import KbBadge from '../KbBadge'

/** Today's list sinks finished work to the bottom so what's left to do stays
    at the top; within each group the manual drag order still applies. */
export function byDoneThenOrder(a: Task, b: Task): number {
  const ad = a.state === 'done' ? 1 : 0
  const bd = b.state === 'done' ? 1 : 0
  if (ad !== bd) return ad - bd
  return byOrder(a, b)
}

export type TaskView = 'time' | 'order' | 'priority'

/** The "By time" view: what's left in time order (timed first, the rest in
    your order after them), finished work at the bottom. Read-only order —
    nothing is saved; My order keeps the drag order. */
export function byTime(a: Task, b: Task): number {
  const ad = a.state === 'done' ? 1 : 0
  const bd = b.state === 'done' ? 1 : 0
  if (ad !== bd) return ad - bd
  const at = a.timeBlockStart?.slice(11, 16), bt = b.timeBlockStart?.slice(11, 16)
  if (at && bt && at !== bt) return at < bt ? -1 : 1
  if (at && !bt) return -1
  if (!at && bt) return 1
  return byOrder(a, b)
}

/** Priority → accent colour on a task card (1–2 urgent, 3 mid, 4–5 easy). */
export function accentFor(p: number): string {
  if (p <= 2) return 'var(--accent)'
  if (p === 3) return 'var(--amber)'
  return 'var(--ok)'
}

/** ▶ focuses on this task: the full-screen focus timer (lib/focus.ts).
    Running, it shows the live clock (its own component, so the
    once-a-second tick re-renders only the button) and opens the screen again. */
function TimerButton({ task, since, t }: { task: Task; since?: number; t: TFn }) {
  const sec = useElapsed(since)
  const running = since !== undefined
  return (
    <button
      type="button"
      className={`ttimer ${running ? 'on' : ''}`}
      onClick={() => openFocus(running ? undefined : task)}
      aria-pressed={running}
      aria-label={running ? t('focus.openFor', { title: task.title }) : t('focus.startFor', { title: task.title })}
      title={running ? t('focus.open') : t('focus.start')}
    >
      <Icon name={running ? 'stop' : 'play'} size={13} strokeWidth={2.2} />
      {running && <span className="num">{clock(sec)}</span>}
    </button>
  )
}

/** One tap to the priority group above / below (the "By priority" view) —
    a way to move a task that doesn't need a drag. */
export interface PrioMove { up?: () => void; down?: () => void; upLabel?: string; downLabel?: string }

export function TodayCard({ task, proj, why, timingSince, dropHint, prioMove, fixed, kbCounts, now, onToggle, onEdit, t }: {
  task: Task; proj?: Project; timingSince?: number
  /** the Now card (Lumen): what's next, first in the By time list — its kicker line and whether it's on now */
  now?: { kicker: string; live: boolean }
  /** Knowledge plans' parts done (lib/knowledge.ts), for its badge */
  kbCounts: Map<string, KbCount>
  /** the By time view: shown in time order, so no dragging */
  fixed?: boolean
  /** the top task's reason: its goal's "why it matters" (lib/goals.ts) */
  why?: string
  /** a card dragged from another group would land above / below this one */
  dropHint?: 'above' | 'below'
  prioMove?: PrioMove
  onToggle: () => void; onEdit: () => void; t: TFn
}) {
  const { lang } = useLang()
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id, disabled: fixed })
  const done = task.state === 'done'
  const spent = spentHours(task)
  const steps = stepCount(task.checklist)
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.4 : 1 }}
      className={`tcard ${task.isMit && task.state !== 'done' ? 'mit' : ''} ${timingSince !== undefined ? 'timing' : ''} ${dropHint ? `drop-${dropHint}` : ''} ${now ? 'tcard-now' : ''}`}
    >
      <span className="acc" style={{ background: done ? 'var(--ok)' : accentFor(task.priority) }} />
      {fixed ? <span className="drag-grip off" aria-hidden /> : <button className="drag-grip" aria-label="Drag to reorder" {...listeners} {...attributes}>⠿</button>}
      <button className={`check ${done ? 'on' : ''}`} onClick={onToggle} aria-label={task.title}>✓</button>
      <button className="tbody" onClick={onEdit} title={task.title}>
        {now && <div className="tkick">{now.live && <i className="live" aria-hidden />}{now.kicker}</div>}
        <div className={`ttitle ${done ? 'done' : ''}`}>{task.title}</div>
        {(Boolean(task.isMit) || task.recurrence || proj || task.notes || spent > 0 || task.estimatedHours || steps.all > 0 || task.timeBlockStart || fromKnowledge(task) || (task.priority <= 2 && !done)) && (
          <div className="tmeta">
            {/* phones: the time sits here, so the title gets the width */}
            {task.timeBlockStart && (
              <span className="ttime-m num">{task.timeBlockStart.slice(11, 16)}{task.timeBlockEnd ? `–${task.timeBlockEnd.slice(11, 16)}` : ''}</span>
            )}
            {/* High: a shape and the word, not the colour alone (Lumen) */}
            {task.priority <= 2 && !done && <span className="tprio"><span aria-hidden>▲</span> {t('task.prioHigh')}</span>}
            {Boolean(task.isMit) && <span className="tstar" title={t('task.mitFull')}><Icon name="star" size={12} strokeWidth={2} className="ic-fill" /></span>}
            {task.recurrence && <span className="trecur" title={(task.due && describeRepeat(task.recurrence, task.due, t, lang)) || t('task.repeat')}><Icon name="repeat" size={12} strokeWidth={2.2} /></span>}
            {steps.all > 0 && (
              <span className={`tsteps num ${steps.done === steps.all ? 'all' : ''}`} title={t('step.title')}>
                <Icon name="check" size={11} strokeWidth={2.6} />{steps.done}/{steps.all}
              </span>
            )}
            {fromKnowledge(task)
              ? <KbBadge task={task} counts={kbCounts} />
              : fromDailyBrief(task)
              ? <span className="tbrief" title={t('brief.badgeTitle')}><Icon name="clipboard" size={11} strokeWidth={2.2} />{t('brief.badge')}</span>
              : task.notes && <span className="tnote" title={t('task.notes')}><Icon name="note" size={12} strokeWidth={2.1} /></span>}
            {(spent > 0 || !!task.estimatedHours) && (
              <span className={`tspent num ${task.estimatedHours && spent > task.estimatedHours ? 'over' : ''}`} title={t('timer.spentTitle')}>
                <Icon name="timer" size={11} strokeWidth={2.4} />{spent > 0 ? hm(spent) : '0m'}{task.estimatedHours ? ` / ${hm(task.estimatedHours)}` : ''}
              </span>
            )}
            {proj && (
              <span className="tchip" style={{ background: 'var(--accent-wash)', color: 'var(--text-2)' }}>
                <span className="cd" style={{ background: projectColorVar(proj.color) }} />
                <span className="tchip-t">{proj.title}</span>
              </span>
            )}
          </div>
        )}
        {why && !done && <div className="twhy"><span className="twhy-k">{t('why.k')}</span><span className="twhy-t">{why}</span></div>}
      </button>
      {prioMove && (
        <span className="prio-move">
          <button type="button" className={prioMove.up ? '' : 'none'} onClick={prioMove.up} disabled={!prioMove.up}
            aria-label={prioMove.upLabel} title={prioMove.upLabel}>▲</button>
          <button type="button" className={prioMove.down ? '' : 'none'} onClick={prioMove.down} disabled={!prioMove.down}
            aria-label={prioMove.downLabel} title={prioMove.downLabel}>▼</button>
        </span>
      )}
      {!done && <TimerButton task={task} since={timingSince} t={t} />}
      <span className={`ttime ${task.timeBlockStart ? '' : 'faint'}`}>
        {task.timeBlockStart
          ? <>{task.timeBlockStart.slice(11, 16)}{task.timeBlockEnd && <span className="tend">–{task.timeBlockEnd.slice(11, 16)}</span>}</>
          : t('today.anytime')}
      </span>
    </div>
  )
}

/** Priority groups for the "By priority" view, matching the card colours
    (1–2 high, 3 medium, 4–5 low). Dropping a task in a group gives it that
    group's priority (what the task form sets). */
export type Level = 'high' | 'med' | 'low'
export const LEVELS: { key: Level; value: number; label: string; color: string }[] = [
  { key: 'high', value: 1, label: 'task.prioHigh', color: 'var(--accent)' },
  { key: 'med', value: 3, label: 'task.prioMed', color: 'var(--amber)' },
  { key: 'low', value: 5, label: 'task.prioLow', color: 'var(--ok)' },
]
export const levelOf = (p: number): Level => (p <= 2 ? 'high' : p === 3 ? 'med' : 'low')
export type Groups = Record<Level, string[]>

/** A whole group (header included) takes a drop — the empty ones too. */
function GroupDrop({ level, empty, target, children }: { level: Level; empty: boolean; target: boolean; children: React.ReactNode }) {
  const { setNodeRef } = useDroppable({ id: `group:${level}` })
  return <section ref={setNodeRef} className={`pgroup pgroup-${level} ${empty ? 'is-empty' : ''} ${target ? 'over' : ''}`}>{children}</section>
}

/** Where a dragged card would land in another group. */
interface DropHint { level: Level; id?: string; below?: boolean }

/** Today's tasks under High / Medium / Low (an empty group shows as a slim
    "drag one here" row). Drag within a group to reorder (the cards make
    room as you go), into another group to change the task's priority: the
    lists stay still while you drag between groups —
    the group lights up and a line shows where the card will land — and it
    moves when you let go. (Moving it between stacked groups mid-drag slid
    the groups below under the finger and carried the card on past where it
    was aimed.) */
export function PriorityList({ tasks, sensors, renderCard, onCommit, t }: {
  tasks: Task[]
  sensors: SensorDescriptor<SensorOptions>[]
  renderCard: (task: Task, hint?: 'above' | 'below', move?: PrioMove) => React.ReactNode
  onCommit: (groups: Groups, moved: string, to: Level | null) => void
  t: TFn
}) {
  const build = useCallback((): Groups => {
    const g: Groups = { high: [], med: [], low: [] }
    for (const x of [...tasks].sort(byDoneThenOrder)) g[levelOf(x.priority)].push(x.id)
    return g
  }, [tasks])
  const [groups, setGroups] = useState<Groups>(build)
  const [active, setActive] = useState<string | null>(null)
  const [hint, setHint] = useState<DropHint | null>(null)
  // follow changes (a sync, a tick) — but never mid-drag
  useEffect(() => { if (!active) setGroups(build()) }, [build, active])
  const byId = new Map(tasks.map((x) => [x.id, x]))
  const isGroup = (id: UniqueIdentifier) => String(id).startsWith('group:')
  const find = (id: UniqueIdentifier): Level | undefined =>
    isGroup(id) ? (String(id).slice(6) as Level) : LEVELS.find((l) => groups[l.key].includes(String(id)))?.key

  // The group under the finger decides where it goes. In the card's own
  // group: the nearest card, as in the one-list view (the cards make room);
  // in another group: that group's nearest card, or the group if it's empty.
  const lastGroup = useRef<Level | null>(null)
  const collision: CollisionDetection = useCallback((args) => {
    const groupHits = pointerWithin({ ...args, droppableContainers: args.droppableContainers.filter((c) => isGroup(c.id)) })
    const hit = getFirstCollision(groupHits, 'id')
    if (hit != null) lastGroup.current = String(hit).slice(6) as Level
    const level = lastGroup.current
    if (!level) return []
    const ids = groups[level]
    if (!ids.length) return [{ id: `group:${level}` }]
    return closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => ids.includes(String(c.id))) })
  }, [groups])

  /** The landing spot in another group, or null within the same group. */
  function target(a: DragOverEvent['active'], over: DragOverEvent['over']): DropHint | null {
    if (!over) return null
    const from = find(a.id), to = find(over.id)
    if (!from || !to || from === to) return null
    if (isGroup(over.id)) return { level: to }
    const r = a.rect.current.translated
    const below = !!r && r.top + r.height / 2 > over.rect.top + over.rect.height / 2
    return { level: to, id: String(over.id), below }
  }

  function onDragStart(e: DragStartEvent) {
    const id = String(e.active.id)
    lastGroup.current = LEVELS.find((l) => groups[l.key].includes(id))?.key ?? null
    setActive(id)
  }
  function onDragOver({ active: a, over }: DragOverEvent) {
    const h = target(a, over)
    setHint((cur) => (cur?.level === h?.level && cur?.id === h?.id && cur?.below === h?.below ? cur : h))
  }
  function onDragMove({ active: a, over }: DragMoveEvent) { onDragOver({ active: a, over } as DragOverEvent) }
  function onDragEnd({ active: a, over }: DragEndEvent) {
    const id = String(a.id), from = find(id)
    const h = target(a, over)
    let next = groups
    if (from && h) {
      // into another group, at the spot the line showed
      const dst = groups[h.level].filter((x) => x !== id)
      const i = h.id ? dst.indexOf(h.id) : -1
      dst.splice(i < 0 ? dst.length : i + (h.below ? 1 : 0), 0, id)
      next = { ...groups, [from]: groups[from].filter((x) => x !== id), [h.level]: dst }
    } else if (from && over && find(over.id) === from && !isGroup(over.id)) {
      const list = groups[from], oldI = list.indexOf(id), newI = list.indexOf(String(over.id))
      if (oldI >= 0 && newI >= 0 && oldI !== newI) next = { ...groups, [from]: arrayMove(list, oldI, newI) }
    }
    setGroups(next)
    setActive(null)
    setHint(null)
    if (next !== groups) onCommit(next, id, h?.level ?? from ?? null)
  }
  const dragged = active ? byId.get(active) : undefined

  /** ▲ / ▼: to the group above / below, after its open tasks. */
  function shift(id: string, dir: -1 | 1) {
    const from = find(id)
    const to = from ? LEVELS[LEVELS.findIndex((l) => l.key === from) + dir]?.key : undefined
    if (!from || !to) return
    const dst = [...groups[to]]
    const at = byId.get(id)?.state === 'done' ? -1 : dst.findIndex((x) => byId.get(x)?.state === 'done')
    dst.splice(at < 0 ? dst.length : at, 0, id)
    const next = { ...groups, [from]: groups[from].filter((x) => x !== id), [to]: dst }
    setGroups(next)
    onCommit(next, id, to)
  }
  const moveFor = (level: Level, id: string): PrioMove => {
    const i = LEVELS.findIndex((l) => l.key === level)
    const above = LEVELS[i - 1], below = LEVELS[i + 1]
    return {
      up: above ? () => shift(id, -1) : undefined,
      down: below ? () => shift(id, 1) : undefined,
      upLabel: above ? t('prio.moveTo', { level: t(above.label) }) : undefined,
      downLabel: below ? t('prio.moveTo', { level: t(below.label) }) : undefined,
    }
  }

  return (
    // near the screen's edge the page scrolls — gently, so a drop aimed at
    // the bottom group doesn't race past it
    // Positions are measured once, as the drag starts: measured again mid-drag
    // they'd include the cards sliding aside, and the dragged card would seem
    // to be under the finger — a drop then kept the old order. (So nothing
    // may appear mid-drag: empty groups are always shown.)
    <DndContext sensors={sensors} collisionDetection={collision} autoScroll={{ threshold: { x: 0, y: 0.1 }, acceleration: 4 }}
      measuring={{ droppable: { strategy: MeasuringStrategy.BeforeDragging } }}
      onDragStart={onDragStart} onDragOver={onDragOver} onDragMove={onDragMove} onDragEnd={onDragEnd}
      onDragCancel={() => { setActive(null); setHint(null); setGroups(build()) }}>
      {LEVELS.map((l) => {
        const list = groups[l.key]
        return (
          <GroupDrop key={l.key} level={l.key} empty={!list.length} target={hint?.level === l.key}>
            <div className="pgroup-h"><i style={{ background: l.color }} aria-hidden />{t(l.label)}<b className="num">{list.length}</b></div>
            <SortableContext id={l.key} items={list} strategy={verticalListSortingStrategy}>
              <div className="tstack">
                {list.map((id) => byId.get(id) && (
                  <Fragment key={id}>{renderCard(byId.get(id)!, hint?.id === id ? (hint.below ? 'below' : 'above') : undefined, moveFor(l.key, id))}</Fragment>
                ))}
                {!list.length && <div className="pgroup-empty">{t('prio.empty', { level: t(l.label).toLowerCase() })}</div>}
              </div>
            </SortableContext>
          </GroupDrop>
        )
      })}
      <DragOverlay dropAnimation={null}>
        {dragged && (
          <div className="tcard drag-ghost">
            <span className="acc" style={{ background: dragged.state === 'done' ? 'var(--ok)' : accentFor(dragged.priority) }} />
            <span className="drag-grip" aria-hidden>⠿</span>
            <div className={`ttitle ${dragged.state === 'done' ? 'done' : ''}`}>{dragged.title}</div>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  )
}


/** The section: what Today shows under "Today's tasks". */
export default function TaskList({
  tasks, overdue, view, onView, nowId, showWrap, wrapOpen, tomorrowCount, doneCount, focused,
  overdueOpen, onOverdueOpen, showAllOverdue, onShowAllOverdue, ago, sensors, card,
  onToggle, onEdit, onMoveToday, onDragEnd, onCommitPriority, onPlan, onHideWrap,
}: {
  tasks: Task[]; overdue: Task[]; view: TaskView; onView: (v: TaskView) => void
  /** the Now card's task (By time view): shown first */
  nowId?: string
  showWrap: boolean
  /** open tasks today + overdue, for the evening wrap-up */
  wrapOpen: number
  tomorrowCount: number; doneCount: number; focused: number
  overdueOpen: boolean; onOverdueOpen: (fn: (o: boolean) => boolean) => void
  showAllOverdue: boolean; onShowAllOverdue: (fn: (v: boolean) => boolean) => void
  ago: (due: string) => string
  sensors: SensorDescriptor<SensorOptions>[]
  card: (task: Task, dropHint?: 'above' | 'below', prioMove?: PrioMove, fixed?: boolean, now?: boolean) => React.ReactNode
  onToggle: (task: Task) => void; onEdit: (task: Task) => void
  onMoveToday: (list: Task[]) => void
  onDragEnd: (e: DragEndEvent) => void
  onCommitPriority: (groups: Groups, moved: string, to: Level | null) => void
  onPlan: () => void; onHideWrap: () => void
}) {
  const { t } = useLang()
  const OVERDUE_SHOWN = 5
  const overdueShown = showAllOverdue ? overdue : overdue.slice(0, OVERDUE_SHOWN)
  // By time: the Now card first, then the rest in time order
  const timed = [...tasks].sort(byTime)
  const nowTask = nowId ? timed.find((x) => x.id === nowId) : undefined
  const timeList = nowTask ? [nowTask, ...timed.filter((x) => x !== nowTask)] : timed
  const left = tasks.filter((x) => x.state !== 'done' && x.state !== 'cancelled').length
  return (
    <div className="ga-tasks">
      <div className="section-h tasks-h">
        <span className="th-t">{t('today.tasks')}</span>
        {tasks.length > 0 && <span className="th-left lbl num">{t('today.left', { n: left })}</span>}
        {tasks.length > 1 && (
          <div className="view-seg" role="radiogroup" aria-label={t('prio.view')}>
            {(['time', 'order', 'priority'] as const).map((v) => (
              <button key={v} type="button" role="radio" aria-checked={view === v} className={view === v ? 'on' : ''} onClick={() => onView(v)}>
                {t(v === 'time' ? 'prio.byTime' : v === 'order' ? 'prio.myOrder' : 'prio.byPriority')}
              </button>
            ))}
          </div>
        )}
        {(tasks.length > 0 || focused > 0) && (
          <span className="sec-sum num">
            {t('today.doneOf', { done: doneCount, n: tasks.length })}
            {focused > 0 && <> · <Icon name="timer" size={12} strokeWidth={2.2} className="ic-in" /> {t('today.focused', { time: hm(focused) })}</>}
          </span>
        )}
      </div>
      {showWrap && (
        <div className="card wrap-card" role="region" aria-label={t('ptm.wrapTitle')}>
          <span className="wrap-moon" aria-hidden><Icon name="moon" size={22} strokeWidth={1.9} /></span>
          <div className="wrap-text">
            <b>{t('ptm.wrapTitle')}</b>
            <span>
              {[
                wrapOpen > 0 ? t('ptm.wrapOpen', { n: wrapOpen }) : t('ptm.wrapAllDone'),
                tomorrowCount === 0 ? t('ptm.wrapNothing') : t('ptm.wrapPlanned', { n: tomorrowCount }),
              ].join(' · ')}
            </span>
          </div>
          <button type="button" className="btn btn-primary" onClick={onPlan}>{t('ptm.title')}</button>
          <button type="button" className="wrap-x" onClick={onHideWrap} aria-label={t('ptm.wrapHide')}><Icon name="close" size={14} /></button>
        </div>
      )}
      {overdue.length > 0 && (
        <div className="card overdue-card" role="region" aria-label={t('today.overdue')}>
          <div className="overdue-h">
            <span className="overdue-lbl"><span className="ov-mark" aria-hidden>▲</span> {t('today.overdue')} <b className="num">{overdue.length}</b></span>
            <span className="overdue-old num">{t('today.oldest', { age: ago(overdue[overdue.length - 1].due!) })}</span>
            <button type="button" className="btn overdue-rev" aria-expanded={overdueOpen} onClick={() => onOverdueOpen((o) => !o)}>
              {overdueOpen ? t('today.hide') : t('today.review')}
            </button>
            <button type="button" className="btn overdue-all" onClick={() => onMoveToday(overdue)}>
              {t(overdue.length === 1 ? 'today.moveOneToday' : 'today.moveAllToday', { n: overdue.length })}
            </button>
          </div>
          {overdueOpen && overdueShown.map((task) => (
            <div key={task.id} className="overdue-row">
              <button className="check" onClick={() => onToggle(task)} aria-label={t('today.markDone', { title: task.title })}>✓</button>
              <button type="button" className="overdue-title" onClick={() => onEdit(task)} title={task.title}>{task.title}</button>
              <span className="overdue-age">{ago(task.due!)}</span>
              <button type="button" className="overdue-move" onClick={() => onMoveToday([task])} aria-label={t('today.moveTodayFor', { title: task.title })}>
                {t('today.moveToday')}
              </button>
            </div>
          ))}
          {overdueOpen && overdue.length > OVERDUE_SHOWN && (
            <button type="button" className="clear-link overdue-more" onClick={() => onShowAllOverdue((v) => !v)}>
              {showAllOverdue ? t('today.showLess') : t('today.showMore', { n: overdue.length - OVERDUE_SHOWN })}
            </button>
          )}
        </div>
      )}
      {tasks.length === 0 ? (
        <div className="card empty-cta">
          <p>{t('today.emptyTasks')}</p>
          <button className="btn btn-primary" onClick={() => window.dispatchEvent(new CustomEvent('planner:quickadd'))}>
            {t('today.addFirstTask')}
          </button>
        </div>
      ) : (
        <>
          {view === 'priority' && tasks.length > 1 && (
            <div className="task-tools"><span className="task-tools-hint">{t('prio.hint')}</span></div>
          )}
          {view === 'priority' && tasks.length > 1 ? (
            <PriorityList tasks={tasks} sensors={sensors} renderCard={card} onCommit={onCommitPriority} t={t} />
          ) : view === 'time' ? (
            <DndContext sensors={sensors}>
              <SortableContext items={timeList.map((x) => x.id)} strategy={verticalListSortingStrategy}>
                <div className="card task-panel">
                  <div className="tstack">
                    {timeList.map((task) => <Fragment key={task.id}>{card(task, undefined, undefined, true, task === nowTask)}</Fragment>)}
                  </div>
                </div>
              </SortableContext>
            </DndContext>
          ) : (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext items={tasks.map((x) => x.id)} strategy={verticalListSortingStrategy}>
                <div className="card task-panel">
                  <div className="tstack">
                    {tasks.map((task) => <Fragment key={task.id}>{card(task)}</Fragment>)}
                  </div>
                </div>
              </SortableContext>
            </DndContext>
          )}
        </>
      )}
      <button type="button" className="ptm-open" onClick={onPlan}>
        <Icon name="moon" size={14} strokeWidth={2.1} className="ic-in" /> {t('ptm.title')}{tomorrowCount > 0 && <span className="num"> · {t('ptm.planned', { n: tomorrowCount })}</span>}
      </button>
    </div>
  )
}
