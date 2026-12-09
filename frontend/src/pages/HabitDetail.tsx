import { useEffect, useState, useCallback, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { db, todayStr, writeAndQueue, uuidFrom, patchAndQueue, cleanEmoji, habitStats, type Habit, type HabitStats, type HabitDay, onChanged } from '../db/db'
import { syncNow } from '../sync/engine'
import { aiEnabled, askAI } from '../lib/ai'
import HabitEdit from '../components/HabitEdit'
import Icon from '../components/Icon'
import { useLang } from '../lib/i18n'
import { useEscape } from '../lib/escape'

const DAY_ROW_LABELS = [1, 3, 5] // show Mon/Wed/Fri only, GitHub-style — reduces clutter

function groupWeeks(heatmap: HabitDay[]) {
  const weeks: { days: HabitDay[]; monthOf: string | null }[] = []
  for (let i = 0; i < heatmap.length; i += 7) {
    const days = heatmap.slice(i, i + 7)
    const firstOfMonth = days.find((d) => Number(d.date.slice(8, 10)) === 1)
    weeks.push({ days, monthOf: firstOfMonth ? firstOfMonth.date : null })
  }
  return weeks
}

export default function HabitDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const [habit, setHabit] = useState<Habit | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [stats, setStats] = useState<HabitStats | null>(null)
  const [editing, setEditing] = useState(false)
  const [insight, setInsight] = useState<string | null>(null)
  const [insightState, setInsightState] = useState<'idle' | 'loading' | 'err'>('idle')
  const insightAuto = useRef(false)
  const [popover, setPopover] = useState<{ date: string; count: number; top: number; left: number } | null>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const { t, lang } = useLang()

  const load = useCallback(async () => {
    if (!id) return
    const h = await db.habits.get(id)
    const valid = h && !h.deleted ? h : null
    setHabit(valid)
    setStats(valid ? await habitStats(id) : null)
    setLoaded(true)
  }, [id])

  useEffect(() => {
    load()
    return onChanged(load)
  }, [load])

  function openPopover(d: HabitDay, e: React.MouseEvent<HTMLButtonElement>) {
    if (d.future) return
    const rect = e.currentTarget.getBoundingClientRect()
    const width = 210
    const height = 150
    let left = rect.left + rect.width / 2 - width / 2
    left = Math.min(Math.max(left, 8), window.innerWidth - width - 8)
    let top = rect.bottom + 8
    if (top + height > window.innerHeight - 8) top = rect.top - height - 8
    setPopover({ date: d.date, count: d.count, top, left })
  }

  function adjustPopover(delta: number) {
    setPopover((p) => (p ? { ...p, count: Math.max(0, p.count + delta) } : p))
  }

  async function confirmPopover() {
    if (!habit || !popover) return
    const { date, count } = popover
    const existing = await db.habitLogs.where('[habitId+date]').equals([habit.id, date]).first()
    if (existing) await patchAndQueue(db.habitLogs, 'habit_log', existing.id, { count })
    else await writeAndQueue(db.habitLogs, 'habit_log', { id: await uuidFrom(`log:${habit.id}:${date}`), habitId: habit.id, date, count, deleted: 0, updatedAt: Date.now() })
    setPopover(null)
    await load()
    syncNow()
  }

  useEffect(() => {
    if (!popover) return
    function onDown(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) setPopover(null)
    }
    function onScroll() {
      setPopover(null)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [popover])
  useEscape(() => setPopover(null), !!popover)

  const generateInsight = useCallback(async (force = false) => {
    if (!id || !habit || !stats || !aiEnabled()) return
    const cacheKey = `planner_habit_insight_${id}_${todayStr()}`
    if (!force) {
      const cached = localStorage.getItem(cacheKey)
      if (cached) { setInsight(cached); return }
    }
    setInsightState('loading')
    try {
      const dayNames = lang === 'zh' ? ['日', '一', '二', '三', '四', '五', '六'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
      const weekdayLine = stats.weekday.map((c, i) => `${dayNames[i]}: ${c}`).join(', ')
      const prompt = `Habit: "${habit.name}" (target ${habit.targetPerDay}/day).\nCurrent streak: ${stats.current} days. Longest ever: ${stats.longest} days. Total days logged: ${stats.totalDays}. Last 30 days: ${stats.last30Rate}% hit rate.\nDays logged by weekday: ${weekdayLine}.\nGive me a short, specific insight and one practical suggestion to help me keep this habit going.`
      const system = lang === 'zh'
        ? '你是一位简洁、真诚的习惯教练。用2-3个短句：指出数据中一个真实的规律（比如哪天最容易中断），并给一个具体、可执行的建议。不要泛泛而谈，不要列表，最多一个表情。不要输出任何思考过程或前言，直接给出最终建议。用中文回复。'
        : "You are a concise, honest habit coach. In 2-3 short sentences: point out one real pattern in the data (e.g. which day breaks the chain), and give one specific, actionable suggestion. No generic advice, no lists, at most one emoji. Do not include any reasoning or preamble — output only the final insight."
      const before = insight
      const text = await askAI(prompt, system, { stream: true, onText: setInsight }).catch((e) => { setInsight(before); throw e })
      setInsight(text)
      localStorage.setItem(cacheKey, text)
      setInsightState('idle')
    } catch {
      setInsightState('err')
    }
  }, [id, habit, stats, lang, insight])

  useEffect(() => {
    if (!habit || !stats || !id || !aiEnabled()) return
    const cached = localStorage.getItem(`planner_habit_insight_${id}_${todayStr()}`)
    if (cached) { setInsight(cached); return }
    if (insightAuto.current) return
    insightAuto.current = true
    generateInsight()
  }, [habit, stats, id, generateInsight])

  if (!loaded) return <div className="greet"><h1>{t('habit.detailTitle')}</h1></div>

  if (!habit) {
    return (
      <div>
        <div className="greet page-head">
          <div><h1>{t('habit.notFound')}</h1></div>
        </div>
        <div className="card empty-cta">
          <p>{t('habit.notFoundSub')}</p>
          <button className="btn btn-primary" onClick={() => navigate('/')}>{t('habit.backToday')}</button>
        </div>
      </div>
    )
  }

  const s = stats!
  const maxWeekday = Math.max(1, ...s.weekday)
  const weekdayLbl = 'SMTWTFS'
  const weeks = groupWeeks(s.heatmap)

  return (
    <div>
      <div className="greet page-head">
        <div className="hd-title-wrap">
          <div className="hd-title-row">
            <button className="hd-back" onClick={() => navigate(-1)} aria-label={t('common.cancel')}><Icon name="chevronLeft" size={18} /></button>
            <h1>{cleanEmoji(habit.emoji, habit.name)} {habit.name}</h1>
          </div>
          <div className="sub">{t('habit.targetLine', { n: habit.targetPerDay })}</div>
        </div>
        <button className="btn" onClick={() => setEditing(true)}>{t('habit.editBtn')}</button>
      </div>

      {s.totalDays === 0 ? (
        <div className="card empty-cta">
          <p>{t('habit.noLogsYet')}</p>
        </div>
      ) : (
        <>
          <div className="stat-row">
            <div className="stat-tile">
              <div className="stat-v num">{s.current}</div>
              <div className="stat-l">{t('habit.currentStreak')}</div>
              <div className="stat-sub"><Icon name="flame" size={11} strokeWidth={2.3} className="ic-in" /> {t(s.current === 1 ? 'ins.day' : 'ins.days')}</div>
            </div>
            <div className="stat-tile">
              <div className="stat-v num">{s.longest}</div>
              <div className="stat-l">{t('habit.longestStreak')}</div>
              <div className="stat-sub">{t('habit.everRecorded')}</div>
            </div>
            <div className="stat-tile">
              <div className="stat-v num">{s.totalDays}</div>
              <div className="stat-l">{t('habit.totalDays')}</div>
              <div className="stat-sub">{s.firstLogDate ? t('habit.since', { date: s.firstLogDate }) : ''}</div>
            </div>
            <div className="stat-tile">
              <div className="stat-v num">{s.last30Rate}<span className="stat-u">%</span></div>
              <div className="stat-l">{t('habit.last30')}</div>
              <div className="stat-sub">{t('habit.last30Sub')}</div>
            </div>
          </div>

          {aiEnabled() && (
            <div className="card card-ai briefing habit-insight">
              <div className="lbl grad-text">
                ✦ {t('habit.aiInsight')}
                <button
                  className="insight-refresh"
                  onClick={() => generateInsight(true)}
                  disabled={insightState === 'loading'}
                  aria-label={t('today.refresh')}
                  title={t('today.refresh')}
                >
                  {insightState === 'loading' ? '…' : <Icon name="reload" size={14} strokeWidth={2.1} />}
                </button>
              </div>
              <div className="txt">
                {insight ?? (insightState === 'loading' ? t('rev.drafting') : insightState === 'err' ? t('rev.draftErr') : '')}
              </div>
            </div>
          )}

          <div className="section-h">{t('habit.byWeekday')}</div>
          <div className="card chart-card">
            <div className="chart-bars" role="img" aria-label={`${habit.name}: ${s.weekday.map((c, i) => `${weekdayLbl[i]} ${c}`).join(', ')}`}>
              {s.weekday.map((c, i) => (
                <div className="cb-col" key={i} title={`${weekdayLbl[i]}: ${c}`}>
                  <div className="cb-track">
                    <div className="cb-done" style={{ height: `${(c / maxWeekday) * 100}%` }} />
                  </div>
                  <span className="cb-lbl">{weekdayLbl[i]}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="section-h">{t('habit.calendar')}</div>
          <div className="row-sub" style={{ marginBottom: '0.5rem' }}>{t('habit.calendarHint')}</div>
          <div className="card heatmap-card">
            <div className="heatmap-scroll">
              <div className="heatmap-months">
                {weeks.map((w, i) => (
                  <span key={i} className="hm-month">
                    {w.monthOf ? new Date(w.monthOf + 'T00:00').toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-US', { month: 'short' }) : ''}
                  </span>
                ))}
              </div>
              <div className="heatmap-row">
                <div className="hm-daylabels">
                  {weekdayLbl.split('').map((l, i) => (
                    <span key={i} className="hm-daylabel">{DAY_ROW_LABELS.includes(i) ? l : ''}</span>
                  ))}
                </div>
                <div className="heatmap">
                  {weeks.map((w, wi) => (
                    <div className="hm-week" key={wi}>
                      {w.days.map((d) => {
                        const intensity = habit.targetPerDay > 0 ? Math.min(1, d.count / habit.targetPerDay) : d.hit ? 1 : 0
                        return (
                          <button
                            key={d.date}
                            type="button"
                            className={`hm-cell hm-cell-btn ${d.hit ? 'hit' : ''} ${d.count > 0 ? 'logged' : ''} ${d.future ? 'future' : ''} ${d.isToday ? 'today' : ''}`}
                            style={d.count > 0 ? { opacity: 0.35 + intensity * 0.65 } : undefined}
                            title={d.future ? '' : `${d.date}: ${d.count}/${habit.targetPerDay}`}
                            disabled={d.future}
                            onClick={(e) => openPopover(d, e)}
                            aria-label={d.future ? d.date : `${d.date}: ${d.count} of ${habit.targetPerDay}. Tap to edit.`}
                          />
                        )
                      })}
                    </div>
                  ))}
                </div>
              </div>
              <div className="hm-legend">
                <span>{t('habit.less')}</span>
                <span className="hm-cell" />
                <span className="hm-cell hit" style={{ opacity: 0.45 }} />
                <span className="hm-cell hit" style={{ opacity: 0.75 }} />
                <span className="hm-cell hit" />
                <span>{t('habit.more')}</span>
                <span className="hm-legend-today"><span className="hm-cell today" /> {t('habit.todayLbl')}</span>
              </div>
            </div>
          </div>
        </>
      )}

      {editing && <HabitEdit habit={habit} onClose={() => setEditing(false)} />}

      {popover && (
        <div className="card hm-popover" ref={popoverRef} style={{ top: popover.top, left: popover.left }}>
          <div className="hm-popover-date">
            {new Date(popover.date + 'T00:00').toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
          </div>
          <div className="hm-popover-stepper">
            <button type="button" className="hm-step-btn" onClick={() => adjustPopover(-1)} disabled={popover.count <= 0} aria-label={t('habit.logMinus')}>−</button>
            <span className="hm-popover-count num">{popover.count}<span className="stat-u">/{habit.targetPerDay}</span></span>
            <button type="button" className="hm-step-btn" onClick={() => adjustPopover(1)} aria-label={t('habit.logPlus')}>+</button>
          </div>
          <div className="hm-popover-actions">
            <button type="button" className="btn" onClick={() => setPopover(null)}>{t('common.cancel')}</button>
            <button type="button" className="btn btn-primary" onClick={confirmPopover}>{t('habit.logSave')}</button>
          </div>
        </div>
      )}
    </div>
  )
}
