import { useEffect, useState, useCallback, useMemo } from 'react'
import { NavLink } from 'react-router-dom'
import { db, type Goal, onChanged } from '../db/db'
import { useLang } from '../lib/i18n'
import { useToday } from '../lib/today'
import { paceOf, paceLine } from '../lib/pace'
import { yearGoalsFor, avgProgress } from '../lib/goalPeriod'

/** Right-hand rail on laptop: every Year goal, each with its own progress
    bar — a single goal used to stand in for all of them (Dexie's .first(),
    arbitrary order), silently hiding the rest whenever there was more than
    one — and whether it's on pace (lib/pace.ts). Week momentum + streak live
    inline on the Today screen, so the rail complements rather than repeats. */
export default function Insights() {
  const [all, setAll] = useState<Goal[]>([])
  const { t } = useLang()
  const today = useToday()
  // this year's goals only (Must 1, 2026-12-30): from 1 Jan last year's stay on the Goals page, not in this card or its average
  const goals = useMemo(() => yearGoalsFor(all, today), [all, today])

  const load = useCallback(() => {
    db.goals.filter((x) => x.type === 'year' && !x.deleted).sortBy('title').then(setAll)
  }, [])

  useEffect(() => {
    load()
    return onChanged(load)
  }, [load])

  // Today's right half (2026-11-29, beside the habits): the year goals, their
  // average, and a way to set one when there are none
  if (goals.length === 0) return (
    <aside className="insights" aria-label="Insights">
      <div className="card ins-card-list ins-empty">
        <div className="ins-h">{t('ins.yearGoals')}</div>
        <p>{t('ins.none')}</p>
        <NavLink to="/goals" className="btn">{t('ins.set')}</NavLink>
      </div>
    </aside>
  )

  const avg = avgProgress(goals)
  return (
    <aside className="insights" aria-label="Insights">
      <div className="card ins-card-list">
        <div className="ins-head">
          <div className="ins-h">{t(goals.length === 1 ? 'ins.yearGoal' : 'ins.yearGoals')}</div>
          <span className="ins-sum num">{t('ins.avg', { n: goals.length, p: avg })}</span>
          <span className="ins-ring" style={{ ['--p' as string]: avg }} role="img" aria-label={t('ins.avg', { n: goals.length, p: avg })} />
        </div>
        <div className="ins-list">
        {goals.map((g) => {
          const pace = paceOf(g, today)
          return (
            <div className="yg-row" key={g.id}>
              <div className="yg-top">
                <span className="yg-title">{g.title}</span>
                <span className="yg-pct num">{g.progress}%</span>
              </div>
              <div className="pbar goal-pbar">
                <i style={{ width: `${g.progress}%` }} />
                {pace && pace.state !== 'late' && <b className="pace-mark" style={{ left: `${pace.expected}%` }} aria-hidden />}
              </div>
              {pace && <div className={`pace-line ${pace.state}`}>{paceLine(pace, t)}</div>}
            </div>
          )
        })}
        </div>
      </div>
    </aside>
  )
}
