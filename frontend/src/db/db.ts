import Dexie, { type Table } from 'dexie'
import { SYNC_FIELDS, diffRecord, applyAttachmentOps, filledFields, type SyncTable } from '../sync/fields'
import { freshChecklist, live, type CheckItem, type FocusEntry } from '../lib/items'
import { isLegacy, parseRule, nextAfter, occursOn } from '../lib/repeat'

// The device's own copy of the planner (IndexedDB via Dexie): every screen
// reads and writes here, and the sync engine (sync/engine.ts) pushes and
// pulls the changes to Supabase in the background. `id` is the record's
// uuid, the same on every device and on the server; `rev` is the server's
// revision this copy matches; `deleted` is the tombstone (Recently deleted).
// `sysId` is the server row's own id (sys_id), set by the first push or pull.

export type TaskState = 'open' | 'in_progress' | 'done' | 'cancelled'

export interface Task {
  id: string
  sysId?: string
  title: string
  notes?: string
  state: TaskState
  /** 1 critical … 5 optional */
  priority: number
  /** YYYY-MM-DD */
  due?: string
  timeBlockStart?: string // ISO datetime
  timeBlockEnd?: string
  estimatedHours?: number
  actualHours?: number
  goalId?: string
  projectId?: string
  isMit?: boolean
  /** Manual drag order within a day / board column. Lower = higher up. */
  sortOrder?: number
  /** In-app reminder: surface this task on Today this many days before it's
      due (0 = the due day itself). Undefined = no reminder. */
  reminderDaysBefore?: number
  /** If set, this task repeats: once its due date's next scheduled
      occurrence has arrived, a NEW row is generated (see rollRecurringTasks)
      rather than this row being mutated — this row stays as history.
      'daily' | 'weekly' | 'monthly', or a custom rule (lib/repeat.ts: every
      weekday, every 2 weeks on Tue + Thu, the last Friday, …). */
  recurrence?: string
  /** Links every occurrence of a recurring task together. Set to the first
      occurrence's own id when recurrence is first turned on. */
  seriesId?: string
  /** Steps inside the task (subtasks). Merges item by item across devices
      (lib/items.ts) — change it with editTaskList, never from a screen's copy. */
  checklist?: CheckItem[]
  /** Focus-timer sessions, per day (lib/timer.ts) — for time-per-day stats. */
  focusLog?: FocusEntry[]
  /** Which app made the task ('daily-brief', 'kb' = Knowledge, 'biztrack';
      unset = made here) and that app's own id for it — docs/linking-contract.md.
      Set by that app through sync_push; never copied (a copy is the owner's
      own), nor onto a repeat's new or skipped days (rollRecurringTasks,
      skipOccurrence; versions before 2026-12-24 did, so old days may carry
      them — kbCounts counts a part once). */
  source?: string
  sourceRef?: string
  /** When this task last entered state 'done' (cleared if it leaves 'done'
      again). Local-only — not in sync/engine.ts's SYNC_FIELDS, since there's
      no matching ServiceNow column — so it's a per-device approximation of
      completion time, used for velocity/analytics with updatedAt as the
      fallback on records that predate this field or arrived from another
      device without it. Set this via nextCompletedAt(), never directly. */
  completedAt?: number
  deleted: 0 | 1
  updatedAt: number
  /** Server revision this copy is based on (local-only, from sync). */
  rev?: number
}

/** Stamps or clears Task.completedAt for a state transition — call at every
    site that changes task.state so 'done' timestamps (and therefore
    project-velocity stats) stay correct: entering 'done' stamps now (unless
    already done, which keeps the original time), leaving it clears it. */
export function nextCompletedAt(
  prevState: TaskState, prevCompletedAt: number | undefined, nextState: TaskState,
): number | undefined {
  if (nextState !== 'done') return undefined
  return prevState === 'done' ? prevCompletedAt : Date.now()
}

/** Order tasks by manual sortOrder, then time block, then id (stable). */
export function byOrder(a: Task, b: Task): number {
  const ao = a.sortOrder ?? 0
  const bo = b.sortOrder ?? 0
  if (ao !== bo) return ao - bo
  const at = a.timeBlockStart ?? 'z'
  const bt = b.timeBlockStart ?? 'z'
  if (at !== bt) return at.localeCompare(bt)
  return a.id.localeCompare(b.id)
}

export interface Habit {
  id: string
  sysId?: string
  name: string
  emoji: string
  frequency: 'daily' | 'weekly'
  targetPerDay: number
  active: 0 | 1
  deleted: 0 | 1
  updatedAt: number
  /** Server revision this copy is based on (local-only, from sync). */
  rev?: number
}

export interface HabitLog {
  id: string
  sysId?: string
  habitId: string
  /** YYYY-MM-DD */
  date: string
  count: number
  deleted: 0 | 1
  updatedAt: number
  /** Server revision this copy is based on (local-only, from sync). */
  rev?: number
}

export type GoalType = 'vision' | 'year' | 'quarter' | 'month' | 'week'

export interface Goal {
  id: string
  sysId?: string
  title: string
  type: GoalType
  parentId?: string
  lifeArea?: string
  whyItMatters?: string
  progress: number
  /** progress is set by hand (2026-12-01, the owner: "I need to adjust the
      percentage and can't" — tasks not made yet mustn't read as 100%): the
      roll-up leaves it alone; it still counts in its parent's */
  progressManual?: 0 | 1
  status: 'not_started' | 'in_progress' | 'at_risk' | 'completed' | 'abandoned'
  targetDate?: string
  deleted: 0 | 1
  updatedAt: number
  /** Server revision this copy is based on (local-only, from sync). */
  rev?: number
}

export type ProjectColor = 'coral' | 'green' | 'blue' | 'purple' | 'teal' | 'gray'

export interface Project {
  id: string
  sysId?: string
  title: string
  color: ProjectColor
  archived: 0 | 1
  deleted: 0 | 1
  updatedAt: number
  /** Server revision this copy is based on (local-only, from sync). */
  rev?: number
}

export interface Review {
  id: string
  sysId?: string
  type: 'daily' | 'weekly' | 'monthly' | 'yearly'
  periodStart: string
  periodEnd: string
  wins?: string
  failures?: string
  lesson?: string
  mood?: 'great' | 'good' | 'okay' | 'bad'
  energy?: number
  nextPriorities?: string
  /** Screenshots/files — same inline shape as a sketch note's attachments. */
  attachments?: NoteAttachment[]
  deleted: 0 | 1
  updatedAt: number
  /** Server revision this copy is based on (local-only, from sync). */
  rev?: number
}

/** A sketch note is either hand-drawn or typed. Payloads can run large (a
    canvas PNG dataUrl is 10-500KB of base64) — synced anyway, since Postgres
    text/jsonb columns have no meaningful size ceiling (unlike ServiceNow's
    ~4000-char field cap, which is why this was local-only before). The
    push/pull pipeline still moves the WHOLE record on every change, same as
    every other table — fine at personal-app scale. */
export interface NoteAttachment {
  id: string
  name: string
  /** MIME type, e.g. 'application/pdf' — used to pick the chip icon. */
  type: string
  /** Inline content. Empty for a stored file (see `stored`). */
  dataUrl: string
  /** 1 = the file lives in Supabase Storage at "<user id>/<id>" (and in the
      local `files` table on devices that have it); see lib/files.ts. */
  stored?: 1
  /** Bytes — shown on the chip for stored files. */
  size?: number
}

/** Local copy of a stored attachment's file. `pending` = not uploaded yet.
    Written as raw bytes (`data` + `type`): Safari/WebKit can refuse to put a
    Blob into IndexedDB ("Error preparing Blob/File data to be stored"),
    while ArrayBuffers always work. `blob` is from copies saved before that. */
export interface LocalFile {
  id: string
  data?: ArrayBuffer
  type?: string
  blob?: Blob
  pending: 0 | 1
  /** Where an unfinished resumable upload continues (lib/files.ts). */
  uploadUrl?: string
}

export interface SketchFolder {
  id: string
  sysId?: string
  name: string
  /** The folder this one sits inside; undefined = top level. */
  parentId?: string
  /** Cover banner on the folder page (image data URL). */
  cover?: string
  /** Cover's vertical focus point, 0-100 (CSS background-position-y %). */
  coverY?: number
  /** Banner height as % of its width; undefined = default fixed height. */
  coverH?: number
  deleted: 0 | 1
  updatedAt: number
  /** Server revision this copy is based on (local-only, from sync). */
  rev?: number
}

export interface DrawingNote {
  id: string
  sysId?: string
  title: string
  /** Missing on records saved before typed notes existed — treat as 'draw'. */
  kind?: 'draw' | 'text'
  /** kind='draw' */
  dataUrl?: string
  /** kind='text' */
  text?: string
  /** kind='text' — 'html' means `text` is rich-editor HTML; missing means a
      plain-text note saved before rich text existed. Content-sniffing to
      tell them apart isn't safe: plain text can itself contain '<word>'
      substrings (placeholders like <guid>, comparisons like a < b) that
      would be mistaken for markup and silently dropped when rendered. */
  format?: 'html'
  /** kind='text' — non-image files attached to the note, shown as chips
      below the editor. */
  attachments?: NoteAttachment[]
  /** Groups this note under a SketchFolder; undefined = ungrouped. */
  folderId?: string
  /** Kept first in the Sketches list. */
  pinned?: boolean
  /** Missing on records saved before soft-delete existed — treat as 0. */
  deleted?: 0 | 1
  updatedAt: number
  /** Server revision this copy is based on (local-only, from sync). */
  rev?: number
}

export interface OutboxEntry {
  seq?: number
  table: SyncTable
  recordId: string
  editedAt: number
  /** Synced fields this write changed (for a new record: the ones it fills).
      Missing on entries queued by app versions before field-level sync —
      those push the whole record (last write wins). */
  fields?: string[]
  /** Attachment ids this write added/replaced, and removed. */
  attUp?: string[]
  attRm?: string[]
}

export interface Meta {
  key: string
  value: string
}

class PlannerDB extends Dexie {
  tasks!: Table<Task, string>
  habits!: Table<Habit, string>
  habitLogs!: Table<HabitLog, string>
  goals!: Table<Goal, string>
  reviews!: Table<Review, string>
  projects!: Table<Project, string>
  drawings!: Table<DrawingNote, string>
  folders!: Table<SketchFolder, string>
  files!: Table<LocalFile, string>
  outbox!: Table<OutboxEntry, number>
  meta!: Table<Meta, string>

  constructor() {
    super('planner')
    this.version(1).stores({
      tasks: 'id, due, state, goalId, updatedAt',
      habits: 'id, active, updatedAt',
      habitLogs: 'id, habitId, date, [habitId+date], updatedAt',
      goals: 'id, type, parentId, updatedAt',
      reviews: 'id, type, periodStart, updatedAt',
      outbox: '++seq, table, recordId',
      meta: 'key',
    })
    // v2: adds Project entity + task->project link (Board feature). Existing
    // stores not restated here carry forward unchanged; no .upgrade() needed
    // since `projects` starts empty and `Task.projectId` is optional.
    this.version(2).stores({
      tasks: 'id, due, state, projectId, goalId, updatedAt',
      projects: 'id, archived, updatedAt',
    })
    // v3: adds DrawingNote (Sketches feature). Local-only at the time —
    // deliberately not in the outbox table set, so it never entered the
    // sync pipeline. Superseded by v4 below.
    this.version(3).stores({
      drawings: 'id, updatedAt',
    })
    // v4: Sketches gains sync (see DrawingNote's doc comment) and a folder
    // view — SketchFolder is new, and drawings gains an indexed folderId
    // for per-folder queries. No .upgrade() needed: existing drawings rows
    // simply have folderId/deleted undefined, which reads as "ungrouped,
    // not deleted" everywhere that matters.
    this.version(4).stores({
      drawings: 'id, folderId, updatedAt',
      folders: 'id, updatedAt',
    })
    // v5: no schema change — one-time cleanup of nulls that earlier pulls
    // wrote into records (Postgres empties came back as null instead of a
    // missing key; see the pull in sync/engine.ts, which now strips them).
    // A null reminderDaysBefore made tasks reopen as "remind on due day".
    this.version(5).stores({}).upgrade(async (tx) => {
      for (const name of ['tasks', 'habits', 'habitLogs', 'goals', 'reviews', 'projects', 'drawings', 'folders']) {
        await tx.table(name).toCollection().modify((rec: Record<string, unknown>) => {
          for (const k of Object.keys(rec)) if (rec[k] === null) delete rec[k]
        })
      }
    })
    // v6: local copies of attachment files kept in Supabase Storage.
    this.version(6).stores({ files: 'id, pending' })
  }
}

export const db = new PlannerDB()

export const uuid = () =>
  crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`

/** A UUID derived from `key` (same key → same id on every device). Used for
    generated recurring occurrences: two devices rolling a series forward on
    the same morning then produce the *same* row instead of two duplicates. */
export async function uuidFrom(key: string): Promise<string> {
  if (!crypto.subtle) return uuid()
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))).slice(0, 16)
  h[6] = (h[6] & 0x0f) | 0x50 // version 5-style (name-based)
  h[8] = (h[8] & 0x3f) | 0x80 // RFC 4122 variant
  const x = [...h].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`
}

const EMOJI_RE = /\p{Extended_Pictographic}/u
const EMOJI_GUESS: [RegExp, string][] = [
  [/water|drink|hydrat/i, '💧'],
  [/read|book/i, '📖'],
  [/exerc|gym|run|workout|walk/i, '🏃'],
  [/sleep|bed|rest/i, '😴'],
  [/medit|calm|breath/i, '🧘'],
  [/eat|meal|food|diet/i, '🥗'],
  [/journal|write|note/i, '✍️'],
  [/vitamin|pill|med/i, '💊'],
  [/stretch|yoga/i, '🤸'],
]
/** A habit's stored emoji may be corrupted (old ServiceNow round-trip bug).
    Show a real emoji regardless: the stored one if valid, else a guess from
    the name, else a neutral marker. */
export function cleanEmoji(emoji?: string, name = ''): string {
  if (emoji && EMOJI_RE.test(emoji)) return emoji
  for (const [re, e] of EMOJI_GUESS) if (re.test(name)) return e
  return '✅'
}

/** Local-date YYYY-MM-DD. (toISOString would shift the date for TZs ahead
    of UTC between midnight and ~08:00 — tasks would log to yesterday.) */
export const todayStr = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** YYYY-MM-DD `n` days after `ymd` (negative = before), in local time. */
export function addDays(ymd: string, n: number): string {
  const d = new Date(ymd + 'T00:00')
  d.setDate(d.getDate() + n)
  return todayStr(d)
}

/** Open tasks from the last two weeks show on Today until they're done or
    moved — left behind on their old date, they used to vanish from view.
    Older ones count as dropped (still on their day in Plan / Board): years
    of never-ticked tasks mustn't bury today. Repeating tasks are left out:
    their next occurrence is already on its own day. */
export const OVERDUE_DAYS = 14
/** How long Recently deleted keeps things (lib/bin.ts; the pull keeps
    tombstones that recent, sync/engine.ts). */
export const BIN_MS = 30 * 86_400_000
export const isOpenOneOff = (x: Task) =>
  !x.deleted && (x.state === 'open' || x.state === 'in_progress') && !x.recurrence && !x.seriesId

/** Fired after any local write or applied sync pull; screens reload on it. */
export const CHANGED = 'planner:changed'
/** A sync brought task changes from the server (sync/engine.ts). */
export const TASKS_PULLED = 'planner:tasks-pulled'
/** Open a project on the Board (search's project results) — also when the Board is already open. */
export const OPEN_PROJECT = 'planner:open-project'
export const notifyChange = () => {
  window.dispatchEvent(new CustomEvent(CHANGED))
  relayChange()
}

// Other tabs of the app on this device share its database but not its window
// events: without a relay, a task added in one tab stayed missing from the
// other until a reload (QA S-1, 2026-12-23). Each change is passed on — at
// most once per turn of the event loop, a burst (a drag saving each task's
// order) as one — through a BroadcastChannel, or a localStorage key's
// `storage` event where there's no BroadcastChannel (Safari before 15.4).
// The other tab only reloads what it shows (CHANGED, never relayed back);
// its sync engine doesn't listen to CHANGED, so it never pushes this tab's
// queue twice. Sent after the write has committed (notifyChange's callers).
const RELAY = 'planner:changed'
const relay = typeof window !== 'undefined' && typeof BroadcastChannel === 'function' ? new BroadcastChannel(RELAY) : null
let relayQueued = false
function relayChange() {
  if (relayQueued) return
  relayQueued = true
  setTimeout(() => {
    relayQueued = false
    try {
      if (relay) relay.postMessage(1)
      else localStorage.setItem(RELAY, `${Date.now()} ${Math.random()}`)
    } catch {
      // storage blocked or full: the other tab catches up on its next load
    }
  }, 0)
}
if (relay) relay.onmessage = () => window.dispatchEvent(new CustomEvent(CHANGED))
else if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === RELAY) window.dispatchEvent(new CustomEvent(CHANGED)) })
}

/** Run `fn` whenever local data changes (CHANGED) — one run at a time.
    Changes that land while it runs make it run once more afterwards, so a
    burst (a drag saving each task's order, a sync bringing in 200 records)
    reloads a screen once or twice instead of once per record, and two loads
    never race to set the screen. Returns the unsubscribe. */
export function onChanged(fn: () => unknown): () => void {
  let running = false, again = false, timer = 0, off = false
  const schedule = () => { if (!timer && !off) timer = window.setTimeout(run, 0) }
  async function run() {
    timer = 0
    if (off) return
    if (running) { again = true; return }
    running = true
    try {
      await fn()
    } finally {
      running = false
      if (again) { again = false; schedule() }
    }
  }
  window.addEventListener(CHANGED, schedule)
  return () => { off = true; window.removeEventListener(CHANGED, schedule); window.clearTimeout(timer) }
}

type SyncRecord = { id: string; updatedAt: number; attachments?: NoteAttachment[] }

/** Save a NEW record (or, rarely, a whole record) and queue it for sync.
    For an existing record only the fields that differ from what's stored
    are queued — but any screen holding a copy that may be out of date (a
    form opened a while ago, a list loaded before a sync) must use
    patchAndQueue instead, or it would write its old values back. */
export async function writeAndQueue<T extends SyncRecord>(
  table: Table<T, string>,
  tableName: SyncTable,
  record: T,
  /** derived: a record the app generated (a repeat), not one the user made.
      onlyNew: leave a record that's already here (or deleted) as it is. */
  opts: { derived?: boolean; onlyNew?: boolean } = {},
) {
  let wrote = true
  await db.transaction('rw', table, db.outbox, async () => {
    const cur = await table.get(record.id)
    if (cur && opts.onlyNew) { wrote = false; return }
    await table.put(record)
    if (cur) {
      const d = diffRecord(tableName, cur, record)
      if (d.fields.length) await db.outbox.add({ table: tableName, recordId: record.id, editedAt: record.updatedAt, ...d })
    } else {
      await db.outbox.add({
        table: tableName, recordId: record.id, editedAt: record.updatedAt,
        fields: filledFields(tableName, record, opts.derived), attUp: (record.attachments ?? []).map((a) => a.id), attRm: [],
      })
    }
  })
  if (wrote) notifyChange()
}

/** Signing in on a device that ran the offline demo: the sample content it
    was seeded with isn't the account's. Drop what nobody touched (no
    queued change) — plus anything generated from it (repeats of a sample
    task, check-ins of a sample habit) — and keep what was made or changed
    here, which then syncs into the account. */
export async function discardUntouchedDemoData() {
  const tables = [
    ['task', db.tasks], ['habit', db.habits], ['habit_log', db.habitLogs], ['goal', db.goals],
    ['review', db.reviews], ['project', db.projects], ['drawing', db.drawings], ['folder', db.folders],
  ] as unknown as [SyncTable, Table<{ id: string; seriesId?: string; habitId?: string }, string>][]
  await db.transaction('rw', [...tables.map(([, t]) => t), db.outbox, db.meta], async () => {
    const queued = await db.outbox.toArray()
    const touched = new Set(queued.map((e) => `${e.table}:${e.recordId}`))
    const gone = new Set<string>()
    for (const [name, table] of tables) {
      for (const r of await table.toArray()) if (!touched.has(`${name}:${r.id}`)) gone.add(r.id)
    }
    for (const [name, table] of tables) {
      const drop = (await table.toArray()).filter((r) => gone.has(r.id)
        || (name === 'task' && !!r.seriesId && gone.has(r.seriesId))
        || (name === 'habit_log' && !!r.habitId && gone.has(r.habitId)))
      for (const r of drop) gone.add(r.id)
      await table.bulkDelete(drop.map((r) => r.id))
    }
    await db.outbox.bulkDelete(queued.filter((e) => gone.has(e.recordId)).map((e) => e.seq!))
    await db.meta.delete('seeded')
  })
}

export interface AttachmentOps {
  /** Attachments to add, or replace by id. */
  up?: NoteAttachment[]
  /** Attachment ids to remove. */
  rm?: string[]
}

/** Change some fields of a stored record and queue exactly those changes.
    The patch is applied to the record as it is in the database NOW (not to
    whatever copy the screen loaded), so changes another device synced in
    the meantime are kept. Attachments change only through `att` (adds /
    removals by id) — never by passing a whole list, which could drop files
    another device added. Returns the saved record (undefined if it doesn't
    exist); a patch that changes nothing writes and queues nothing. The
    patch can be a function of the record as stored (e.g. a list to add to).
    Not for use inside another transaction: the change notice must go out
    after it has committed. */
export async function patchAndQueue<T extends SyncRecord>(
  table: Table<T, string>,
  tableName: SyncTable,
  id: string,
  patchOrFn: Partial<Omit<T, 'attachments'>> | ((cur: T) => Partial<Omit<T, 'attachments'>> | undefined),
  att?: AttachmentOps,
): Promise<T | undefined> {
  let r: { saved?: T; changed: boolean } = { changed: false }
  await db.transaction('rw', table, db.outbox, async () => {
    r = await patchInTx(table, tableName, id, patchOrFn, att)
  })
  if (r.changed) notifyChange()
  return r.saved
}

/** patchAndQueue's work, inside a transaction the caller already holds (on
    `table` and db.outbox) — so several records change in one write, all or
    nothing. The caller sends notifyChange() once it has committed. */
async function patchInTx<T extends SyncRecord>(
  table: Table<T, string>,
  tableName: SyncTable,
  id: string,
  patchOrFn: Partial<Omit<T, 'attachments'>> | ((cur: T) => Partial<Omit<T, 'attachments'>> | undefined),
  att?: AttachmentOps,
): Promise<{ saved?: T; changed: boolean }> {
  const cur = await table.get(id)
  if (!cur) return { changed: false }
  const patch = typeof patchOrFn === 'function' ? patchOrFn(cur) : patchOrFn
  if (!patch) return { saved: cur, changed: false }
  const next = { ...cur, ...patch } as T
  if (att) next.attachments = applyAttachmentOps(cur.attachments ?? [], att.up ?? [], att.rm ?? [])
  const d = diffRecord(tableName, cur, next)
  const synced = new Set(SYNC_FIELDS[tableName])
  const localOnly = Object.keys(patch).some((k) => !synced.has(k) && k !== 'updatedAt' &&
    JSON.stringify((cur as Record<string, unknown>)[k]) !== JSON.stringify((patch as Record<string, unknown>)[k]))
  if (!d.fields.length && !localOnly) return { saved: cur, changed: false }
  next.updatedAt = Date.now()
  await table.put(next)
  if (d.fields.length) await db.outbox.add({ table: tableName, recordId: id, editedAt: next.updatedAt, ...d })
  return { saved: next, changed: true }
}

/** Change a task's checklist or focus sessions, starting from the list as
    stored now (in the save's own transaction, so a sync landing meanwhile
    isn't lost). Items another device changed stay as they are: the server
    merges the list item by item. */
export function editTaskList<K extends 'checklist' | 'focusLog'>(
  id: string,
  field: K,
  fn: (list: NonNullable<Task[K]>) => Task[K],
): Promise<Task | undefined> {
  return patchAndQueue(db.tasks, 'task', id, (cur) => {
    const next = fn((cur[field] ?? []) as NonNullable<Task[K]>)
    // no list, and still none: nothing to save
    if (!cur[field] && !(next as unknown[] | undefined)?.length) return undefined
    return { [field]: next } as Partial<Task>
  })
}

/** The day after `date` a series repeats on — null: a repeat this version
    doesn't understand (made by a newer one), so nothing is made for it. The
    first three kinds keep their old arithmetic exactly (older app versions
    roll the same days); custom rules come from lib/repeat.ts, read from the
    series' latest day. */
function nextDay(latest: Task, date: string): string | null {
  if (isLegacy(latest.recurrence)) return nextOccurrence(date, latest.recurrence as 'daily')
  const r = parseRule(latest.recurrence, latest.due!)
  return r ? nextAfter(r, date) : null
}

function nextOccurrence(date: string, recurrence: 'daily' | 'weekly' | 'monthly'): string {
  const d = new Date(date + 'T00:00')
  if (recurrence === 'daily') {
    d.setDate(d.getDate() + 1)
  } else if (recurrence === 'weekly') {
    d.setDate(d.getDate() + 7)
  } else {
    // Naive d.setMonth(d.getMonth() + 1) overflows for day-of-month 29-31 in
    // a shorter target month — Jan 31 lands on Mar 2/3, silently skipping
    // February's occurrence entirely, rather than clamping to Feb 28/29.
    // Reset to day 1 before changing the month so the month itself can't
    // overflow, then clamp the day to whatever the target month actually has.
    const originalDay = d.getDate()
    d.setDate(1)
    d.setMonth(d.getMonth() + 1)
    const daysInTargetMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
    d.setDate(Math.min(originalDay, daysInTargetMonth))
  }
  return todayStr(d)
}

/** The latest (most recent due date) row in each still-recurring series —
    "still recurring" meaning that latest row has `recurrence` set. Shared by
    rollRecurringTasks (decides whether to generate the next real row) and
    the Plan screens (decide which future days to preview a repeat on). */
export async function activeRecurringSeries(): Promise<Task[]> {
  const latest: Task[] = []
  for (const rows of (await seriesRows()).values()) {
    const l = lastDay(rows)
    if (l?.recurrence && l.due && (!l.deleted || isSkip(l))) latest.push(l)
  }
  return latest
}

/** A skipped day of a repeating task ("Only this day", or Skip this day on
    Plan): deleted and marked cancelled. The series goes on from it. A day
    deleted any other way — every delete before 2026-10-27, when there was
    no choice — means the task was deleted: if it's the series' last day, the
    repeat is over. */
export const isSkip = (t: Task) => !!t.deleted && t.state === 'cancelled'
const SKIP = { deleted: 1, state: 'cancelled' } as const

async function seriesRows(): Promise<Map<string, Task[]>> {
  const bySeries = new Map<string, Task[]>()
  for (const t of await db.tasks.filter((x) => !!x.seriesId).toArray()) {
    const arr = bySeries.get(t.seriesId!) ?? []
    arr.push(t)
    bySeries.set(t.seriesId!, arr)
  }
  return bySeries
}

/** A series' newest day as far as repeating goes: deleted days count (a
    skip, or the delete that ended it), except ones ahead of today — skipped
    in advance, they only take out that day. */
function lastDay(rows: Task[]): Task | undefined {
  const today = todayStr()
  const counted = rows.filter((r) => !r.deleted || (r.due ?? '') <= today)
  if (!counted.length) return undefined
  return counted.reduce((a, b) => ((a.due ?? '') > (b.due ?? '') ? a : b))
}

/** End a repeating series from `from` (YYYY-MM-DD): days from then on that
    aren't done are deleted, and every day — deleted ones too — loses the
    repeat, so nothing previews or comes back. Earlier days stay as history. */
export async function endSeries(seriesId: string, from: string, alsoDelete?: string): Promise<void> {
  for (const r of await db.tasks.filter((x) => x.seriesId === seriesId).toArray()) {
    const drop = !r.deleted && (r.id === alsoDelete || ((r.due ?? '') >= from && r.state !== 'done'))
    if (drop) await patchAndQueue(db.tasks, 'task', r.id, { deleted: 1, recurrence: undefined })
    else if (r.recurrence) await patchAndQueue(db.tasks, 'task', r.id, { recurrence: undefined })
  }
}

/** Skip one future day of a repeating series (from its preview on Plan): a
    deleted occurrence with that day's id, so the day neither previews nor
    gets created when it comes. */
export async function skipOccurrence(latest: Task, day: string): Promise<void> {
  const id = await uuidFrom(`${latest.seriesId}:${day}`)
  if (await db.tasks.get(id)) {
    await patchAndQueue(db.tasks, 'task', id, SKIP)
    return
  }
  const time = (iso?: string) => (iso ? `${day}T${iso.slice(11, 16)}` : undefined)
  await writeAndQueue(db.tasks, 'task', {
    ...latest, id, sysId: undefined, rev: undefined, due: day,
    timeBlockStart: time(latest.timeBlockStart), timeBlockEnd: time(latest.timeBlockEnd),
    actualHours: undefined, focusLog: undefined, checklist: undefined,
    completedAt: undefined, sortOrder: undefined, ...SKIP, updatedAt: Date.now(),
    // the day is the owner's, not the app's that made the first one (Task.source)
    source: undefined, sourceRef: undefined,
  })
}

/** Skip just this day of a repeating task ("Only this day"): the repeat
    goes on the next day. */
export async function skipDay(task: Task): Promise<void> {
  await patchAndQueue(db.tasks, 'task', task.id, SKIP)
}

/** Delete a repeating task from this occurrence on ("This and all after"):
    it and any later days go, and the earlier ones lose the repeat (they stay
    as history). Deleting just the one day used to leave the earlier days
    saying "daily", so the task kept showing on future days and came back. */
export async function stopRepeatingFrom(task: Task): Promise<void> {
  if (task.seriesId) await endSeries(task.seriesId, task.due ?? todayStr(), task.id)
}

/** True if `candidateDate` is a day this series would land on, projecting
    forward from its latest real occurrence — used to preview a recurring
    task on days that don't have a materialized row yet (e.g. the rest of
    this week for a daily task). Never true for the latest row's own date or
    anything before it, since that's real data, not a preview. */
export function isProjectedOccurrence(latest: Task, candidateDate: string): boolean {
  if (!latest.due || !latest.recurrence || candidateDate <= latest.due) return false
  if (!isLegacy(latest.recurrence)) {
    const r = parseRule(latest.recurrence, latest.due)
    return !!r && occursOn(r, latest.due, candidateDate)
  }
  if (latest.recurrence === 'daily') return true
  const latestD = new Date(latest.due + 'T00:00')
  const candD = new Date(candidateDate + 'T00:00')
  if (latest.recurrence === 'weekly') {
    const diffDays = Math.round((candD.getTime() - latestD.getTime()) / 86400_000)
    return diffDays % 7 === 0
  }
  return latestD.getDate() === candD.getDate() // monthly: same day-of-month
}

/** When two rows are the same day of the same repeat, made twice (two
    devices or two overlapping rolls before days had derived ids, an old
    version): same series, same day, same repeat rule, same start time, and
    nothing on either that the owner changed — title, notes, end time,
    priority, goal, project, estimate, time spent, top task, reminder, steps
    (and their ticks), timer sessions, in progress or cancelled. Done or not
    doesn't count (the clean-up keeps a tick). Anything else is the owner's
    own and is never removed: tasks that don't repeat (one-offs, copies,
    Daily Brief and Knowledge items — QA M-A, 2026-12-23: the clean-up used
    to match every task by title, day and time, and deleted the second "Call
    the bank" for good), another repeat with the same title, or a day of this
    repeat moved here and changed. null: not a repeat's day.
    `withState: false` is for Recently deleted (lib/bin.ts), which leaves out
    what this removed: a removed copy is stored deleted + cancelled, so the
    state it had is gone; everything else must still match. */
export function repeatDayKey(t: Task, withState = true): string | null {
  if (!t.seriesId || !t.due) return null
  const hm = (iso?: string) => iso?.slice(11, 16) ?? ''
  const state = !withState || t.state === 'open' || t.state === 'done' ? '' : t.state
  return JSON.stringify([
    t.seriesId, t.due, t.recurrence ?? '', state, hm(t.timeBlockStart), hm(t.timeBlockEnd), t.title, t.notes ?? '',
    t.priority, t.goalId ?? '', t.projectId ?? '', t.estimatedHours ?? null, t.actualHours ?? null, !!t.isMit,
    t.reminderDaysBefore ?? null, live(t.checklist).map((s) => [s.text, !!s.done]),
    live(t.focusLog).map((f) => [f.d, f.m]),
  ])
}

/** Collapses a repeat's day made twice (repeatDayKey) down to one. Runs
    every time rollRecurringTasks does, repairing what older versions made.
    Every device keeps the same row — the day's own derived id (uuidFrom,
    what the roll makes today), else the lowest id — so two devices never
    each remove a different copy and lose both. The rest are tombstoned as
    skips: which copy of a repeat carries on is decided by
    dedupeRecurringSeries, not here. */
async function dedupeRecurringOccurrences(): Promise<number> {
  const byKey = new Map<string, Task[]>()
  for (const t of await db.tasks.filter((x) => !x.deleted && !!x.seriesId && !!x.due).toArray()) {
    const key = repeatDayKey(t)!
    byKey.set(key, [...(byKey.get(key) ?? []), t])
  }
  let removed = 0
  for (const [key, rows] of byKey) {
    if (rows.length <= 1) continue
    const own = await uuidFrom(`${rows[0].seriesId}:${rows[0].due}`)
    const keep = rows.find((r) => r.id === own) ?? rows.reduce((a, b) => (a.id < b.id ? a : b))
    removed += await collapseRepeatDay(key, keep.id, rows.filter((r) => r !== keep).map((r) => r.id))
  }
  return removed
}

/** One write, all or nothing (code review S1/S2, 2026-12-23): every row is
    read again as stored now — a sync or another tab may have changed one
    since the scan — and nothing happens unless the kept row is still live
    and the same (its key); a copy is removed only if it still is the same
    too. A tick on a copy moves to the kept row first, in the same write, so
    closing the app midway can't lose it. Returns how many copies went. */
async function collapseRepeatDay(key: string, keepId: string, copyIds: string[]): Promise<number> {
  let removed = 0
  await db.transaction('rw', db.tasks, db.outbox, async () => {
    removed = 0
    const keep = await db.tasks.get(keepId)
    if (!keep || keep.deleted || repeatDayKey(keep) !== key) return
    const copies = (await db.tasks.bulkGet(copyIds)).filter((c): c is Task => !!c && !c.deleted && repeatDayKey(c) === key)
    const done = copies.find((c) => c.state === 'done')
    if (done && keep.state !== 'done') {
      await patchInTx(db.tasks, 'task', keep.id, { state: 'done', completedAt: done.completedAt ?? Date.now() })
    }
    for (const c of copies) if ((await patchInTx(db.tasks, 'task', c.id, SKIP)).changed) removed++
  })
  if (removed) notifyChange()
  return removed
}

/** Two copies of the same repeating task — each its own series, landing on
    the same days at the same time, and the same in everything the owner
    sets on a repeat (title, notes, end time, priority, goal, project,
    estimate, reminder, step names) — are one repeat: the copy with the
    lowest series id carries on (so every device keeps the same one) and the
    others end. Removing one day's copy at a time (all dedupe used to do)
    left both repeating, so the task showed twice on every future day. The
    same title at different times (a morning and an evening chart review),
    or with different notes, steps or goal (two repeats the owner made), is
    meant and kept — never matched by title alone (code review, 2026-12-23). */
async function dedupeRecurringSeries(): Promise<void> {
  const today = todayStr()
  const phase = (s: Task) => {
    if (s.recurrence === 'weekly') return new Date(s.due + 'T00:00').getDay()
    if (s.recurrence === 'monthly') return s.due!.slice(8)
    if (s.recurrence === 'daily') return ''
    // a custom rule: copies land on the same days if their next day after
    // today is the same (every 2 weeks: the same weeks)
    let d: string | null = s.due!
    for (let i = 0; d && d <= today && i < 2000; i++) d = nextDay(s, d)
    return d ?? s.id
  }
  const hm = (iso?: string) => iso?.slice(11, 16) ?? ''
  const copies = new Map<string, string[]>()
  for (const s of await activeRecurringSeries()) {
    const key = JSON.stringify([
      s.title, s.recurrence, phase(s), hm(s.timeBlockStart), hm(s.timeBlockEnd), s.notes ?? '', s.priority,
      s.goalId ?? '', s.projectId ?? '', s.estimatedHours ?? null, s.reminderDaysBefore ?? null,
      live(s.checklist).map((x) => x.text),
    ])
    copies.set(key, [...(copies.get(key) ?? []), s.seriesId!])
  }
  for (const ids of copies.values()) {
    for (const sid of ids.sort().slice(1)) await endSeries(sid, '9999-12-31')
  }
}

/** A series whose last day was deleted (not skipped) has ended — say so on
    every day, so a device still on an older version (which looks past a
    deleted day and would make the next one) and the server's reminders
    agree. Mostly deletes made before 2026-10-27; a no-op once done. */
async function endDeletedSeries(): Promise<void> {
  for (const [sid, rows] of await seriesRows()) {
    if (!rows.some((r) => r.recurrence)) continue
    const l = lastDay(rows)
    if (l?.deleted && !isSkip(l)) await endSeries(sid, '9999-12-31')
  }
}

/** Recurring tasks are one row per occurrence, linked by seriesId — the
    latest occurrence in each series never mutates; when its next scheduled
    date has arrived, a fresh row is generated for it (whether or not the
    previous one was ever completed) and the old row stays as history. For
    weekly/monthly series the new row lands on the actual scheduled date,
    which may already be overdue if the app wasn't opened for a while — it
    does not jump forward to today. Cheap no-op when nothing is due yet —
    see startRecurringLoop for when this actually gets called.

    Guarded against overlapping invocations: two calls firing close together
    (StrictMode's dev double-effect, rapid visibilitychange during tab
    switching, the 30-min interval landing next to a visibility trigger)
    could otherwise both read "no occurrence for today yet" before either
    had written one, and both create it — the exact bug dedupeRecurringOccurrences
    exists to clean up. A second call while one is already running just waits
    for it instead of racing it — or, with `fresh` (a repeat just saved, which
    the running one may have read past), runs once more after it. */
let rollInFlight: Promise<number> | null = null
let rollAgain: Promise<number> | null = null
function rollRecurringTasksLocked(fresh = false): Promise<number> {
  if (rollInFlight && fresh) {
    return (rollAgain ??= rollInFlight.catch(() => 0).then(() => {
      rollAgain = null
      return rollRecurringTasksLocked()
    }))
  }
  if (rollInFlight) return rollInFlight
  rollInFlight = (async () => {
    const removed = await dedupeRecurringOccurrences()
    await dedupeRecurringSeries()
    await endDeletedSeries()
    await rollRecurringTasksInner()
    return removed
  })().finally(() => {
    rollInFlight = null
  })
  return rollInFlight
}

/** `fresh`: a repeat was just saved (TaskForm) — make its day for today now,
    even if a roll is already under way: one started in the past shows on
    Today at once, not on the next launch (QA S-2, 2026-12-23). */
export async function rollRecurringTasks(opts: { fresh?: boolean } = {}): Promise<void> {
  await rollRecurringTasksLocked(opts.fresh)
}

/** Manual, user-triggered version of the same cleanup+catch-up the app runs
    automatically in the background (Settings → "Clean up duplicate tasks")
    — reports how many duplicate occurrences it found and removed, so
    there's a direct, on-screen way to confirm the fix ran even if a
    background trigger hasn't fired yet (e.g. a stale cached PWA that hasn't
    picked up a newer app version). Shares the same lock as the automatic
    path, so it can't race it. */
export async function cleanupDuplicateRecurringTasks(): Promise<number> {
  return rollRecurringTasksLocked()
}

async function rollRecurringTasksInner() {
  const today = todayStr()
  const series = await activeRecurringSeries()

  for (const latest of series) {
    // Walk forward to the latest scheduled date that isn't past today —
    // may land on a past-but-unreached date for weekly/monthly cadences.
    let due = latest.due!
    for (let i = 0; i < 5000; i++) {
      const candidate = nextDay(latest, due)
      if (!candidate || candidate > today) break
      due = candidate
    }
    if (due === latest.due) continue // next occurrence isn't due yet

    const startTime = latest.timeBlockStart?.slice(11, 16)
    const endTime = latest.timeBlockEnd?.slice(11, 16)
    // Same id on every device for this series + date (see uuidFrom) — and
    // if this device already has it (e.g. synced from another device that
    // rolled first, or deleted), leave it alone rather than overwrite.
    const nextId = await uuidFrom(`${latest.seriesId}:${due}`)
    if (await db.tasks.get(nextId)) continue
    const next: Task = {
      ...latest,
      id: nextId,
      sysId: undefined,
      due,
      timeBlockStart: startTime ? `${due}T${startTime}` : undefined,
      timeBlockEnd: endTime ? `${due}T${endTime}` : undefined,
      actualHours: undefined,
      focusLog: undefined,
      checklist: freshChecklist(latest.checklist),
      state: 'open',
      completedAt: undefined,
      sortOrder: undefined,
      // the series may go on from a skipped (deleted) day
      deleted: 0,
      // a new day is the owner's, not the app's that made the first one
      // (Task.source): a Knowledge session set to repeat isn't a new part
      source: undefined,
      sourceRef: undefined,
      updatedAt: Date.now(),
    }
    await writeAndQueue(db.tasks, 'task', next, { derived: true })
  }
}

/** rollRecurringTasks only matters at a day boundary, but React only mounts
    once — a PWA left open (or just backgrounded) across midnight, which is
    the common case on mobile, would never see it run again and a "daily"
    task would sit as a preview forever. Re-checks whenever the tab/app
    becomes visible again, plus a periodic safety net for tabs that are
    never backgrounded at all.

    Idempotent: App.tsx's mount effect has no cleanup, so React StrictMode's
    dev-only double-invoke would otherwise attach this twice (two listeners,
    two intervals, both running forever) — harmless now that
    rollRecurringTasks itself is lock-protected, but wasteful. */
let recurringLoopStarted = false
export function startRecurringLoop(sync?: { settled: () => Promise<void>; now: () => void }) {
  if (recurringLoopStarted) return
  recurringLoopStarted = true
  const roll = async () => {
    await rollRecurringTasks()
    // a repeat ended here (endDeletedSeries) reaches the other devices soon
    if (sync && (await db.outbox.count())) sync.now()
  }
  // At launch and on coming back, the roll waits for the sync that's under
  // way (capped, so a slow network doesn't hold today's repeats back long):
  // rolled from what was here before, the next day of a repeat deleted or
  // stopped on another device meanwhile would be made again — and come back
  // on every device.
  const afterSync = () => {
    Promise.race([sync?.settled(), new Promise((r) => setTimeout(r, 10_000))]).then(roll)
  }
  afterSync()
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') afterSync()
  })
  // task changes from another device: a repeat deleted there ends here too
  window.addEventListener(TASKS_PULLED, () => { roll() })
  setInterval(roll, 30 * 60_000)
}

/** Local mirror of the ServiceNow roll-up Business Rule (doc §06): a goal's
    progress comes from its tasks; each ancestor is the average of its
    children. Runs offline so bars move immediately; the server recomputes
    authoritatively after sync, so these writes skip the outbox. */
/**
 * Recompute a goal's progress, then every ancestor's. Any level can have
 * tasks linked directly, so a goal's progress is the average of its parts:
 * each child goal is one part, and all its directly linked tasks together
 * are one more part (done / total). A goal with no parts keeps its manually
 * set progress — no tasks never means done. The only automatic status
 * change is not_started → in_progress once there's progress. Completed (and
 * at_risk / abandoned) are the user's call and never touched: 100% only
 * means every task added *so far* is done, and more may come. Mirrors
 * recalc_goal in schema.sql —
 * keep the two in step, the server's result wins on the next pull.
 */
export async function rollUpGoal(goalId: string) {
  let id: string | undefined = goalId
  let depth = 0
  while (id && depth++ < 11) {
    const goal: string = id
    // One transaction per goal, and only progress / status written: a sync
    // saving this goal (another device's new title, status, manual number…)
    // waits until the roll-up is done instead of being written over by the
    // copy it read, and the goal's rev stays the stored one.
    const g = await db.transaction('rw', db.goals, db.tasks, async () => {
      const g: Goal | undefined = await db.goals.get(goal)
      // set by hand: keep the owner's number, go on to its parent
      if (!g || g.progressManual) return g
      const children = await db.goals.where('parentId').equals(goal).and((c) => !c.deleted).toArray()
      const tasks = await db.tasks
        .where('goalId').equals(goal)
        .and((t) => !t.deleted && t.state !== 'cancelled')
        .toArray()
      const parts = children.map((c) => c.progress)
      if (tasks.length > 0) parts.push((tasks.filter((t) => t.state === 'done').length / tasks.length) * 100)
      // a deleted goal keeps its numbers (and its time of deletion, which
      // Recently deleted counts from); restoring it recomputes them
      if (parts.length === 0 || g.deleted) return g
      const pct = Math.round(parts.reduce((s, n) => s + n, 0) / parts.length)
      const patch: Partial<Goal> = {}
      if (pct !== g.progress) patch.progress = pct
      if (pct > 0 && g.status === 'not_started') patch.status = 'in_progress'
      if (Object.keys(patch).length) await db.goals.update(goal, { ...patch, updatedAt: Date.now() })
      return g
    })
    if (!g) break
    id = g.parentId
  }
  notifyChange()
}

/** Streaks derived from logs, never stored as a trusted counter (doc §06). */
export async function habitStreak(habitId: string): Promise<number> {
  const habit = await db.habits.get(habitId)
  const target = habit?.targetPerDay ?? 1
  const logs = await db.habitLogs.where('habitId').equals(habitId).toArray()
  const byDate = new Map<string, number>()
  for (const l of logs) { if (!l.deleted) byDate.set(l.date, (byDate.get(l.date) ?? 0) + l.count) }
  // A day only counts toward the streak once its full daily target is met —
  // matters for multi-tick habits (e.g. water, target 8/day), where partial
  // logging is common but shouldn't read as a completed day.
  const done = new Set([...byDate.entries()].filter(([, c]) => c >= target).map(([d]) => d))
  let streak = 0
  const cursor = new Date()
  // Today counts if logged; otherwise the streak is measured up to yesterday.
  if (!done.has(todayStr(cursor))) cursor.setDate(cursor.getDate() - 1)
  while (done.has(todayStr(cursor))) {
    streak++
    cursor.setDate(cursor.getDate() - 1)
  }
  return streak
}

/** One day's cell in a habit's calendar view. */
export interface HabitDay {
  date: string
  count: number
  hit: boolean // count >= targetPerDay
  /** This week's dates after today — grid stays calendar-aligned but these haven't happened yet. */
  future: boolean
  isToday: boolean
}

export interface HabitStats {
  current: number
  /** Best streak ever recorded, not just the one still running. */
  longest: number
  /** Total distinct days this habit has ever been logged (count > 0). */
  totalDays: number
  /** % of the last 30 calendar days that hit target. */
  last30Rate: number
  /** Completions per weekday, index 0=Sun..6=Sat — reveals which day breaks the chain. */
  weekday: number[]
  /** Daily cells for the last `weeks` weeks, oldest first — for a calendar/heatmap. */
  heatmap: HabitDay[]
  firstLogDate: string | null
}

/** Full accumulated history for one habit: current + longest streak (walking
    the whole sorted date set, not just backwards from today), a weekday
    pattern, and calendar cells — the numbers a single "current streak" can't
    show. Read-heavy (habit detail page only), not called on Today's hot path. */
export async function habitStats(habitId: string, weeks = 16): Promise<HabitStats> {
  const habit = await db.habits.get(habitId)
  const target = habit?.targetPerDay ?? 1
  const logs = await db.habitLogs.where('habitId').equals(habitId).and((l) => !l.deleted).toArray()
  const byDate = new Map<string, number>()
  for (const l of logs) byDate.set(l.date, (byDate.get(l.date) ?? 0) + l.count)
  const hitDates = [...byDate.entries()].filter(([, c]) => c >= target).map(([d]) => d).sort()
  // Any day with real activity, not just days that reached the full target —
  // a multi-tick habit (e.g. water, target 8/day) is logged far more often
  // than it's fully hit, and "total days" should count all of that activity.
  const loggedDates = [...byDate.entries()].filter(([, c]) => c > 0).map(([d]) => d).sort()

  const current = await habitStreak(habitId)

  // Longest-ever: walk the sorted hit dates once, counting consecutive-day runs.
  let longest = 0
  let run = 0
  let prev: Date | null = null
  for (const d of hitDates) {
    const cur = new Date(d + 'T00:00')
    if (prev) {
      const gapDays = Math.round((cur.getTime() - prev.getTime()) / 86400_000)
      run = gapDays === 1 ? run + 1 : 1
    } else {
      run = 1
    }
    longest = Math.max(longest, run)
    prev = cur
  }
  longest = Math.max(longest, current)

  const totalDays = loggedDates.length

  // Logged activity, not strictly-hit days — same reasoning as totalDays
  // above. A weekday pattern built only from fully-hit days is empty (and
  // looks broken) for any habit that's rarely or never fully maxed out.
  const weekday = [0, 0, 0, 0, 0, 0, 0]
  for (const d of loggedDates) weekday[new Date(d + 'T00:00').getDay()]++

  let last30Hit = 0
  for (let i = 0; i < 30; i++) {
    const date = todayStr(new Date(Date.now() - i * 86400_000))
    if ((byDate.get(date) ?? 0) >= target) last30Hit++
  }
  const last30Rate = Math.round((last30Hit / 30) * 100)

  // Calendar-aligned grid: always starts on a Sunday and ends on a Saturday,
  // so row 0 is always Sunday regardless of what weekday "today" falls on
  // (otherwise the weekday labels would silently drift day to day). Cells
  // after today (this week's remaining days) are marked `future`, not `miss`.
  const now = new Date()
  const todayKey = todayStr(now)
  const endOfWeek = new Date(now)
  endOfWeek.setDate(now.getDate() + (6 - now.getDay()))
  const totalCells = weeks * 7
  const start = new Date(endOfWeek)
  start.setDate(endOfWeek.getDate() - totalCells + 1)

  const heatmap: HabitDay[] = []
  for (let i = 0; i < totalCells; i++) {
    const d = new Date(start)
    d.setDate(start.getDate() + i)
    const date = todayStr(d)
    const future = d.getTime() > now.getTime() && date !== todayKey
    const count = future ? 0 : (byDate.get(date) ?? 0)
    heatmap.push({ date, count, hit: !future && count >= target, future, isToday: date === todayKey })
  }

  return { current, longest, totalDays, last30Rate, weekday, heatmap, firstLogDate: loggedDates[0] ?? null }
}
