// Today (Lumen, 2026-12-24). This page keeps the day's state, the reads and
// every handler; its sections draw it (components/today/, Architect S8):
// Hero (greeting, date, clock), Kpis (the day HUD and the briefing), the
// command bar, TaskList, BriefPanel (empty until R1), the schedule, the
// Today video, HabitsGoals. Phones: the tasks come right after the HUD.
import { useEffect, useState, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { PointerSensor, TouchSensor, KeyboardSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { arrayMove } from '@dnd-kit/sortable'
import { db, todayStr, addDays, OVERDUE_DAYS, isOpenOneOff, writeAndQueue, uuidFrom, patchAndQueue, habitStreak, cleanEmoji, byOrder, nextCompletedAt, TASKS_PULLED, type Task, type TaskState, type Habit, type Project, type Goal, onChanged } from '../db/db'
import { dayMark, pastMarks, streakOf, type DayMark } from '../lib/streak'
import { whyFor, rollUpReporting, noteMoves, movedOn } from '../lib/goals'
import { showToast } from '../lib/toast'
import DayDone from '../components/DayDone'
import { syncNow } from '../sync/engine'
import { currentUser } from '../sync/api'
import { aiEnabled, askAI } from '../lib/ai'
import { HeroVideoSlot } from '../components/VideoPlayer'
import TaskForm from '../components/TaskForm'
import HabitEdit from '../components/HabitEdit'
import Icon from '../components/Icon'
import { useLang, type TFn } from '../lib/i18n'
import { stopTimer, useRunningTimer, hm } from '../lib/timer'
import { useToday, isoWeek } from '../lib/today'
import { minutesByDay } from '../lib/items'
import { moveTasksTo } from '../lib/tasks'
import PlanTomorrow from '../components/PlanTomorrow'
import AskBar from '../components/AskBar'
import DaySchedule, { SchedColorPick, useSchedColor } from '../components/DaySchedule'
import { PLAN_TOMORROW } from '../lib/command'
import { useKbCounts } from '../lib/knowledge'
import Hero from '../components/today/Hero'
import Kpis, { briefingText } from '../components/today/Kpis'
import TaskList, { TodayCard, byDoneThenOrder, LEVELS, levelOf, type TaskView, type PrioMove, type Groups, type Level } from '../components/today/TaskList'
import BriefPanel from '../components/today/BriefPanel'
import HabitsGoals from '../components/today/HabitsGoals'
import { type HabitView, type Momentum, type Reminder } from '../components/today/types'

function greeting(t: TFn): string {
  const h = new Date().getHours()
  if (h < 12) return t('today.morning')
  if (h < 18) return t('today.afternoon')
  return t('today.evening')
}

/** Minutes since midnight, kept current (the schedule's now-line, "in 1h 10m"). */
function useMinute(): number {
  const read = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() }
  const [m, setM] = useState(read)
  useEffect(() => {
    const id = window.setInterval(() => setM(read()), 20_000)
    const on = () => setM(read())
    document.addEventListener('visibilitychange', on)
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', on) }
  }, [])
  return m
}

export default function Today() {
  const [tasks, setTasks] = useState<Task[]>([])
  const [loaded, setLoaded] = useState(false)
  const [overdue, setOverdue] = useState<Task[]>([])
  const kbCounts = useKbCounts([...tasks, ...overdue])
  const [showAllOverdue, setShowAllOverdue] = useState(false)
  const [tomorrowCount, setTomorrowCount] = useState(0)
  const [planning, setPlanning] = useState(false)
  // By time (the default), My order (drag to arrange) or By priority
  const [view, setView] = useState<TaskView>(() => {
    const v = localStorage.getItem('planner_today_view')
    return v === 'priority' || v === 'order' ? v : 'time'
  })
  const pickView = (v: TaskView) => { localStorage.setItem('planner_today_view', v); setView(v) }
  // overdue: one line until you open it
  const [overdueOpen, setOverdueOpen] = useState(false)
  const nowMin = useMinute()
  const [schedColor, setSchedColor] = useSchedColor()
  const [wrapHidden, setWrapHidden] = useState(() => localStorage.getItem('planner_wrap_hidden') === todayStr())
  const timer = useRunningTimer()
  const [reminders, setReminders] = useState<Reminder[]>([])
  const [habits, setHabits] = useState<HabitView[]>([])
  const [projects, setProjects] = useState<Record<string, Project>>({})
  const [goals, setGoals] = useState<Map<string, Goal>>(new Map())
  // the day streak (lib/streak.ts): earlier days read once (again when a
  // sync brings tasks, or a past day's task is ticked or moved); today's
  // from the list on screen
  const [past, setPast] = useState<Map<string, DayMark> | null>(null)
  const [pastRev, setPastRev] = useState(0)
  const reread = () => setPastRev((n) => n + 1)
  // the day's card (once a day), listing the goals today's ticks moved
  const [sweep, setSweep] = useState(false)
  const [mom, setMom] = useState<Momentum>({ series: [0, 0, 0, 0, 0, 0, 0], weekDone: 0, prevDone: 0, streak: 0 })
  const [editing, setEditing] = useState<Task | null>(null)
  const [editingHabit, setEditingHabit] = useState<Habit | 'new' | null>(null)
  const [aiBrief, setAiBrief] = useState<string | null>(null)
  // the streamed briefing keeps one key while its words arrive, so it isn't
  // typed out again with every piece (Typewriter retypes a new key)
  const [briefKey, setBriefKey] = useState<string | null>(null)
  const [briefState, setBriefState] = useState<'idle' | 'loading' | 'err'>('idle')
  const briefAuto = useRef(false)
  const { t, lang } = useLang()
  const navigate = useNavigate()
  const today = useToday()

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 160, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  )

  const load = useCallback(async () => {
    // every read at once (they don't depend on each other), then one render
    const weekDates = Array.from({ length: 7 }, (_, i) => todayStr(new Date(Date.now() - (6 - i) * 86400_000)))
    // today's tasks show the moment they're read; everything else (habit
    // streaks take longest) is read meanwhile and fills in right after
    const rowsP = db.tasks.where('due').equals(today).and((x) => !x.deleted).toArray()
    const restP = Promise.all([
      // most recently missed first
      db.tasks.where('due').between(addDays(today, -OVERDUE_DAYS), today, true, false).and(isOpenOneOff).toArray(),
      db.tasks.where('due').equals(addDays(today, 1)).and((x) => !x.deleted).count(),
      // Reminders: any open task whose reminderDaysBefore matches exactly how
      // many days away its due date is — this is why it can surface tasks due
      // a few days out, which wouldn't otherwise show up anywhere on Today.
      // Reminders go at most 3 days ahead (TaskForm), so only that range of
      // due dates is read, not every task ever made.
      db.tasks.where('due').between(today, addDays(today, 3), true, true)
        .and((x) => !x.deleted && x.state !== 'done' && x.state !== 'cancelled' && x.reminderDaysBefore != null).toArray(),
      db.projects.filter((p) => !p.deleted).toArray(),
      db.habits.where('active').equals(1).and((x) => !x.deleted).toArray(),
      // momentum: the last 14 days of completed tasks (this week and the one before, one read)
      db.tasks.where('due').between(addDays(weekDates[0], -7), today, true, true).and((x) => x.state === 'done' && !x.deleted).toArray(),
      // the top task's "why it matters" comes from its goal or an ancestor
      db.goals.filter((g) => !g.deleted).toArray(),
    ])
    const rows = await rowsP
    setTasks(rows.sort(byDoneThenOrder))
    setLoaded(true)
    const [late, tomorrowN, withReminder, projRows, hs, weekDone, goalRows] = await restP
    setGoals(new Map(goalRows.map((g) => [g.id, g])))
    const views: HabitView[] = await Promise.all(hs.map(async (h) => {
      const [logs, streak] = await Promise.all([
        db.habitLogs.where('[habitId+date]').between([h.id, weekDates[0]], [h.id, today], true, true).and((l) => !l.deleted).toArray(),
        habitStreak(h.id),
      ])
      const byDate = new Map(logs.map((l) => [l.date, l.count]))
      return { ...h, doneToday: byDate.get(today) ?? 0, streak, week: weekDates.map((d) => (byDate.get(d) ?? 0) >= h.targetPerDay) }
    }))

    const todayMs = new Date(today + 'T00:00').getTime()
    const active: Reminder[] = withReminder
      .map((task) => ({ task, daysUntilDue: Math.round((new Date(task.due! + 'T00:00').getTime() - todayMs) / 86400_000) }))
      .filter(({ task, daysUntilDue }) => daysUntilDue === task.reminderDaysBefore)
    active.sort((a, b) => a.daysUntilDue - b.daysUntilDue)

    const doneByDate = new Map<string, number>()
    for (const x of weekDone) doneByDate.set(x.due!, (doneByDate.get(x.due!) ?? 0) + 1)
    const series = weekDates.map((d) => doneByDate.get(d) ?? 0)
    const prevDone = weekDates.reduce((n, d) => n + (doneByDate.get(addDays(d, -7)) ?? 0), 0)
    // the best active streak, from the per-habit streaks above
    let best = 0
    let bestHabit: HabitView | null = null
    for (const v of views) {
      if (v.streak > best) { best = v.streak; bestHabit = v }
    }

    setOverdue(late.sort((a, b) => b.due!.localeCompare(a.due!) || byOrder(a, b)))
    setTomorrowCount(tomorrowN)
    setReminders(active)
    setProjects(Object.fromEntries(projRows.map((p) => [p.id, p])))
    setHabits(views)
    setMom({
      series,
      weekDone: series.reduce((s, n) => s + n, 0),
      prevDone,
      streak: best,
      streakHabit: bestHabit ? { id: bestHabit.id, name: bestHabit.name, emoji: bestHabit.emoji } : undefined,
    })
  }, [today])

  useEffect(() => {
    load()
    return onChanged(load)
  }, [load])

  // read after today's tasks are on screen: a long history is the slowest
  // read here, and it mustn't hold up the list
  useEffect(() => {
    if (!loaded) return
    let live = true
    pastMarks(today).then((m) => { if (live) setPast(m) })
    return () => { live = false }
  }, [today, pastRev, loaded])
  useEffect(() => {
    window.addEventListener(TASKS_PULLED, reread)
    return () => window.removeEventListener(TASKS_PULLED, reread)
  }, [])

  // the command bar's "plan tomorrow"
  useEffect(() => {
    const on = () => setPlanning(true)
    window.addEventListener(PLAN_TOMORROW, on)
    return () => window.removeEventListener(PLAN_TOMORROW, on)
  }, [])

  // the briefing on screen, read before a stream starts so a cut-off one can
  // put it back (a setAiBrief updater may run too late to read it)
  const briefNow = useRef<string | null>(null)
  useEffect(() => { briefNow.current = aiBrief }, [aiBrief])

  // AI daily briefing — cached per day; reads its own fresh data so it doesn't
  // re-run on every task toggle. Silently falls back to the rule-based text.
  const generateBrief = useCallback(async (force = false) => {
    if (!aiEnabled()) return
    const cacheKey = `planner_brief_${today}`
    if (!force) {
      const cached = localStorage.getItem(cacheKey)
      if (cached) { setBriefKey(null); setAiBrief(cached); return }
    }
    setBriefState('loading')
    try {
      const rows = await db.tasks.where('due').equals(today).and((x) => !x.deleted).toArray()
      const open = rows.filter((x) => x.state !== 'done' && x.state !== 'cancelled')
      const done = rows.filter((x) => x.state === 'done')
      const mit = open.find((x) => x.isMit)
      const list = rows
        .map((x) => `- ${x.title}${x.timeBlockStart ? ` @ ${x.timeBlockStart.slice(11, 16)}` : ''}${x.isMit ? ' [most important]' : ''} (${x.state})`)
        .join('\n')
      const hs = await db.habits.where('active').equals(1).and((x) => !x.deleted).toArray()
      const late = await db.tasks.where('due').between(addDays(today, -OVERDUE_DAYS), today, true, false).and(isOpenOneOff).toArray()
      const dateLabel = new Date().toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-US', { weekday: 'long', month: 'long', day: 'numeric' })
      const prompt = `Today is ${dateLabel}.\nMy tasks:\n${list || '(nothing planned yet)'}\nProgress: ${done.length} done, ${open.length} to go.${mit ? `\nMy most important task: "${mit.title}".` : ''}${late.length ? `\nLeft over from earlier days (overdue): ${late.slice(0, 8).map((x) => `"${x.title}"`).join(', ')}${late.length > 8 ? ` and ${late.length - 8} more` : ''}.` : ''}\nHabits I track: ${hs.map((h) => h.name).join(', ') || '(none)'}.\nWrite my briefing for today.`
      const system = lang === 'zh'
        ? '你是用户简洁、温暖的每日规划教练。用2-3个短句：肯定进展，指出当下最重要的事，并给一个可执行的小建议。不要列表、不要标题、最多一个表情。直接用“你”称呼。不要输出任何思考过程或前言，直接给出最终的简报文字。用中文回复。'
        : "You are the user's concise, warm daily planning coach. In 2-3 short sentences: acknowledge progress, point at what matters most right now, and give one practical nudge. No lists, no headings, at most one emoji. Speak directly to 'you'. Do not include any reasoning or preamble — output only the final briefing text."
      const key = `ai-live:${Date.now()}`
      const before = briefNow.current
      let live = false
      const text = await askAI(prompt, system, {
        stream: true,
        onText: (soFar) => {
          if (!live) { live = true; setBriefKey(key) }
          setAiBrief(soFar)
        },
      }).catch((e) => { if (live) { setAiBrief(before); setBriefKey(null) } throw e })
      setBriefKey(key)
      setAiBrief(text)
      localStorage.setItem(cacheKey, text)
      setBriefState('idle')
    } catch {
      setBriefState('err')
    }
  }, [today, lang])

  useEffect(() => {
    if (!aiEnabled()) return
    const cached = localStorage.getItem(`planner_brief_${today}`)
    if (cached) { setBriefKey(null); setAiBrief(cached); return }
    if (briefAuto.current) return
    briefAuto.current = true
    generateBrief()
  }, [today, generateBrief])

  async function toggleTask(t: Task) {
    const state: TaskState = t.state === 'done' ? 'open' : 'done'
    // shown at once; the save and the reload it triggers follow
    setTasks((list) => list.map((x) => (x.id === t.id ? { ...x, state } : x)).sort(byDoneThenOrder))
    if (state === 'done') setOverdue((list) => list.filter((x) => x.id !== t.id))
    // the last of today's list: the day's card, once a day
    const sweptNow = state === 'done' && t.due === today && localStorage.getItem('planner_sweep') !== today
      && tasks.every((x) => x.id === t.id || x.state === 'done' || x.state === 'cancelled')
    if (sweptNow) {
      localStorage.setItem('planner_sweep', today)
      setSweep(true)
    }
    // finishing the task you're timing stops the clock (and saves the time)
    if (state === 'done' && timer?.taskId === t.id) await stopTimer()
    const saved = await patchAndQueue(db.tasks, 'task', t.id, { state, completedAt: nextCompletedAt(t.state, t.completedAt, state) })
    if (t.due && t.due < today) reread()
    if (saved?.goalId) {
      const moves = await rollUpReporting(saved.goalId)
      if (state === 'done' && moves.length) {
        noteMoves(today, moves)
        if (!sweptNow) showToast({ kind: 'goals', moves })
      }
    }
    syncNow()
  }

  /** Bring tasks from earlier days onto today (keeping their time of day),
      after today's list. */
  const moveToToday = async (list: Task[]) => {
    await moveTasksTo(list, today)
    reread()
  }

  async function handleDragEnd(e: DragEndEvent) {
    const { active, over } = e
    if (!over || active.id === over.id) return
    const ids = tasks.map((x) => x.id)
    const oldI = ids.indexOf(String(active.id))
    const newI = ids.indexOf(String(over.id))
    if (oldI < 0 || newI < 0) return
    const ordered = arrayMove(ids, oldI, newI)
    for (let i = 0; i < ordered.length; i++) {
      const task = tasks.find((x) => x.id === ordered[i])!
      if (task.sortOrder === i) continue
      await patchAndQueue(db.tasks, 'task', task.id, { sortOrder: i })
    }
    syncNow()
  }

  /** A drop in the priority view: the moved task takes its group's
      priority, and the day's order becomes High, then Medium, then Low. */
  async function commitPriority(groups: Groups, moved: string, to: Level | null) {
    const task = tasks.find((x) => x.id === moved)
    if (task && to && levelOf(task.priority) !== to) {
      await patchAndQueue(db.tasks, 'task', moved, { priority: LEVELS.find((l) => l.key === to)!.value })
    }
    const order = [...groups.high, ...groups.med, ...groups.low]
    for (let i = 0; i < order.length; i++) {
      const x = tasks.find((y) => y.id === order[i])
      if (x && x.sortOrder !== i) await patchAndQueue(db.tasks, 'task', x.id, { sortOrder: i })
    }
    syncNow()
  }

  async function tickHabit(h: HabitView) {
    // shown at once (the same rule as below); the reload that the save triggers follows
    setHabits((list) => list.map((x) => (x.id !== h.id ? x : (() => {
      const doneToday = x.doneToday >= x.targetPerDay ? 0 : x.doneToday + 1
      return { ...x, doneToday, week: x.week.map((on, d) => (d === 6 ? doneToday >= x.targetPerDay : on)) }
    })())))
    const existing = await db.habitLogs.where('[habitId+date]').equals([h.id, today]).first()
    if (existing) {
      await patchAndQueue(db.habitLogs, 'habit_log', existing.id, { count: existing.count >= h.targetPerDay ? 0 : existing.count + 1 })
    } else {
      // Same id on every device for this habit + day (uuidFrom), so a first
      // check-in on two devices updates one log instead of creating two.
      await writeAndQueue(db.habitLogs, 'habit_log', { id: await uuidFrom(`log:${h.id}:${today}`), habitId: h.id, date: today, count: 1, deleted: 0, updatedAt: Date.now() })
    }
    // (the save announces the change, and Today reloads from it)
    syncNow()
  }

  const dateLabel = new Date().toLocaleDateString(lang === 'zh' ? 'zh-CN' : undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })

  const hello = greeting(t)
  const name = currentUser()
  const doneCount = tasks.filter((x) => x.state === 'done').length
  // time focused today: sessions dated today, on today's tasks and the
  // overdue ones (time from before sessions were kept counts on its due day)
  const focusedMin = [...tasks, ...overdue].reduce((n, x) => n + (minutesByDay(x).get(today) ?? 0), 0)
  const focused = focusedMin / 60
  // the evening: wrap up — what's still open, and is tomorrow planned?
  const openToday = tasks.filter((x) => x.state === 'open' || x.state === 'in_progress')
  const evening = new Date().getHours() >= 17
  const showWrap = evening && !wrapHidden && (openToday.length > 0 || overdue.length > 0 || tomorrowCount === 0)
  const hideWrap = () => { localStorage.setItem('planner_wrap_hidden', today); setWrapHidden(true) }
  const ago = (due: string) => {
    const n = Math.round((new Date(today + 'T00:00').getTime() - new Date(due + 'T00:00').getTime()) / 86400_000)
    return n === 1 ? t('today.yesterday') : t('today.daysAgo', { n })
  }
  const card = (task: Task, dropHint?: 'above' | 'below', prioMove?: PrioMove, fixed?: boolean, isNow?: boolean) => (
    <TodayCard
      task={task}
      now={isNow ? nowKicker(task) : undefined}
      dropHint={dropHint}
      prioMove={prioMove}
      fixed={fixed}
      proj={task.projectId ? projects[task.projectId] : undefined}
      why={task.isMit ? whyFor(task.goalId, goals)?.text : undefined}
      timingSince={timer?.taskId === task.id ? timer.startedAt : undefined}
      kbCounts={kbCounts}
      onToggle={() => toggleTask(task)}
      onEdit={() => setEditing(task)}
      t={t}
    />
  )
  // what's next: the next block that hasn't ended, else the top task, else the first open one
  const nowHM = new Date().toTimeString().slice(0, 5)
  const nextUp = openToday
    .filter((x) => x.timeBlockStart && (x.timeBlockEnd ?? x.timeBlockStart).slice(11, 16) > nowHM)
    .sort((a, b) => a.timeBlockStart!.localeCompare(b.timeBlockStart!))[0]
    ?? openToday.find((x) => x.isMit) ?? openToday[0]
  const streak = past && loaded ? streakOf(past, today, dayMark(tasks)) : null
  const streakTip = !streak ? '' : streak.current === 0 ? t('streak.startTip')
    : streak.atRisk ? t('streak.riskTip') : t('streak.tip', { best: streak.best })

  // the last 7 days' marks for the streak card (oldest first, today last)
  const marks: DayMark[] = Array.from({ length: 7 }, (_, i) => (i === 6 ? dayMark(tasks) : past?.get(addDays(today, i - 6)) ?? 'off'))


  // the Now card's line: Now · 10:00–10:30, Next · in 1h 10m, Top task, Anytime
  function nowKicker(task: Task): { kicker: string; live: boolean } {
    const span = task.timeBlockStart ? `${task.timeBlockStart.slice(11, 16)}${task.timeBlockEnd ? '–' + task.timeBlockEnd.slice(11, 16) : ''}` : ''
    if (!task.timeBlockStart) return { kicker: `${t('kpi.next')} · ${task.isMit ? t('kpi.topTask') : t('kpi.anytime')}`, live: false }
    const mins = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16))
    const start = mins(task.timeBlockStart), end = task.timeBlockEnd ? mins(task.timeBlockEnd) : start
    if (start > nowMin) return { kicker: `${t('kpi.next')} · ${span} · ${t('kpi.in', { time: hm((start - nowMin) / 60) })}`, live: false }
    // on now only while its block runs; a block that already ended is still next to do, without the live dot
    return end > nowMin ? { kicker: `${t('kpi.nowCap')} · ${span}`, live: true } : { kicker: `${t('kpi.next')} · ${span}`, live: false }
  }

  return (
    <div className="today-grid">
      <Hero greeting={`${hello}${name ? `, ${name}` : ''}`} dateLabel={`${dateLabel} · ${t('today.week', { n: isoWeek(today) })}`} />
      <div className="today-main">
        <Kpis done={doneCount} total={tasks.length} focusedMin={focusedMin}
          streak={streak} streakTip={streakTip} marks={marks} mom={mom} t={t}
          brief={{
            text: aiBrief ?? (loaded ? briefingText(tasks, overdue.length, t) : ''),
            typeKey: aiBrief ? briefKey ?? `ai:${aiBrief}` : loaded ? 'rule' : 'loading',
            ai: !!aiBrief, canRefresh: aiEnabled(), loading: briefState === 'loading', onRefresh: () => generateBrief(true),
          }} />
        <div className="ga-ask"><AskBar /></div>
        {reminders.length > 0 && (
          <div className="card reminder-banner ga-rem">
            <div className="lbl"><span className="reminder-bell"><Icon name="bell" size={14} strokeWidth={2.2} /></span> {t('today.reminders')}</div>
            {reminders.map(({ task, daysUntilDue }, i) => (
              <button
                key={task.id}
                type="button"
                className="reminder-row"
                style={{ animationDelay: `${i * 70}ms` }}
                onClick={() => setEditing(task)}
              >
                <span className="reminder-title">{task.title}</span>
                <span className={`reminder-tag ${daysUntilDue === 0 ? 'due-today' : 'due-tomorrow'}`}>
                  {daysUntilDue === 0 ? t('today.dueToday') : daysUntilDue === 1 ? t('today.dueTomorrow') : t('today.dueInDays', { n: daysUntilDue })}
                </span>
              </button>
            ))}
          </div>
        )}
        <TaskList
          tasks={tasks} overdue={overdue} view={view} onView={pickView} nowId={view === 'time' ? nextUp?.id : undefined}
          showWrap={showWrap} wrapOpen={openToday.length + overdue.length} tomorrowCount={tomorrowCount} doneCount={doneCount} focused={focused}
          overdueOpen={overdueOpen} onOverdueOpen={setOverdueOpen} showAllOverdue={showAllOverdue} onShowAllOverdue={setShowAllOverdue}
          ago={ago} sensors={sensors} card={card}
          onToggle={toggleTask} onEdit={setEditing} onMoveToday={moveToToday}
          onDragEnd={handleDragEnd} onCommitPriority={commitPriority}
          onPlan={() => setPlanning(true)} onHideWrap={hideWrap}
        />
      </div>
      <div className="today-side">
        <BriefPanel />
        {/* the Today video / Now Playing (the player floats over this slot) */}
        <HeroVideoSlot />
        {/* the day on an hour grid */}
        <div className="ga-sched">
          <div className="section-h sched-sh">{t('sched.title')}<SchedColorPick value={schedColor} onChange={setSchedColor} /></div>
          <DaySchedule tasks={tasks} now={nowMin} projects={projects} onOpen={setEditing} color={schedColor} />
        </div>
        {/* Habits and year goals, half and half (2026-11-29, the owner's ask) */}
        <HabitsGoals
          habits={habits}
          onTick={tickHabit}
          onOpen={(h) => navigate(`/habits/${h.id}`)}
          onAdd={() => setEditingHabit('new')}
          best={mom.streakHabit ? { name: mom.streakHabit.name, emoji: cleanEmoji(mom.streakHabit.emoji, mom.streakHabit.name), n: mom.streak } : undefined}
          onBest={() => mom.streakHabit && navigate(`/habits/${mom.streakHabit.id}`)}
        />
      </div>
      {editing && <TaskForm task={editing} onClose={() => setEditing(null)} />}
      {planning && <PlanTomorrow summary={{ done: doneCount, total: tasks.length, focusedMin }} onClose={() => setPlanning(false)} />}
      {sweep && (
        <DayDone done={doneCount} focusedMin={focusedMin} streak={streak?.current ?? 0}
          moves={movedOn(today)}
          onPlan={() => { setSweep(false); setPlanning(true) }} onClose={() => setSweep(false)} />
      )}
      {editingHabit && (
        <HabitEdit habit={editingHabit === 'new' ? null : editingHabit} onClose={() => setEditingHabit(null)} />
      )}
    </div>
  )
}
