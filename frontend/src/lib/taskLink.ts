// The link that opens one task: #/task/<id>, plus ?focus=1 (or &focus=1, the
// way Knowledge writes it) to start the focus timer on it. Knowledge's "Open
// in Planner" and "Start focus" use it (docs/linking-contract.md). Like the
// add link, a link alone changes nothing else: no task is made or edited, and
// a focus already running on another task is left alone.
import { db, type Task } from '../db/db'
import { syncNow, syncSettled } from '../sync/engine'
import { focusState, openFocus } from './focus'
import { runningTimer } from './timer'
import { showToast } from './toast'
import { tr } from './i18n'

export interface TaskLink { id: string; focus: boolean }

/** The task link in a route (HashRouter's pathname + search), or null. */
export function parseTaskLink(pathname: string, search: string): TaskLink | null {
  const m = /^\/task\/([^/?&]*)(.*)$/.exec(pathname)
  if (!m) return null
  let id = ''
  try {
    id = decodeURIComponent(m[1])
  } catch {
    // a broken escape: no such task
  }
  return { id, focus: /(?:^|[?&])focus=1(?:&|$)/.test(m[2] + search) }
}

// task ids: uuids (crypto.randomUUID / uuidFrom), or the old fallback's digits
const ID_RE = /^[A-Za-z0-9._-]{1,80}$/
const note = (text: string): void => { showToast({ kind: 'note', text }) }

/** Show the linked task: its sheet (`open`), or with `focus` the focus timer
    on it. A task that isn't on this device yet (a fresh install, a session
    just planned) waits for a fresh sync — 10 s at most, as at launch. The
    sync is asked for here: in a Planner already open, none may be under way
    (code review, 2026-12-24); one that is gets a follow-up run. */
export async function openTaskLink(link: TaskLink, open: (task: Task) => void): Promise<void> {
  if (!ID_RE.test(link.id)) return note(tr('link.taskMissing'))
  let task = await db.tasks.get(link.id)
  if (!task) {
    syncNow().catch(() => {})
    await Promise.race([syncSettled(), new Promise((r) => setTimeout(r, 10_000))])
    task = await db.tasks.get(link.id)
  }
  if (!task) return note(tr('link.taskMissing'))
  if (task.deleted) return note(tr('link.taskDeleted'))
  if (!link.focus) return open(task)
  if (task.state !== 'open' && task.state !== 'in_progress') {
    open(task)
    return note(tr('link.focusDone'))
  }
  const busy = focusState() ?? runningTimer()
  if (busy && busy.taskId !== task.id) {
    open(task)
    return note(tr('link.focusBusy', { title: busy.title }))
  }
  await openFocus(task)
}
