import { useEffect, useState } from 'react'
import { todayStr } from '../db/db'

/** Today's date ('YYYY-MM-DD'), kept current: it turns over at midnight with
    the app open, and when the app comes back to the front on a new day (a
    phone that kept it in the background overnight). Screens that read
    todayStr() once on render otherwise kept showing yesterday. */
export function useToday(): string {
  const [day, setDay] = useState(todayStr)
  useEffect(() => {
    let timer = 0
    const arm = () => {
      window.clearTimeout(timer)
      const next = new Date()
      next.setHours(24, 0, 1, 0)
      timer = window.setTimeout(check, next.getTime() - Date.now())
    }
    // timers sleep with the device, so coming back checks as well
    const check = () => { setDay(todayStr()); arm() }
    const onShow = () => { if (document.visibilityState === 'visible') check() }
    arm()
    document.addEventListener('visibilitychange', onShow)
    window.addEventListener('focus', onShow)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onShow)
      window.removeEventListener('focus', onShow)
    }
  }, [])
  return day
}

/** ISO week number (weeks start Monday) of a YYYY-MM-DD day. */
export function isoWeek(day: string): number {
  const d = new Date(day + 'T12:00')
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const wd = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - wd)
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  return Math.ceil(((t.getTime() - y0.getTime()) / 86400_000 + 1) / 7)
}
