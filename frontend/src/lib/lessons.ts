// Daily trading lessons (Settings → Daily trading lesson): each morning's lesson — its words and a
// diagram — becomes a note named by its day in Sketches → Trading → Skills. The lessons come from a
// small public feed (lib/lessonFeed.ts) on its own branch, so a new day needs no deploy.
//
// It keeps the rules of the daily motivation notes (lib/motivation.ts): opt-in per account; stops
// when its folder is deleted; ids from the account and the day; a note stamped with the lesson's own
// time, never claiming `deleted`; added only after a sync has gone through — so it can't undo an
// edit, a move or a delete.
//
// One difference: every past lesson is added, however old. The account remembers the newest day it
// has (`lessonsUpTo`, saved once that day has reached the server). Older days than that are only
// looked for in the last LATE_DAYS, while a deletion is still remembered here — so a lesson deleted
// long ago doesn't come back, and nothing is missed after weeks away.
import { db, uuidFrom, writeAndQueue, patchAndQueue, todayStr } from '../db/db'
import { supabase } from '../sync/supabase'
import { accountId, isAuthed, localDataOwner } from '../sync/api'
import { onSyncState, syncNow, syncState } from '../sync/engine'
import { wantedDays, parseLesson, lessonHtml, lessonTitle } from './lessonFeed'

const FEED = (import.meta.env.VITE_LESSONS_FEED as string | undefined)
  || 'https://raw.githubusercontent.com/YapSeng98/Personal-Planning/lessons-feed/'
const META = 'lessons'
const META_UP_TO = 'lessonsUpTo' // its own key: saving it can't undo a switch made meanwhile
const EVERY = 30 * 60_000

const isLive = async (folder?: string) => { const f = folder ? await db.folders.get(folder) : undefined; return !!f && !f.deleted }
const noteIdOf = (account: string, date: string) => uuidFrom(`lesson:${account}:${date}`)

interface Setting { on: boolean; folder?: string; upTo?: string }

/** The account's setting, asked from the server; null = couldn't ask. */
async function setting(account: string): Promise<Setting | null> {
  const { data, error } = await supabase.auth.getUser().catch(() => ({ data: { user: null }, error: true }))
  if (error || !data.user || data.user.id !== account) return null
  const v = data.user.user_metadata?.[META] as Partial<Setting> | undefined
  const upTo = data.user.user_metadata?.[META_UP_TO]
  return { on: v?.on === true, folder: typeof v?.folder === 'string' ? v.folder : undefined, upTo: typeof upTo === 'string' ? upTo : undefined }
}

export async function lessonsOn(): Promise<boolean | null> {
  const account = accountId()
  if (!isAuthed() || !account) return null
  const s = await setting(account)
  return s && s.on && (await isLive(s.folder))
}

/** A live folder of that name inside `parent` (undefined = anywhere, the top level first). */
async function named(name: string, parent?: string) {
  return (await db.folders.filter((f) => !f.deleted && f.name.trim().toLowerCase() === name && (!parent || f.parentId === parent)).toArray())
    .sort((a, b) => Number(!!a.parentId) - Number(!!b.parentId) || (a.id < b.id ? -1 : 1))
}

async function makeFolder(key: string, name: string, parentId?: string): Promise<string> {
  const id = await uuidFrom(key)
  if (await db.folders.get(id)) await patchAndQueue(db.folders, 'folder', id, { deleted: 0, parentId })
  else await writeAndQueue(db.folders, 'folder', { id, name, parentId, deleted: 0, updatedAt: Date.now() })
  return id
}

/** The folder to fill: the one used before; else Skills inside Trading (a Skills folder anywhere
    else is about something else); else the one used before brought back; else a new one there. */
async function pickFolder(account: string, before?: string): Promise<string> {
  if (before && (await isLive(before))) return before
  const tradings = await named('trading')
  for (const t of tradings) {
    const skills = (await named('skills', t.id))[0]
    if (skills) return skills.id
  }
  if (before && (await db.folders.get(before))) {
    await patchAndQueue(db.folders, 'folder', before, { deleted: 0 })
    return before
  }
  const trading = tradings[0]?.id ?? (await makeFolder(`lessons-trading:${account}`, 'Trading'))
  return makeFolder(`lessons-skills:${account}`, 'Skills', trading)
}

/** Turn it on or off for the account. Off keeps the folder and its notes. Throws when it couldn't be saved. */
export async function setLessons(on: boolean): Promise<void> {
  const account = localDataOwner()
  const { data } = await supabase.auth.getSession()
  if (!account || data.session?.user.id !== account) throw new Error('not signed in')
  const before = await setting(account)
  if (!before) throw new Error('offline')
  const folder = on ? await pickFolder(account, before.folder) : before.folder
  const { error } = await supabase.auth.updateUser({ data: { [META]: { on, folder } } })
  if (error) throw new Error(error.message)
  lastCheck = 0
  if (on) syncNow() // the lessons are added once it's through
}

async function get(name: string, cache: RequestCache = 'default'): Promise<unknown> {
  const res = await fetch(FEED + name, { cache })
  if (!res.ok) throw new Error(`${name} ${res.status}`)
  return res.json()
}

/** Add the lessons this account doesn't have yet. Returns how many. */
export async function addNewLessons(): Promise<number> {
  const account = localDataOwner()
  const s = account ? await setting(account) : null
  const folderId = s?.folder
  if (!account || !s?.on || !(await isLive(folderId))) return 0
  const unsent = new Set((await db.outbox.filter((o) => o.table === 'drawing').toArray()).map((o) => o.recordId))
  let added = 0, upTo = s.upTo, unbroken = true
  for (const day of wantedDays(await get('lessons.json', 'no-cache'), todayStr(), s.upTo)) {
    const id = await noteIdOf(account, day)
    if (await db.drawings.get(id)) { // there already, or deleted
      if (unsent.has(id)) unbroken = false
      if (unbroken && (!upTo || day > upTo)) upTo = day
      continue
    }
    unbroken = false
    // A lesson that didn't arrive waits for the next check.
    const p = parseLesson(await get(`${day}.json`).catch(() => null), day)
    if (!p) continue
    // Signed out, switched account or folder deleted while it loaded.
    if (localDataOwner() !== account || !(await isLive(folderId))) return added
    await writeAndQueue(db.drawings, 'drawing', {
      id, title: lessonTitle(p), kind: 'text', text: lessonHtml(p), format: 'html',
      folderId, deleted: 0, updatedAt: Math.min(p.at, Date.now()),
    }, { derived: true, onlyNew: true })
    added++
  }
  if (upTo !== s.upTo && localDataOwner() === account) {
    const { data } = await supabase.auth.getSession()
    if (data.session?.user.id === account) await supabase.auth.updateUser({ data: { [META_UP_TO]: upTo } })
  }
  return added
}

let lastCheck = 0
let checkedDay = ''

/** Look for new lessons after a sync has gone through: at once when the app
    opens or the day changes, then at most every half hour. */
export function startLessons() {
  let synced = false, busy = false
  onSyncState((s) => {
    if (s === 'syncing') { synced = true; return }
    if (s !== 'idle' || !synced || busy) return
    if (checkedDay === todayStr() && Date.now() - lastCheck < EVERY) return
    busy = true
    checkedDay = todayStr()
    lastCheck = Date.now()
    addNewLessons()
      .then((n) => { if (n && syncState() !== 'other-account') syncNow() })
      .catch(() => {}) // offline or the feed is away: the next check tries again
      .finally(() => { busy = false })
  })
}
