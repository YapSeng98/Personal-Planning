// Which goals belong to the period on screen (PM-findings 2026-12-30, Must 1): Today's Year goals card shows the current
// year's year goals only, and Plan's Month goals the month on screen only. Without it, from 1 Jan last year's unfinished
// goals read "late" and both years' progress is averaged together.
// Dates are the app's local YYYY-MM-DD days (todayStr / useToday), so the year and the month turn at local midnight.
// A goal's period is its target date's. A goal with no target date has no period of its own: it stays with the current year
// (and the current month), where it was always shown. Dropped goals never count; done ones do (they are part of the period).
import type { Goal } from '../db/db'

const counts = (g: Goal) => !g.deleted && g.status !== 'abandoned'

/** The year goals of today's year (today: 'YYYY-MM-DD'). */
export function yearGoalsFor(goals: Goal[], today: string): Goal[] {
  const year = today.slice(0, 4)
  return goals.filter((g) => g.type === 'year' && counts(g) && (g.targetDate ? g.targetDate.slice(0, 4) === year : true))
}

/** The month goals of a month ('YYYY-MM'); undated ones only in today's month. */
export function monthGoalsFor(goals: Goal[], month: string, today: string): Goal[] {
  return goals.filter((g) => g.type === 'month' && counts(g) && (g.targetDate ? g.targetDate.slice(0, 7) === month : month === today.slice(0, 7)))
}

/** The month a week on Plan stands for: today's month when today is in it, else the month of its Thursday (ISO's rule,
    so 28 Dec–3 Jan 2027 seen from another week is December). days: the week's 7 dates, Monday first. */
export function weekMonth(days: string[], today: string): string {
  if (days.includes(today)) return today.slice(0, 7)
  return (days[3] ?? days[0] ?? today).slice(0, 7)
}

/** 'YYYY-MM' of the month `offset` months from today's. */
export function monthFrom(today: string, offset: number): string {
  const d = new Date(today + 'T00:00')
  d.setDate(1)
  d.setMonth(d.getMonth() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** The cards' average progress: whole percent, 0 with no goals. */
export function avgProgress(goals: Goal[]): number {
  return goals.length ? Math.round(goals.reduce((n, g) => n + g.progress, 0) / goals.length) : 0
}
