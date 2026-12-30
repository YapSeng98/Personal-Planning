// Daily motivation (Settings → Daily motivation): each morning's post — a
// picture and a few words — becomes a dated note in a "Motivation" folder in
// Sketches (the owner's own folder of that name if there is one). The posts come from a small public feed (lib/motivationFeed.ts),
// on its own branch of the repo, so a new day needs no deploy and never
// touches `main`.
//
// Off for every account until it's turned on there. On = the account's
// setting (user_metadata, like the AI address: on, and which folder) AND the folder is still there:
// deleting the folder stops it, turning it on again brings the folder back.
//
// Several devices may add the same day, so (CLAUDE.md, Sync model):
// - ids come from the account and the day — the same note everywhere;
// - a note is stamped with the post's own time, not now: whatever you change
//   in it is always the later edit, and wins, also over a device that adds
//   its copy afterwards;
// - it never claims `deleted` (derived), so it can't undo a delete;
// - days are added only after a sync has gone through, when this device knows
//   what the others added, moved or deleted.
import { db, uuidFrom, writeAndQueue, patchAndQueue, todayStr } from '../db/db'
import { supabase } from '../sync/supabase'
import { accountId, isAuthed, localDataOwner } from '../sync/api'
import { onSyncState, syncNow, syncState } from '../sync/engine'
import { readAsDataUrl } from './attach'
import { parseFeed, noteHtmlOf, noteTitle, MAX_IMAGE_BYTES } from './motivationFeed'

const FEED = (import.meta.env.VITE_MOTIVATION_FEED as string | undefined)
  || 'https://raw.githubusercontent.com/YapSeng98/Personal-Planning/motivation-feed/'
const META = 'motivation'
const EVERY = 30 * 60_000

const isLive = async (folder?: string) => { const f = folder ? await db.folders.get(folder) : undefined; return !!f && !f.deleted }

const folderIdOf = (account: string) => uuidFrom(`motivation-folder:${account}`)
const noteIdOf = (account: string, date: string) => uuidFrom(`motivation:${account}:${date}`)

interface Setting { on: boolean; folder?: string }

/** The account's setting, asked from the server; null = couldn't ask. */
async function setting(account: string): Promise<Setting | null> {
  const { data, error } = await supabase.auth.getUser().catch(() => ({ data: { user: null }, error: true }))
  if (error || !data.user || data.user.id !== account) return null
  const v = data.user.user_metadata?.[META] as Partial<Setting> | undefined
  return { on: v?.on === true, folder: typeof v?.folder === 'string' ? v.folder : undefined }
}

export async function motivationOn(): Promise<boolean | null> {
  const account = accountId()
  if (!isAuthed() || !account) return null
  const s = await setting(account)
  return s && s.on && (await isLive(s.folder))
}

/** The folder to fill: the one used before, else a folder already called
    Motivation, else the one used before brought back, else a new one. */
async function pickFolder(account: string, before?: string): Promise<string> {
  if (before && (await isLive(before))) return before
  const named = (await db.folders.filter((f) => !f.deleted && f.name.trim().toLowerCase() === 'motivation').toArray())
    .sort((a, b) => Number(!!a.parentId) - Number(!!b.parentId) || (a.id < b.id ? -1 : 1))[0]
  if (named) return named.id
  const id = before && (await db.folders.get(before)) ? before : await folderIdOf(account)
  if (await db.folders.get(id)) await patchAndQueue(db.folders, 'folder', id, { deleted: 0 })
  else await writeAndQueue(db.folders, 'folder', { id, name: 'Motivation', deleted: 0, updatedAt: Date.now() })
  return id
}

/** Turn it on or off for the account. Off keeps the folder and its notes. Throws when it couldn't be saved. */
export async function setMotivation(on: boolean): Promise<void> {
  const account = localDataOwner()
  const { data } = await supabase.auth.getSession()
  if (!account || data.session?.user.id !== account) throw new Error('not signed in')
  const before = await setting(account)
  if (!before) throw new Error('offline')
  const next: Setting = { on, folder: on ? await pickFolder(account, before.folder) : before.folder }
  const { error } = await supabase.auth.updateUser({ data: { [META]: next } })
  if (error) throw new Error(error.message)
  lastCheck = 0
  if (on) syncNow() // the days are added once it's through
}

async function picture(name: string): Promise<string | undefined> {
  const res = await fetch(FEED + name)
  if (!res.ok) throw new Error(`picture ${res.status}`)
  const buf = await res.arrayBuffer()
  if (buf.byteLength > MAX_IMAGE_BYTES) return undefined
  // the server sends the type by the file's name; the note needs an image type either way
  const type = name.endsWith('.webp') ? 'image/webp' : /\.png$/i.test(name) ? 'image/png' : 'image/jpeg'
  return readAsDataUrl(new Blob([buf], { type }))
}

/** Add the feed's days this account doesn't have yet. Returns how many. */
export async function addNewDays(): Promise<number> {
  const account = localDataOwner()
  const s = account ? await setting(account) : null
  const folderId = s?.folder
  if (!account || !s?.on || !(await isLive(folderId))) return 0
  const res = await fetch(`${FEED}feed.json`, { cache: 'no-cache' })
  if (!res.ok) throw new Error(`feed ${res.status}`)
  let added = 0
  for (const p of parseFeed(await res.json(), todayStr())) {
    const id = await noteIdOf(account, p.date)
    if (await db.drawings.get(id)) continue // there already, or deleted
    // A picture that didn't arrive: the day waits for the next check rather than being added without it.
    const img = p.image ? await picture(p.image).catch(() => null) : undefined
    if (img === null) continue
    // Signed out, switched account or folder deleted while the picture loaded.
    if (localDataOwner() !== account || !(await isLive(folderId))) break
    await writeAndQueue(db.drawings, 'drawing', {
      id, title: noteTitle(p), kind: 'text', text: noteHtmlOf(p, img), format: 'html',
      folderId, deleted: 0, updatedAt: Math.min(p.at, Date.now()),
    }, { derived: true, onlyNew: true })
    added++
  }
  return added
}

let lastCheck = 0
let checkedDay = ''

/** Look for new days after a sync has gone through: at once when the app
    opens or the day changes, then at most every half hour. */
export function startMotivation() {
  let synced = false, busy = false
  onSyncState((s) => {
    if (s === 'syncing') { synced = true; return }
    if (s !== 'idle' || !synced || busy) return
    if (checkedDay === todayStr() && Date.now() - lastCheck < EVERY) return
    busy = true
    checkedDay = todayStr()
    lastCheck = Date.now()
    addNewDays()
      .then((n) => { if (n && syncState() !== 'other-account') syncNow() })
      .catch(() => {}) // offline or the feed is away: the next check tries again
      .finally(() => { busy = false })
  })
}
