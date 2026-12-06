import { useEffect, useRef, useState, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { db, uuid, writeAndQueue, patchAndQueue, rollUpGoal, type Goal, type GoalType, onChanged } from '../db/db'
import { patchFrom } from '../sync/fields'
import { syncNow } from '../sync/engine'
import Select from '../components/Select'
import AutoTextarea from '../components/AutoTextarea'
import TaskForm from '../components/TaskForm'
import Icon from '../components/Icon'
import { useLang } from '../lib/i18n'
import { useEscape } from '../lib/escape'
import { useToday } from '../lib/today'
import { compareNames } from '../lib/folders'
import { paceOf, paceLine, type Pace } from '../lib/pace'
import { type TFn } from '../lib/i18n'

const ORDER: GoalType[] = ['vision', 'year', 'quarter', 'month', 'week']
const STATUSES = ['not_started', 'in_progress', 'at_risk', 'completed', 'abandoned'] as const

const blank = {
  title: '',
  why: '',
  type: 'year' as GoalType,
  parentId: '',
  targetDate: '',
  status: 'not_started' as Goal['status'],
  progress: '0', // text while editing — parsed on save so clearing doesn't snap to 0
  manual: false, // progress set by hand (the roll-up leaves it alone)
}

const ACTIVE = (g: Goal) => g.status !== 'completed' && g.status !== 'abandoned'
const CLOSED = (g: Goal) => g.status === 'completed' || g.status === 'abandoned'

/** The page's order (2026-12-01, the owner: "arrange the card"): what's still
    going first — the nearest target date first — then goals at 100% that
    aren't marked done, then (folded away) the done and dropped ones. */
function arrange(list: Goal[]): Goal[] {
  const rank = (g: Goal) => (CLOSED(g) ? 2 : g.progress >= 100 ? 1 : 0)
  return [...list].sort((a, b) => rank(a) - rank(b)
    || (a.targetDate ?? '9999').localeCompare(b.targetDate ?? '9999')
    || b.progress - a.progress
    || compareNames(a.title, b.title))
}

/** A progress ring: the goal's colour says how it's doing. */
function Ring({ p, state, size = 52 }: { p: number; state: string; size?: number }) {
  return (
    <span className={`gring ${state}`} style={{ ['--p' as string]: Math.min(100, Math.max(0, p)), width: size, height: size }} aria-hidden>
      <b className="num">{p}<small>%</small></b>
    </span>
  )
}

/** How a goal is doing, for colours: done, ahead / on pace, behind, late, or no date. */
function stateOf(g: Goal, pace: Pace | null): string {
  if (g.status === 'completed' || g.progress >= 100) return 'done'
  if (g.status === 'abandoned') return 'dropped'
  if (g.status === 'at_risk') return 'behind'
  return pace?.state ?? 'none'
}

/** "31 Aug 2027" */
const shortDate = (d: string, lang: string) => new Date(d + 'T00:00').toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

/** The goals map: each goal with the ones that roll up into it, as a tree. */
function GoalTree({ goals, today, onOpen, t }: { goals: Goal[]; today: string; onOpen: (g: Goal) => void; t: TFn }) {
  const ids = new Set(goals.map((g) => g.id))
  const kids = (id: string) => arrange(goals.filter((g) => g.parentId === id))
  const roots = arrange(goals.filter((g) => !g.parentId || !ids.has(g.parentId)))
    .sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type))
  const node = (g: Goal, depth: number): React.ReactNode => {
    const pace = paceOf(g, today)
    const ch = kids(g.id)
    return (
      <li key={g.id} className={`gt-item ${depth === 0 ? 'root' : ''}`}>
        <button type="button" className={`gt-node ${stateOf(g, pace)} ${CLOSED(g) ? 'closed' : ''}`} onClick={() => onOpen(g)}>
          <Ring p={g.progress} state={stateOf(g, pace)} size={depth === 0 ? 44 : 34} />
          <span className="gt-text">
            <span className="gt-lvl">{t('level.' + g.type)}{ch.length > 0 && <> · {t('goals.nUnder', { n: ch.length })}</>}</span>
            <span className="gt-title">{g.title}</span>
          </span>
          {pace && <span className={`gt-pace ${pace.state}`}>{paceLine(pace, t)}</span>}
        </button>
        {ch.length > 0 && <ul className="gt-kids">{ch.map((c) => node(c, depth + 1))}</ul>}
      </li>
    )
  }
  return <ul className="gt-tree">{roots.map((g) => node(g, 0))}</ul>
}

export default function Goals() {
  const [goals, setGoals] = useState<Goal[]>([])
  // goals with something open to do next: an open task linked, or an open goal under them
  const [moving, setMoving] = useState<Set<string>>(new Set())
  const [stepFor, setStepFor] = useState<Goal | null>(null)
  const today = useToday()
  const [open, setOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  // The goal as it was when the sheet opened — saving sends only what the
  // form changed relative to it.
  const openedRef = useRef<Goal | null>(null)
  const [form, setForm] = useState({ ...blank })
  const [submitting, setSubmitting] = useState(false)
  const [searchParams, setSearchParams] = useSearchParams()
  const { t, lang } = useLang()
  useEscape(() => setOpen(false), open)
  // Cards (by level) or the Map (what rolls up into what)
  const [view, setView] = useState<'cards' | 'map'>(() => (localStorage.getItem('planner_goals_view') === 'map' ? 'map' : 'cards'))
  const pickView = (v: 'cards' | 'map') => { localStorage.setItem('planner_goals_view', v); setView(v) }
  async function markDone(g: Goal) {
    await patchAndQueue(db.goals, 'goal', g.id, { status: 'completed' })
    syncNow()
  }

  const load = useCallback(async () => {
    const gs = await db.goals.filter((g) => !g.deleted).toArray()
    const open = await db.tasks.where('goalId').anyOf(gs.map((g) => g.id))
      .and((x) => !x.deleted && (x.state === 'open' || x.state === 'in_progress')).toArray()
    const busy = new Set(open.map((x) => x.goalId!))
    for (const g of gs) if (g.parentId && g.status !== 'completed' && g.status !== 'abandoned') busy.add(g.parentId)
    setGoals(gs)
    setMoving(busy)
  }, [])
  useEffect(() => {
    load()
    return onChanged(load)
  }, [load])

  // Deep-link from search: /goals?edit=<id> opens that goal's editor once
  // its data has loaded, then clears the param so it doesn't reopen later.
  useEffect(() => {
    const editId = searchParams.get('edit')
    if (!editId || goals.length === 0) return
    const g = goals.find((x) => x.id === editId)
    if (g) startEdit(g)
    setSearchParams({}, { replace: true })
  }, [goals, searchParams])

  function startCreate(type?: GoalType) {
    setEditingId(null)
    setForm({ ...blank, type: type ?? blank.type })
    setOpen(true)
  }

  function startEdit(g: Goal) {
    openedRef.current = g
    setEditingId(g.id)
    setForm({
      title: g.title,
      why: g.whyItMatters ?? '',
      type: g.type,
      parentId: g.parentId ?? '',
      targetDate: g.targetDate ?? '',
      status: g.status,
      progress: String(g.progress),
      manual: !!g.progressManual,
    })
    setOpen(true)
  }

  async function save() {
    if (!form.title.trim() || submitting) return
    setSubmitting(true)
    try {
      const goal: Goal = {
        id: editingId ?? uuid(),
        title: form.title.trim(),
        whyItMatters: form.why.trim() || undefined,
        type: form.type,
        parentId: form.parentId || undefined,
        targetDate: form.targetDate || undefined,
        status: form.status,
        progress: Math.max(0, Math.min(100, parseInt(form.progress, 10) || 0)),
        progressManual: form.manual ? 1 : 0,
        deleted: 0,
        updatedAt: Date.now(),
      }
      if (editingId && openedRef.current) {
        const opened = openedRef.current
        const saved = await patchAndQueue(db.goals, 'goal', editingId,
          patchFrom({ ...opened, progressManual: opened.progressManual ? 1 : 0 }, goal, ['title', 'whyItMatters', 'type', 'parentId', 'targetDate', 'status', 'progress', 'progressManual']))
        if (opened.parentId && opened.parentId !== saved?.parentId) await rollUpGoal(opened.parentId)
      } else {
        // a new goal sends progressManual only when it's set by hand: the
        // default needn't wait for a database that doesn't have the field yet
        const { progressManual, ...rest } = goal
        await writeAndQueue(db.goals, 'goal', progressManual ? goal : rest)
      }
      await rollUpGoal(goal.id) // refresh: from linked tasks if any, then ancestors
      setOpen(false)
      syncNow()
    } finally {
      setSubmitting(false)
    }
  }

  async function remove() {
    if (!editingId) return
    const g = await db.goals.get(editingId)
    if (!g) return
    await patchAndQueue(db.goals, 'goal', g.id, { deleted: 1 })
    if (g.parentId) await rollUpGoal(g.parentId)
    setOpen(false)
    syncNow()
  }

  const byId = new Map(goals.map((g) => [g.id, g]))
  const parentOptions = goals.filter(
    (g) => g.id !== editingId && ORDER.indexOf(g.type) === ORDER.indexOf(form.type) - 1,
  )
  // the goal being edited has tasks or goals under it, which work its progress out
  const [autoParts, setAutoParts] = useState(false)
  useEffect(() => {
    if (!open || !editingId) { setAutoParts(false); return }
    let live = true
    Promise.all([
      db.tasks.where('goalId').equals(editingId).and((x) => !x.deleted && x.state !== 'cancelled').count(),
      db.goals.where('parentId').equals(editingId).and((x) => !x.deleted).count(),
    ]).then(([a, b]) => { if (live) setAutoParts(a + b > 0) })
    return () => { live = false }
  }, [open, editingId])

  return (
    <div>
      <div className="greet page-head goals-head">
        <div>
          <h1>{t('goals.title')}</h1>
          <div className="sub">{t('goals.sub')}</div>
        </div>
        <button className="btn btn-primary" onClick={() => startCreate()}>{t('goals.add')}</button>
      </div>

      {goals.length > 0 && (() => {
        // the numbers: how the goals are doing overall (visions roll up from the rest)
        const work = goals.filter((g) => g.type !== 'vision' && g.status !== 'abandoned')
        const avg = work.length ? Math.round(work.reduce((n, g) => n + g.progress, 0) / work.length) : 0
        const active = goals.filter((g) => ACTIVE(g) && g.progress < 100)
        const paced = active.map((g) => paceOf(g, today)).filter((x): x is Pace => !!x)
        const on = paced.filter((x) => x.state === 'on' || x.state === 'ahead').length
        const stalledN = active.filter((g) => g.type !== 'vision' && !moving.has(g.id)).length
        const doneN = goals.filter((g) => g.status === 'completed' || (g.progress >= 100 && g.status !== 'abandoned')).length
        return (
          <div className="kpis goals-kpis">
            <div className="card kpi kpi-today">
              <div className="kpi-k"><i className="kd" />{t('goals.kOverall')}</div>
              <div className="kpi-ring" style={{ ['--p' as string]: avg }} aria-hidden />
              <div className="kpi-v num">{avg}<small>%</small></div>
              <div className="kpi-s">{t('goals.kOverallSub', { n: work.length })}</div>
            </div>
            <div className="card kpi kpi-next">
              <div className="kpi-k"><i className="kd" />{t('goals.kActive')}</div>
              <div className="kpi-v num">{active.length}</div>
              <div className="kpi-s num">{stalledN ? t('goals.kNeedStep', { n: stalledN }) : t('goals.kAllMoving')}</div>
            </div>
            <div className="card kpi kpi-week">
              <div className="kpi-k"><i className="kd" />{t('goals.kOnPace')}</div>
              <div className="kpi-v num">{on}<small>/ {paced.length}</small></div>
              <div className="kpi-s num">{paced.length - on ? t('goals.kBehind', { n: paced.length - on }) : t('goals.kNoneBehind')}</div>
            </div>
            <div className="card kpi kpi-streak">
              <div className="kpi-k"><i className="kd" />{t('goals.kDone')}</div>
              <div className="kpi-v num">{doneN}</div>
              <div className="kpi-s">{t('goals.kDoneSub')}</div>
            </div>
          </div>
        )
      })()}

      {goals.length > 0 && (
        <div className="goals-tools">
          <div className="view-seg" role="radiogroup" aria-label={t('goals.view')}>
            {(['cards', 'map'] as const).map((v) => (
              <button key={v} type="button" role="radio" aria-checked={view === v} className={view === v ? 'on' : ''} onClick={() => pickView(v)}>
                {t(v === 'cards' ? 'goals.viewCards' : 'goals.viewMap')}
              </button>
            ))}
          </div>
          <span className="goals-tools-hint">{t(view === 'map' ? 'goals.mapHint' : 'goals.cardsHint')}</span>
        </div>
      )}

      {view === 'map' ? (
        <div className="card goals-map"><GoalTree goals={goals} today={today} onOpen={startEdit} t={t} /></div>
      ) : ORDER.map((lvl) => {
        const all = arrange(goals.filter((g) => g.type === lvl))
        if (all.length === 0) return null
        const shown = all.filter((g) => !CLOSED(g))
        const closed = all.filter(CLOSED)
        const lvlAvg = Math.round(all.filter((g) => g.status !== 'abandoned').reduce((n, g, _i, arr) => n + g.progress / arr.length, 0))
        const card = (g: Goal) => {
          const pace = paceOf(g, today)
          const st = stateOf(g, pace)
          const kidsOf = goals.filter((c) => c.parentId === g.id)
          // nothing open to do next (a goal at 100% is done so far — its status is the owner's call)
          const stalled = g.type !== 'vision' && ACTIVE(g) && g.progress < 100 && !moving.has(g.id)
          const parent = g.parentId ? byId.get(g.parentId) : undefined
          if (lvl === 'vision') return (
            <div key={g.id} className={`card goal-card vision-card ${st}`}>
              <button type="button" className="goal-open" onClick={() => startEdit(g)}>
                <Ring p={g.progress} state={st} size={84} />
                <span className="vc-text">
                  <span className="vc-title">{g.title}</span>
                  {g.whyItMatters?.trim() && <span className="vc-why">{g.whyItMatters}</span>}
                  <span className="vc-meta">{t('status.' + g.status)}{kidsOf.length > 0 && <> · {t('goals.nUnder', { n: kidsOf.length })}</>}</span>
                </span>
              </button>
              {kidsOf.length > 0 && (
                <div className="vc-kids">
                  {arrange(kidsOf).slice(0, 3).map((c) => (
                    <button key={c.id} type="button" className="vc-kid" onClick={() => startEdit(c)}>
                      <span className="vc-kid-t">{c.title}</span><b className="num">{c.progress}%</b>
                    </button>
                  ))}
                  {kidsOf.length > 3 && <span className="vc-more num">+{kidsOf.length - 3}</span>}
                </div>
              )}
            </div>
          )
          return (
            <div key={g.id} className={`card goal-card gc-${st} ${pace ? `pace-${pace.state}` : ''} ${CLOSED(g) ? 'closed' : ''}`}>
              <button type="button" className="goal-open" onClick={() => startEdit(g)}>
                <Ring p={g.progress} state={st} />
                <span className="gc-text">
                  <span className="t">{g.title}</span>
                  {parent && <span className="gc-parent">↑ {parent.title}</span>}
                  {g.whyItMatters?.trim() && <span className="goal-why"><span className="twhy-k">{t('why.k')}</span><span className="goal-why-t">{g.whyItMatters}</span></span>}
                </span>
                <span className="pbar goal-pbar">
                  <i style={{ width: `${g.progress}%` }} />
                  {/* where an even pace would be today */}
                  {pace && pace.state !== 'late' && <b className="pace-mark" style={{ left: `${pace.expected}%` }} aria-hidden />}
                </span>
                <span className="gc-foot">
                  {pace ? <span className={`pace-line ${pace.state}`}>{paceLine(pace, t)}</span>
                    : <span className="gc-status">{t('status.' + g.status)}</span>}
                  {g.targetDate && <span className="gc-date num">{shortDate(g.targetDate, lang)}</span>}
                </span>
              </button>
              {stalled && (
                <div className="goal-stalled">
                  <span>{t('goals.noStep')}</span>
                  <button type="button" className="btn goal-step" onClick={() => setStepFor(g)}>
                    <Icon name="plus" size={13} strokeWidth={2.4} />{t('goals.addStep')}
                  </button>
                </div>
              )}
              {ACTIVE(g) && g.progress >= 100 && (
                <div className="goal-stalled goal-reached">
                  <span>{t('goals.reached')}</span>
                  <button type="button" className="btn goal-step" onClick={() => markDone(g)}>
                    <Icon name="check" size={13} strokeWidth={2.6} />{t('goals.markDone')}
                  </button>
                </div>
              )}
            </div>
          )
        }
        return (
          <section key={lvl} className={`goals-level lvl-${lvl}`}>
            <div className="section-h goals-lvl-h">
              <span className="gl-name">{t('level.' + lvl)}</span>
              <span className="gl-count num">{all.length}</span>
              {lvl !== 'vision' && <span className="gl-bar" aria-hidden><i style={{ width: `${lvlAvg}%` }} /></span>}
              {lvl !== 'vision' && <span className="gl-avg num">{lvlAvg}%</span>}
              <button type="button" className="gl-add" onClick={() => startCreate(lvl)} aria-label={t('goals.addAt', { level: t('level.' + lvl) })} title={t('goals.addAt', { level: t('level.' + lvl) })}>
                <Icon name="plus" size={14} strokeWidth={2.4} />
              </button>
            </div>
            <div className={`goals-grid ${lvl === 'vision' ? 'vision-grid' : ''}`}>
              {shown.map(card)}
            </div>
            {closed.length > 0 && (
              <details className="goals-done">
                <summary>{t('goals.doneFold', { n: closed.length })}</summary>
                <div className="goals-grid">{closed.map(card)}</div>
              </details>
            )}
          </section>
        )
      })}
      {goals.length === 0 && <div className="empty">{t('goals.empty')}</div>}
      {stepFor && <TaskForm task={null} preset={{ goalId: stepFor.id }} onClose={() => setStepFor(null)} />}

      {open && (
        <div className="sheet-backdrop" onClick={() => setOpen(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-body">
            <input
              type="text"
              autoFocus
              placeholder={t('goals.titlePh')}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              onKeyDown={(e) => e.key === 'Enter' && save()}
            />
            <div className="f goal-why-f">
              <label className="fl" htmlFor="goal-why">{t('goals.why')}</label>
              <AutoTextarea
                id="goal-why"
                rows={2}
                value={form.why}
                placeholder={t('goals.whyPh')}
                onChange={(e) => setForm({ ...form, why: e.target.value })}
              />
            </div>
            <div className="form-grid">
              <div className="f-pair">
                <div className="f">
                  <label className="fl">{t('goals.level')}</label>
                  <Select
                    ariaLabel={t('goals.level')}
                    value={form.type}
                    onChange={(v) => setForm({ ...form, type: v as GoalType, parentId: '' })}
                    options={ORDER.map((lvl) => ({ value: lvl, label: t('level.' + lvl) }))}
                  />
                </div>
                <div className="f">
                  <label className="fl">{t('goals.status')}</label>
                  <Select
                    ariaLabel={t('goals.status')}
                    value={form.status}
                    onChange={(v) => setForm({ ...form, status: v as Goal['status'] })}
                    options={STATUSES.map((s) => ({ value: s, label: t('status.' + s) }))}
                  />
                </div>
              </div>
              {parentOptions.length > 0 && (
                <div className="f">
                  <label className="fl">{t('goals.parent')}</label>
                  <Select
                    ariaLabel={t('goals.parent')}
                    value={form.parentId}
                    onChange={(v) => setForm({ ...form, parentId: v })}
                    options={[{ value: '', label: t('goals.noParent') }, ...parentOptions.map((p) => ({ value: p.id, label: `↑ ${p.title}` }))]}
                  />
                </div>
              )}
              <div className="f-pair">
                <div className="f">
                  <label className="fl">{t('goals.targetDate')}</label>
                  <div className={`date-wrap ${form.targetDate ? '' : 'no-val'}`} data-ph={t('task.tapToSet')}>
                    <input
                      type="date"
                      value={form.targetDate}
                      onChange={(e) => setForm({ ...form, targetDate: e.target.value })}
                    />
                  </div>
                </div>
                <div className="f">
                  <label className="fl">{t('goals.progress')}</label>
                  <input
                    type="number" min="0" max="100" inputMode="numeric" placeholder="0"
                    value={form.progress}
                    // typing a number on a goal its tasks / goals add up turns on "set it myself"
                    onChange={(e) => setForm({ ...form, progress: e.target.value, manual: form.manual || (!!editingId && autoParts) })}
                  />
                </div>
              </div>
              {/* how progress is decided: from its tasks / goals, or by hand */}
              <div className="f">
                <label className="fl">{t('goals.progressFrom')}</label>
                <div className="seg goal-prog-seg" role="radiogroup" aria-label={t('goals.progressFrom')}>
                  <button type="button" role="radio" aria-checked={!form.manual} className={`seg-btn ${!form.manual ? 'on' : ''}`} onClick={() => setForm({ ...form, manual: false })}>
                    <b>{t('goals.progAuto')}</b>
                  </button>
                  <button type="button" role="radio" aria-checked={form.manual} className={`seg-btn ${form.manual ? 'on' : ''}`} onClick={() => setForm({ ...form, manual: true })}>
                    <b>{t('goals.progManual')}</b>
                  </button>
                </div>
              </div>
            </div>
            <p className="hint">{form.manual ? t('goals.hintManual') : autoParts ? t('goals.hintAuto') : t('goals.hint')}</p>
            </div>
            <div className="row sheet-actions" style={{ justifyContent: editingId ? 'space-between' : 'flex-end' }}>
              {editingId && <button className="btn btn-danger" onClick={remove} disabled={submitting}>{t('common.delete')}</button>}
              <span style={{ display: 'flex', gap: '0.6rem' }}>
                <button className="btn" onClick={() => setOpen(false)} disabled={submitting}>{t('common.cancel')}</button>
                <button className="btn btn-primary" onClick={save} disabled={submitting}>{editingId ? t('goals.save') : t('goals.addGoal')}</button>
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
