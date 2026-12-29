// Knowledge (the owner's learning app, Knowledge_Management_System) adds its
// study sessions to the Planner through sync_push, with source 'kb' and
// sourceRef "<item key>#<plan>.<part>" (docs/linking-contract.md, version 3).
// Here: the badge on those tasks and the way back to the item.
import { useEffect, useState } from 'react'
import { db, onChanged, type Task } from '../db/db'

export const KNOWLEDGE_URL = 'https://yapseng98.github.io/Knowledge_Management_System/'
// Knowledge's own rule for an item key (kms_plans.item_key, planner-link.mjs)
const KEY = '(?:res|top|lvl|trk|own|path):[A-Za-z0-9._:-]{1,80}'
const KEY_RE = new RegExp(`^${KEY}$`)
const REF_RE = new RegExp(`^(${KEY})#(\\d{1,2})\\.(\\d{1,2})$`)

export const fromKnowledge = (t: Pick<Task, 'source'>): boolean => t.source === 'kb'

/** A Knowledge sourceRef: a plan's part ("res:s2-1-1#1.3") or just an item
    key. null: anything else — never put in a link. */
export function kbRef(ref?: string): { key: string; plan?: number; part?: number } | null {
  if (!ref) return null
  const m = REF_RE.exec(ref)
  if (m) return { key: m[1], plan: +m[2], part: +m[3] }
  return KEY_RE.test(ref) ? { key: ref } : null
}

/** The item's page in Knowledge, for a task Knowledge made. The key must
    pass Knowledge's own rule and is encoded, never pasted in as it came. */
export function knowledgeItemUrl(t: Pick<Task, 'source' | 'sourceRef'>): string | null {
  const r = fromKnowledge(t) ? kbRef(t.sourceRef) : null
  return r ? `${KNOWLEDGE_URL}#/item/${encodeURIComponent(r.key)}` : null
}

export interface KbCount { done: number; parts: number }
const planKey = (r: { key: string; plan?: number }) => `${r.key}#${r.plan}`

/** Per plan, from the Planner's own rows: parts = the distinct part numbers
    still linked to the plan, deleted ones included (a part the owner deletes
    still counts, as in Knowledge's ring; a part a Re-plan removes comes back
    unlinked, sourceRef = the plain item key, and drops out: contract v3).
    Not the highest part number: a Re-plan to more parts adds them after the
    gap (5 and 6 removed, 7 and 8 added = 6 parts, not 8). done = part
    numbers with a row ticked and not deleted. Both count each part once — a
    session the owner set to repeat had its ref copied onto every new day by
    versions before 2026-12-24, so one part can have several rows (code
    review, 2026-12-24: "3/3 ✓" with 1 of 3 done). */
export function kbCounts(rows: Pick<Task, 'source' | 'sourceRef' | 'state' | 'deleted'>[]): Map<string, KbCount> {
  const parts = new Map<string, Set<number>>()
  const done = new Map<string, Set<number>>()
  const add = (m: Map<string, Set<number>>, k: string, n: number) => m.set(k, (m.get(k) ?? new Set<number>()).add(n))
  for (const t of rows) {
    const r = fromKnowledge(t) ? kbRef(t.sourceRef) : null
    if (!r?.plan || !r.part) continue
    const k = planKey(r)
    add(parts, k, r.part)
    if (!t.deleted && t.state === 'done') add(done, k, r.part)
  }
  const out = new Map<string, KbCount>()
  for (const [k, n] of parts) out.set(k, { done: done.get(k)?.size ?? 0, parts: n.size })
  return out
}

/** "2/4" for a part of a plan (" ✓" once all are done); '' for a task that
    isn't one, which then shows just "Knowledge". */
export function kbProgress(t: Pick<Task, 'source' | 'sourceRef'>, counts: Map<string, KbCount>): string {
  const r = fromKnowledge(t) ? kbRef(t.sourceRef) : null
  const c = r?.plan ? counts.get(planKey(r)) : undefined
  if (!c?.parts) return ''
  return `${Math.min(c.done, c.parts)}/${c.parts}${c.done >= c.parts ? ' ✓' : ''}`
}

/** The plans' counts for the tasks a screen shows — read only when one of
    them is a Knowledge session, and again on every change. */
export function useKbCounts(shown: Pick<Task, 'source' | 'sourceRef'>[]): Map<string, KbCount> {
  const need = shown.some((t) => !!(fromKnowledge(t) && kbRef(t.sourceRef)?.plan))
  const [counts, setCounts] = useState<Map<string, KbCount>>(() => new Map())
  useEffect(() => {
    if (!need) return
    let alive = true
    const load = async () => {
      const rows = await db.tasks.filter((t) => t.source === 'kb').toArray()
      if (alive) setCounts(kbCounts(rows))
    }
    const off = onChanged(load)
    load()
    return () => { alive = false; off() }
  }, [need])
  return counts
}
