// The daily motivation feed's shape (lib/motivation.ts reads it, add_post.py
// writes it — on the feed's own branch, motivation-feed). Kept free of the database and the browser, so `npm run test:motivation` can
// check it in plain Node.
//
// feed.json: { "v": 1, "posts": [{ date, at, title, body, action, image }] } — `image` is the
// name of a picture next to it. The feed is a public file, so nothing in it is trusted: a post
// that isn't exactly this shape is left out, and its words are always escaped.

export interface FeedPost {
  /** YYYY-MM-DD, the day the post is for. */
  date: string
  /** When it was published (epoch ms) — also the note's edit time, see motivation.ts. */
  at: number
  title: string
  body: string
  action: string
  image?: string
}

/** Only this many days back are added. Must stay well under the 30 days a
    deleted note's tombstone is kept (BIN_MS): a day still in this window
    that was deleted is then always known to be deleted, never added again. */
export const FEED_DAYS = 14
/** A bigger picture is left out: the note syncs whole, picture included. */
export const MAX_IMAGE_BYTES = 400 * 1024

const DAY = 86_400_000
const dayNo = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`) / DAY
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** The feed's usable posts for `today`, oldest first: one per day, none from the future or older than the window. */
export function parseFeed(json: unknown, today: string): FeedPost[] {
  const list = (json as { v?: unknown; posts?: unknown } | null)
  if (!list || list.v !== 1 || !Array.isArray(list.posts)) return []
  const byDay = new Map<string, FeedPost>()
  for (const p of list.posts as Record<string, unknown>[]) {
    if (!p || typeof p !== 'object' || typeof p.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.date)) continue
    const age = dayNo(today) - dayNo(p.date)
    if (!(age >= 0 && age < FEED_DAYS)) continue // also drops 2026-02-31 (NaN)
    const at = typeof p.at === 'number' ? p.at : NaN
    const title = text(p.title, 200)
    if (!title || !Number.isFinite(at) || Math.abs(at / DAY - dayNo(p.date)) > 2) continue
    const image = typeof p.image === 'string' && /^[a-z0-9][a-z0-9-]*\.(webp|jpg|png)$/i.test(p.image) ? p.image : undefined
    byDay.set(p.date, { date: p.date, at, title, body: text(p.body, 2000), action: text(p.action, 400), image })
  }
  return [...byDay.values()].sort((a, b) => (a.date < b.date ? -1 : 1))
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The page is named by its day (the owner's ask); the headline is in the note. */
export const noteTitle = (p: FeedPost) => p.date

/** The note's HTML: the picture (a data: URL), then the words. */
export function noteHtmlOf(p: FeedPost, picture?: string): string {
  const paras = p.body.split(/\n+/).map((s) => s.trim()).filter(Boolean)
  return [
    picture && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(picture) ? `<p><img src="${picture}" alt="${esc(p.title)}"></p>` : '',
    `<p><b>${esc(p.title)}</b></p>`,
    ...paras.map((s) => `<p>${esc(s)}</p>`),
    p.action ? `<p><i>${esc(p.action)}</i></p>` : '',
  ].join('')
}
