// Task operations shared by screens.
import { db, patchAndQueue, rollRecurringTasks, type Task } from '../db/db'
import { syncNow, syncSettled } from '../sync/engine'

/** The Daily Brief app (Work_Management_System) shares this Supabase account:
    its "Take" creates Planner tasks through sync_push, with source
    'daily-brief' (contract v3) and a footer line in the notes ("— Daily
    Brief · …"; its first version wrote "— from Daily Brief"). Either one
    marks a task as one of its items: source still holds when the owner
    deletes the footer, and the footer covers tasks taken before source. */
export const DAILY_BRIEF_URL = 'https://yapseng98.github.io/Work_Management_System/'
const BRIEF_FOOTER = /^— (from )?Daily Brief\b/m
export const fromDailyBrief = (task: Pick<Task, 'notes' | 'source'>): boolean =>
  task.source === 'daily-brief' || BRIEF_FOOTER.test(task.notes ?? '')

/** Extract a time ("6am") and duration ("2h") from free text — the quick-add
    convenience. Returns the cleaned title plus any values found. */
export function parseExtras(input: string) {
  let title = input.trim()
  let time: string | undefined
  let hours: number | undefined
  const t = title.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i)
  if (t) {
    let h = parseInt(t[1], 10) % 12
    if (t[3].toLowerCase() === 'pm') h += 12
    time = `${String(h).padStart(2, '0')}:${t[2] ?? '00'}`
    title = title.replace(t[0], '').trim()
  }
  const d = title.match(/\b(\d+(?:\.\d+)?)h\b/i)
  if (d) {
    hours = parseFloat(d[1])
    title = title.replace(d[0], '').trim()
  }
  return { title, time, hours }
}

/** Move tasks to `day` (keeping their time of day), after what's there. */
export async function moveTasksTo(list: Task[], day: string) {
  const there = await db.tasks.where('due').equals(day).and((x) => !x.deleted).toArray()
  let order = Math.max(-1, ...there.map((x) => x.sortOrder ?? 0))
  for (const task of list) {
    const patch: Partial<Task> = { due: day, sortOrder: ++order }
    if (task.timeBlockStart) patch.timeBlockStart = day + task.timeBlockStart.slice(10, 16)
    if (task.timeBlockEnd) patch.timeBlockEnd = day + task.timeBlockEnd.slice(10, 16)
    await patchAndQueue(db.tasks, 'task', task.id, patch)
  }
  syncNow()
}

/** A repeat was just saved: make its day for today now (QA S-2), once the
    sync that save started has settled — capped at 10 s, as at launch
    (db.ts startRecurringLoop). Rolled from what this device had before the
    pull, a day skipped or a repeat stopped on another device meanwhile would
    be made again, and come back on every device (code review S3,
    2026-12-23). Offline or in the demo there's no sync to wait for. */
export async function rollAfterSave(): Promise<void> {
  await Promise.race([syncSettled(), new Promise((r) => setTimeout(r, 10_000))])
  await rollRecurringTasks({ fresh: true })
  syncNow()
}
