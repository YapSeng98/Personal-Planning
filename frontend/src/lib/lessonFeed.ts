// The daily trading lessons' feed (lib/lessons.ts reads it, add_lesson.py writes it — on the feed's
// own branch, lessons-feed). Kept free of the database and the browser, so `npm run test:lessons`
// can check it in plain Node.
//
// lessons.json: { "v": 1, "days": ["2026-12-30", …] } — the days there are.
// 2026-12-30.json: { v, date, at, n, title, body, ask, svg } — one lesson, whole: a day arrives with
// its diagram or not at all. `body` is plain text with two marks: a line starting "- " is a bullet,
// **words** are bold. The feed is public, so nothing in it is trusted: a lesson that isn't exactly
// this shape is left out, its words are always escaped, and its diagram only ever goes inside an
// <img>, where a drawing can't run or load anything.

export interface Lesson {
  /** YYYY-MM-DD, the day it was sent. */
  date: string
  /** When it was sent (epoch ms) — also the note's edit time, see lessons.ts. */
  at: number
  n: number
  title: string
  body: string
  /** The quick check at the end. */
  ask: string
  svg?: string
}

/** A day this recent is always looked for, so a lesson published late still arrives. Must stay well
    under the 30 days a deleted note's tombstone is kept (BIN_MS): a day in this window that was
    deleted is then always known to be deleted, never added again. */
export const LATE_DAYS = 14
const MAX_SVG = 60_000

const DAY = 86_400_000
const YMD = /^\d{4}-\d{2}-\d{2}$/
const dayNo = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`) / DAY
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** The days to look at, oldest first: every day after `upTo` (the newest day the account is known
    to have — nothing yet means every past lesson) and the last LATE_DAYS; none from the future. */
export function wantedDays(json: unknown, today: string, upTo?: string): string[] {
  const list = json as { v?: unknown; days?: unknown } | null
  if (!list || list.v !== 1 || !Array.isArray(list.days)) return []
  const ok = (list.days as unknown[]).filter((d): d is string => {
    if (typeof d !== 'string' || !YMD.test(d)) return false
    const n = dayNo(d), age = dayNo(today) - n
    if (!Number.isFinite(n) || new Date(n * DAY).toISOString().slice(0, 10) !== d) return false // 2026-02-31
    return age >= 0 && (age < LATE_DAYS || !upTo || d > upTo)
  })
  return [...new Set(ok)].sort()
}

/** One day's file, or null if it isn't a usable lesson for that day. */
export function parseLesson(json: unknown, date: string): Lesson | null {
  const p = json as Record<string, unknown> | null
  if (!p || typeof p !== 'object' || p.v !== 1 || p.date !== date) return null
  const at = typeof p.at === 'number' ? p.at : NaN
  const title = text(p.title, 200), body = text(p.body, 6000)
  if (!title || !body || !Number.isInteger(p.n) || !Number.isFinite(at) || Math.abs(at / DAY - dayNo(date)) > 2) return null
  const svg = typeof p.svg === 'string' && p.svg.length <= MAX_SVG && /^<svg[\s>]/.test(p.svg) ? p.svg : undefined
  return { date, at, n: p.n as number, title, body, ask: text(p.ask, 400), svg }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const line = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')

/** The page's name: the day first, so a list of them reads in order. */
export const lessonTitle = (p: Lesson) => `${p.date} Lesson ${p.n}: ${p.title}`

/** The note's HTML: the words, the diagram, the quick check. */
export function lessonHtml(p: Lesson): string {
  const out = [`<p><b>Lesson ${p.n}: ${esc(p.title)}</b></p>`]
  let items: string[] = []
  const endList = () => { if (items.length) out.push(`<ul>${items.join('')}</ul>`); items = [] }
  for (const s of p.body.split('\n').map((x) => x.trim()).filter(Boolean)) {
    if (s.startsWith('- ')) { items.push(`<li>${line(s.slice(2))}</li>`); continue }
    endList()
    out.push(`<p>${line(s)}</p>`)
  }
  endList()
  if (p.svg) {
    const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(p.svg)))
    out.push(`<p><img src="data:image/svg+xml;base64,${b64}" alt="${esc(p.title)}"></p>`)
  }
  if (p.ask) out.push(`<p><i>Quick check: ${esc(p.ask)}</i></p>`)
  return out.join('')
}
