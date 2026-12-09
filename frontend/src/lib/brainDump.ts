// Brain dump (P-010): a pasted paragraph or list → several tasks at once.
// The AI only drafts them; the owner ticks, edits and adds them in the
// checklist sheet (components/AiTaskSheet.tsx). Adding writes new records
// (writeAndQueue) and the one undo deletes them again (tombstones, so
// Recently deleted can still bring them back). Only the pasted text and the
// project names are sent.
import { db, uuid, addDays, writeAndQueue, patchAndQueue, todayStr, type Task } from '../db/db'
import { syncNow } from '../sync/engine'
import { askAIJson, aiPromptMax, type AiError } from './ai'
import { hhmm, parseTime } from './command'
import type { Lang } from './i18n'

/** One task the AI drafted, as the sheet edits it. */
export interface DraftTask {
  key: string
  /** ticked: added with "Add N tasks" */
  on: boolean
  title: string
  due: string
  /** minutes since midnight, when the text gave a time */
  start?: number
  end?: number
  priority: 1 | 3 | 5
  projectId?: string
}

const MAX_TASKS = 30
const PRIO = { high: 1, medium: 3, low: 5 } as const

/** Whether some text reads like several things (a paste worth offering
    "Make tasks from this" for): two or more lines with words on them. */
export function looksLikeList(text: string): boolean {
  return text.split(/\r?\n/).filter((l) => /[\p{L}\p{N}]/u.test(l)).length >= 2
}

/** Ask the AI for the tasks in `text`. Throws AiError (or AI_FORMAT_ERROR). */
export async function draftTasks(text: string, lang: Lang, signal?: AbortSignal): Promise<DraftTask[]> {
  const today = todayStr()
  const projects = (await db.projects.filter((p) => !p.deleted && !p.archived).toArray()).slice(0, 30)
  const now = new Date()
  const dateLabel = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
  const head = `Today is ${dateLabel} (${today}).\n`
    + (projects.length ? `My projects: ${projects.map((p, i) => `p${i + 1} = ${p.title.replace(/\s+/g, ' ').slice(0, 40)}`).join(' · ')}\n` : '')
    + `\nTEXT:\n"""\n`
  const tail = `\n"""\n\nTurn the TEXT into the tasks it asks for: one task per thing to do (a list's lines are usually one each), `
    + `skipping lines that aren't something to do (greetings, headings, notes). At most ${MAX_TASKS}.\n`
    + `Reply with a JSON object {"tasks": [{"title": string, "date"?: "YYYY-MM-DD", "time"?: "HH:MM", "minutes"?: number, "priority"?: "high"|"medium"|"low", "project"?: "p#"}]}.\n`
    + `title: short and clear (under 80 characters), in the TEXT's own language, without the date or time in it. `
    + `date: only when the TEXT gives one; resolve words like "tomorrow" or "Friday" against today. time: 24h, only when the TEXT gives one. `
    + `minutes: how long, only when the TEXT says. priority: only when the TEXT marks it (urgent, ASAP, !). project: only when one clearly fits.`
  const room = Math.max(1000, aiPromptMax() - head.length - tail.length)
  const body = text.length > room ? text.slice(0, room - 1) + '…' : text
  const system = 'You turn a person\'s pasted notes into a to-do list for their planner app. Return ONLY a JSON object with the key tasks. The first character of your reply must be \'{\'. No markdown code fences, no reasoning, no extra text.'
    + (lang === 'zh' ? ' Keep Chinese text in Chinese.' : '')
  let j: { tasks?: unknown }
  try {
    j = await askAIJson(head + body + tail, system, { signal })
  } catch (e) {
    if ((e as AiError).code !== 'too_large') throw e
    const max = Math.max(1000, ((e as AiError).max ?? 4000) - 200 - head.length - tail.length)
    j = await askAIJson(head + (text.length > max ? text.slice(0, max - 1) + '…' : text) + tail, system, { signal })
  }
  const list = Array.isArray(j.tasks) ? j.tasks : []
  const out: DraftTask[] = []
  for (const raw of list.slice(0, MAX_TASKS)) {
    const a = (raw ?? {}) as Record<string, unknown>
    const title = String(a.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
    if (!title) continue
    const date = typeof a.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.date) && !Number.isNaN(Date.parse(a.date)) ? a.date : today
    const start = typeof a.time === 'string' && /^\d{1,2}:\d{2}$/.test(a.time) ? parseTime(a.time) ?? undefined : undefined
    const mins = Number(a.minutes)
    const end = start !== undefined && mins > 0 ? Math.min(start + Math.round(Math.min(mins, 600)), 23 * 60 + 59) : undefined
    const p = typeof a.priority === 'string' && a.priority in PRIO ? PRIO[a.priority as keyof typeof PRIO] : 3
    const pr = typeof a.project === 'string' && /^p\d+$/.test(a.project) ? projects[+a.project.slice(1) - 1] : undefined
    out.push({ key: uuid(), on: true, title, due: date < addDays(today, -1) ? today : date, start, end, priority: p, projectId: pr?.id })
  }
  return out
}

/** Add the ticked drafts as new tasks; returns the undo (deletes them). */
export async function addDrafts(drafts: DraftTask[]): Promise<{ n: number; undo: () => Promise<void> }> {
  const ids: string[] = []
  const nextOrder = new Map<string, number>()
  for (const d of drafts.filter((x) => x.on && x.title.trim())) {
    if (!nextOrder.has(d.due)) {
      const there = await db.tasks.where('due').equals(d.due).and((x) => !x.deleted).toArray()
      nextOrder.set(d.due, Math.max(-1, ...there.map((x) => x.sortOrder ?? 0)) + 1)
    }
    const order = nextOrder.get(d.due)!
    nextOrder.set(d.due, order + 1)
    const id = uuid()
    const task: Task = {
      id, title: d.title.trim(), state: 'open', priority: d.priority, due: d.due,
      timeBlockStart: d.start !== undefined ? `${d.due}T${hhmm(d.start)}` : undefined,
      timeBlockEnd: d.start !== undefined && d.end !== undefined && d.end > d.start ? `${d.due}T${hhmm(d.end)}` : undefined,
      estimatedHours: d.start !== undefined && d.end !== undefined && d.end > d.start ? Math.round(((d.end - d.start) / 60) * 4) / 4 : undefined,
      projectId: d.projectId,
      sortOrder: order, deleted: 0, updatedAt: Date.now(),
    }
    await writeAndQueue(db.tasks, 'task', task)
    ids.push(id)
  }
  syncNow()
  return {
    n: ids.length,
    undo: async () => {
      for (const id of ids) await patchAndQueue(db.tasks, 'task', id, { deleted: 1 })
      syncNow()
    },
  }
}
