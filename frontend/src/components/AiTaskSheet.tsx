import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { db, addDays, type Project } from '../db/db'
import { useLang } from '../lib/i18n'
import { useEscape } from '../lib/escape'
import { useToday } from '../lib/today'
import { showToast } from '../lib/toast'
import { aiErrorText } from '../lib/ai'
import { hhmm } from '../lib/command'
import { draftTasks, addDrafts, type DraftTask } from '../lib/brainDump'
import { projectColorVar } from '../lib/projectColors'
import Icon from './Icon'

const PRIVACY_SEEN = 'planner_ai_privacy_dump'
const PRIO_NEXT = { 1: 3, 3: 5, 5: 1 } as const
const PRIO_KEY = { 1: 'task.prioHigh', 3: 'task.prioMed', 5: 'task.prioLow' } as const
const PRIO_COLOR = { 1: 'var(--accent)', 3: 'var(--amber)', 5: 'var(--ok)' } as const
const toMin = (v: string) => { const [h, m] = v.split(':').map(Number); return h * 60 + m }

/** Brain dump's checklist sheet (P-010): the AI drafts tasks from `text`;
    each row can be unticked, renamed, given another day, time or priority;
    "Add N tasks" adds the ticked ones with one undo. Drawn on document.body,
    so it sits above whatever opened it (Today's header card leans in 3D under
    the mouse, which would trap a fixed sheet inside it). */
export default function AiTaskSheet({ text, onClose, onAdded }: { text: string; onClose: () => void; onAdded?: (n: number) => void }) {
  const { t, lang } = useLang()
  const today = useToday()
  const [state, setState] = useState<'drafting' | 'ready' | 'err'>('drafting')
  const [err, setErr] = useState('')
  const [rows, setRows] = useState<DraftTask[]>([])
  const [projects, setProjects] = useState<Record<string, Project>>({})
  const [busy, setBusy] = useState(false)
  const [privacy] = useState(() => !localStorage.getItem(PRIVACY_SEEN))
  const run = useRef(0)
  // the request in flight: stopped when the sheet closes or drafts again
  const req = useRef<AbortController | null>(null)
  useEscape(onClose)

  async function draft() {
    const n = ++run.current
    req.current?.abort()
    const ac = new AbortController()
    req.current = ac
    setState('drafting')
    try {
      const list = await draftTasks(text, lang, ac.signal)
      if (n !== run.current) return
      localStorage.setItem(PRIVACY_SEEN, '1')
      setRows(list)
      setState('ready')
    } catch (e) {
      if (n !== run.current) return
      setErr(aiErrorText(e, t))
      setState('err')
    }
  }
  /** The sheet closed (or the text changed): a late answer is ignored, and the request stops. */
  function stopDraft() {
    run.current++
    req.current?.abort()
  }
  useEffect(() => {
    draft()
    db.projects.toArray().then((ps) => setProjects(Object.fromEntries(ps.map((p) => [p.id, p]))))
    return stopDraft
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])

  const set = (key: string, patch: Partial<DraftTask>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const ticked = rows.filter((r) => r.on && r.title.trim()).length
  const dayName = (d: string) => d === today ? t('task.today') : d === addDays(today, 1) ? t('task.tomorrow')
    : new Date(d + 'T00:00').toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' })

  async function add() {
    if (!ticked || busy) return
    setBusy(true)
    try {
      const { n, undo } = await addDrafts(rows)
      onClose()
      onAdded?.(n)
      showToast({ kind: 'note', text: t(n === 1 ? 'ai.added1' : 'ai.added', { n }), action: { label: t('ask.undo'), run: () => { undo() } } })
    } finally {
      setBusy(false)
    }
  }

  return createPortal(
    <div className="sheet-backdrop" onClick={(e) => { e.stopPropagation(); onClose() }}>
      <div className="sheet ai-sheet" role="dialog" aria-modal="true" aria-labelledby="ai-sheet-title" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-body">
          <div className="ai-sheet-h">
            <span className="ai-spark" aria-hidden>✦</span>
            <b id="ai-sheet-title">{state === 'ready' ? t(rows.length === 1 ? 'ai.fromText1' : 'ai.fromText', { n: rows.length }) : t('ai.makeTasks')}</b>
            <button type="button" className="ask-x" onClick={onClose} aria-label={t('common.close')}><Icon name="close" size={14} /></button>
          </div>
          {privacy && <p className="ai-privacy">{t('ai.privacyPaste')}</p>}
          {state === 'drafting' && <div className="ask-a ask-thinking" role="status">{t('ask.thinking')}</div>}
          {state === 'err' && (
            <div className="ai-sheet-err" role="alert">
              <p className="ask-a">{err}</p>
              <button type="button" className="btn" onClick={draft}>{t('ai.retry')}</button>
            </div>
          )}
          {state === 'ready' && !rows.length && <p className="ask-a">{t('ai.noTasks')}</p>}
          {state === 'ready' && !!rows.length && (
            <ul className="ai-list">
              {rows.map((r) => {
                const proj = r.projectId ? projects[r.projectId] : undefined
                return (
                  <li key={r.key} className={`ai-item ${r.on ? '' : 'off'}`}>
                    <button type="button" className={`check ${r.on ? 'on' : ''}`} aria-pressed={r.on}
                      aria-label={t('ai.include', { title: r.title })} onClick={() => set(r.key, { on: !r.on })}>
                      {r.on ? '✓' : ''}
                    </button>
                    <div className="ai-item-main">
                      <input type="text" className="ai-item-title" value={r.title} maxLength={200}
                        aria-label={t('task.titleLbl')} onChange={(e) => set(r.key, { title: e.target.value })} />
                      <div className="ai-item-meta">
                        <span className="ai-chip">
                          {dayName(r.due)}
                          <input type="date" className="ai-chip-pick" value={r.due} aria-label={t('task.due')}
                            onChange={(e) => e.target.value && set(r.key, { due: e.target.value })} />
                        </span>
                        {r.start !== undefined && (
                          <span className="ai-chip num">
                            {hhmm(r.start)}{r.end !== undefined ? '–' + hhmm(r.end) : ''}
                            <input type="time" className="ai-chip-pick" value={hhmm(r.start)} aria-label={t('task.start')}
                              onChange={(e) => {
                                if (!e.target.value) return
                                const s = toMin(e.target.value)
                                set(r.key, { start: s, end: r.end !== undefined ? Math.min(s + (r.end - r.start!), 23 * 60 + 59) : undefined })
                              }} />
                          </span>
                        )}
                        <button type="button" className="ai-chip" style={{ ['--pc' as string]: PRIO_COLOR[r.priority] }}
                          aria-label={`${t('task.priority')}: ${t(PRIO_KEY[r.priority])}`}
                          onClick={() => set(r.key, { priority: PRIO_NEXT[r.priority] })}>
                          <i className="ai-dot" aria-hidden />{t(PRIO_KEY[r.priority])}
                        </button>
                        {proj && (
                          <span className="tchip" style={{ background: `color-mix(in srgb, ${projectColorVar(proj.color)} 18%, transparent)`, color: 'var(--text-2)' }}>
                            <span className="tchip-t">{proj.title}</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        <div className="row sheet-actions">
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={state !== 'ready' || !ticked || busy} onClick={add}>
            {t(ticked === 1 ? 'ai.add1' : 'ai.addN', { n: ticked })}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
