import { type Task, type Project } from '../db/db'
import { projectColorVar } from '../lib/projectColors'
import { hm } from '../lib/timer'
import { useLang } from '../lib/i18n'

/** Hours as a number (9.5 = 09:30) from a task's "YYYY-MM-DDTHH:MM". */
const hours = (s: string) => Number(s.slice(11, 13)) + Number(s.slice(14, 16)) / 60
const pad = (n: number) => String(n).padStart(2, '0')

interface Block { task: Task; s: number; e: number; col: number; cols: number }

/** Side by side where blocks overlap: each block takes the first free column
    of its cluster, and the cluster shares the width. */
function layout(tasks: Task[]): Block[] {
  const list = tasks
    .filter((x) => x.timeBlockStart && x.state !== 'cancelled')
    .map((task) => {
      const s = hours(task.timeBlockStart!)
      const e0 = task.timeBlockEnd ? hours(task.timeBlockEnd) : s + 0.5
      return { task, s, e: Math.max(e0, s + 0.25), col: 0, cols: 1 }
    })
    .sort((a, b) => a.s - b.s || b.e - a.e)
  let cluster: Block[] = []
  let end = -1
  const close = () => { const n = Math.max(1, ...cluster.map((b) => b.col + 1)); cluster.forEach((b) => { b.cols = n }) }
  for (const b of list) {
    if (b.s >= end) { close(); cluster = []; end = -1 }
    const used = new Set(cluster.filter((x) => x.e > b.s).map((x) => x.col))
    let c = 0
    while (used.has(c)) c++
    b.col = c
    cluster.push(b)
    end = Math.max(end, b.e)
  }
  close()
  return list
}

/** Today's time blocks on an hour grid, with a line at the time now. A block
    opens its task. */
export default function DaySchedule({ tasks, now, projects, onOpen }: {
  tasks: Task[]
  /** minutes since midnight, updated by the page */
  now: number
  projects: Record<string, Project>
  onOpen: (task: Task) => void
}) {
  const { t } = useLang()
  const blocks = layout(tasks)
  if (!blocks.length) return <div className="card sched-card sched-empty">{t('sched.empty')}</div>
  const nowH = now / 60
  const first = Math.min(8, Math.floor(Math.min(...blocks.map((b) => b.s))))
  const last = Math.max(20, Math.ceil(Math.max(...blocks.map((b) => b.e))))
  const H0 = Math.max(0, first), H1 = Math.min(24, last)
  const open = blocks.filter((b) => b.task.state !== 'done')
  const planned = open.reduce((n, b) => n + (b.e - b.s), 0)
  const pct = (h: number) => `${((h - H0) / (H1 - H0)) * 100}%`
  return (
    <div className="card sched-card">
      <div className="sched-h">
        <span className="num">{open.length === 1 ? t('sched.sum1', { time: hm(planned) }) : t('sched.sum', { n: open.length, time: hm(planned) })}</span>
      </div>
      <div className="sched-grid" style={{ ['--hrs' as string]: H1 - H0 }}>
        {Array.from({ length: H1 - H0 }, (_, i) => (
          <div key={i} className="sched-hr"><span className="num">{pad(H0 + i)}:00</span></div>
        ))}
        <div className="sched-lane">
          {blocks.map((b) => {
            const proj = b.task.projectId ? projects[b.task.projectId] : undefined
            const tall = b.e - b.s >= 0.9
            const span = `${b.task.timeBlockStart!.slice(11, 16)}${b.task.timeBlockEnd ? '–' + b.task.timeBlockEnd.slice(11, 16) : ''}`
            return (
              <button
                key={b.task.id}
                type="button"
                className={`sched-blk ${b.task.state === 'done' ? 'done' : ''} ${tall ? 'tall' : 'short'} ${nowH >= b.s && nowH < b.e && b.task.state !== 'done' ? 'now' : ''}`}
                style={{
                  top: pct(Math.max(b.s, H0)),
                  height: `calc(${((Math.min(b.e, H1) - Math.max(b.s, H0)) / (H1 - H0)) * 100}% - 2px)`,
                  left: `${(b.col / b.cols) * 100}%`,
                  width: `calc(${100 / b.cols}% - 3px)`,
                  ['--c' as string]: proj ? projectColorVar(proj.color) : 'var(--accent)',
                }}
                onClick={() => onOpen(b.task)}
                aria-label={`${b.task.title}, ${span}`}
                title={`${b.task.title} · ${span}`}
              >
                <span className="sb-t">{b.task.title}</span>
                {/* a short block: the name and its time on one line, so the name always shows */}
                {tall ? <span className="sb-s num">{span}{proj ? ` · ${proj.title}` : ''}</span> : <span className="sb-s num">{span}</span>}
              </button>
            )
          })}
          {nowH >= H0 && nowH <= H1 && (
            <div className="sched-now" style={{ top: pct(nowH) }} aria-label={t('sched.now')}><b className="num">{pad(Math.floor(nowH))}:{pad(now % 60)}</b></div>
          )}
        </div>
      </div>
    </div>
  )
}
