import { NavLink, Outlet, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as RMouseEvent } from 'react'
import { onSyncState, type SyncState } from '../sync/engine'
import { useLang } from '../lib/i18n'
import { type Task } from '../db/db'
import TaskForm from './TaskForm'
import SearchModal from './SearchModal'
import { VideoProvider } from './VideoPlayer'
import AppWindow from './AppWindow'
import Icon, { type IconName } from './Icon'
import { updateReady, onUpdateReady, applyUpdate } from '../lib/pwaUpdate'
import { useRunningTimer, useElapsed, stopTimer, clock, type RunningTimer } from '../lib/timer'
import { useFocus, openFocus, nextRound, endFocus, roundElapsed, remaining, type Focus } from '../lib/focus'
import FocusMode from './FocusMode'
import Toaster from './Toaster'
import PageGuard from './PageGuard'
import { pageScrollY, pageScrollTo, onPageScroll } from '../lib/scroll'
import { reminderPrefs, reminderBody, type Reminder } from '../lib/reminders'
import { useEscape } from '../lib/escape'
import { parseTaskLink, openTaskLink } from '../lib/taskLink'
import { openAppFromClick, useShownApps } from '../lib/appWindow'
import { setTheme } from '../lib/theme'
import { useToday, isoWeek } from '../lib/today'
import Clock from './Clock'

const links: { to: string; key: string; ico: IconName; tab?: string }[] = [
  { to: '/', key: 'nav.today', ico: 'today' },
  { to: '/plan', key: 'nav.plan', ico: 'plan' },
  { to: '/board', key: 'nav.board', ico: 'board' },
  { to: '/goals', key: 'nav.goals', ico: 'goals' },
  { to: '/reviews', key: 'nav.reviews', ico: 'reviews' },
  { to: '/sketches', key: 'nav.sketches', ico: 'sketches', tab: 'nav.sketchesShort' },   // tab: a short name for the 5th tab (360/320)
  { to: '/analytics', key: 'nav.stats', ico: 'stats' },
]

/** The phone's tab bar (Lumen): the first four pages, More (the rest and
    Settings) and New task (+) inside the bar, so nothing floats over a page. */
const TABS = links.slice(0, 4)
const MORE: { to: string; key: string; ico: IconName; tab?: string }[] = [...links.slice(4), { to: '/settings', key: 'nav.settings', ico: 'settings', tab: 'nav.settingsShort' }]
const inMore = (path: string) => MORE.find((l) => path === l.to || path.startsWith(l.to + '/'))

/** The last time a sync finished while this page was open ("Synced 10:12"):
    the sync's own state, with its time once one has been seen to end. */
function useSyncedAt(sync: SyncState): string | null {
  const [at, setAt] = useState<string | null>(null)
  const prev = useRef(sync)
  useEffect(() => {
    if (sync === 'idle' && prev.current === 'syncing') setAt(new Date().toTimeString().slice(0, 5))
    prev.current = sync
  }, [sync])
  return at
}

/** The sync line: a dot (shape + colour) and the state in words. */
function SyncLine({ sync, at }: { sync: SyncState; at: string | null }) {
  const { t } = useLang()
  return (
    <NavLink to="/settings" className={`sync-line ${sync}`} title={t(syncKey[sync])}>
      <i className={sync === 'idle' ? 'live' : 'dot'} aria-hidden />
      <span>{t(syncKey[sync])}{sync === 'idle' && at ? ` ${at}` : ''}</span>
    </NavLink>
  )
}

/** The apps ticked in Settings → Quick apps (Daily Brief, Knowledge Base…):
    the rail's Linked apps on laptops, the More sheet's on phones. Each opens
    in the app window or a new tab, as Settings says. */
function LinkedApps({ onOpen }: { onOpen?: () => void }) {
  const apps = useShownApps()
  const { t } = useLang()
  if (!apps.length) return null
  return (
    <div className="linked-apps">
      <div className="lbl la-h">{t('nav.linkedApps')}</div>
      {apps.map((a) => (
        <a key={a.url} href={a.url} target="_blank" rel="noopener noreferrer" className="la-item"
          onClick={(e: RMouseEvent<HTMLAnchorElement>) => { openAppFromClick(e, { url: a.url, title: t(a.labelKey), icon: a.icon, color: a.color }); onOpen?.() }}>
          <span className="la-ico" aria-hidden>{a.icon}</span>
          <span className="la-name">{t(a.labelKey)}</span>
          <Icon name="external" size={14} className="la-ext" />
        </a>
      ))}
    </div>
  )
}

/** Laptops: the bar along the top (search ⌘K, light/dark, New task). Phones:
    the top row — the date and week, the sync line, the clock in its own
    column and search — so the clock can never cover the greeting. */
function AppBar({ sync, at, onSearch, onAdd }: { sync: SyncState; at: string | null; onSearch: () => void; onAdd: () => void }) {
  const { t, lang } = useLang()
  const today = useToday()
  const [scrolled, setScrolled] = useState(false)
  const [dark, setDark] = useState(() => document.documentElement.getAttribute('data-theme') !== 'light')
  useEffect(() => {
    const on = () => setScrolled(pageScrollY() > 8)
    on()
    return onPageScroll(on)
  }, [])
  const flip = () => { setTheme(dark ? 'light' : 'dark'); setDark(!dark) }
  // keep the button right when Settings or the device changes the theme
  useEffect(() => {
    const mo = new MutationObserver(() => setDark(document.documentElement.getAttribute('data-theme') !== 'light'))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => mo.disconnect()
  }, [])
  const date = new Date(today + 'T12:00').toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  return (
    <>
      <div className={`app-bar topbar ${scrolled ? 'scrolled' : ''}`}>
        <button type="button" className="ab-search find" onClick={onSearch} aria-label={t('search.trigger')} title={`${t('search.trigger')} (⌘K)`}>
          <Icon name="search" size={17} strokeWidth={2} /><span className="ab-l">{t('search.placeholder')}</span><kbd className="kbd">⌘K</kbd>
        </button>
        <span className="sp" />
        <button type="button" className="icon-btn ab-theme" onClick={flip} aria-label={t(dark ? 'bar.toLight' : 'bar.toDark')} title={t(dark ? 'bar.toLight' : 'bar.toDark')}>
          <Icon name={dark ? 'sun' : 'moon'} size={18} />
        </button>
        <button type="button" className="btn btn-primary ab-new" onClick={onAdd} title={`${t('bar.newTask')} (N)`}>
          <Icon name="plus" size={16} strokeWidth={2.4} /><span>{t('bar.newTask')}</span>
        </button>
      </div>
      <div className="top top-row">
        <div className="when">
          <span className="lbl num">{date} · {t('today.week', { n: isoWeek(today) })}</span>
          <SyncLine sync={sync} at={at} />
        </div>
        <Clock className="top-clock" />
        <button type="button" className="icon-btn search-mobile" onClick={onSearch} aria-label={t('search.trigger')}><Icon name="search" size={19} /></button>
      </div>
    </>
  )
}

/** The task being timed — or in focus mode, its round or break — on every
    screen. Tap it to open the focus screen; Stop saves the time. */
function TimerBar({ timer, focus }: { timer: RunningTimer | null; focus: Focus | null }) {
  const sec = useElapsed(timer?.startedAt ?? (focus ? 0 : undefined))
  const { t } = useLang()
  const title = focus?.title ?? timer?.title ?? ''
  let readout = clock(sec)
  if (focus) {
    if (focus.phase === 'ready') readout = t('focus.ready', { round: focus.round })
    else if (focus.plan === 'free') readout = clock(Math.floor(roundElapsed(focus) / 1000))
    else readout = `${focus.phase === 'break' ? t('focus.break') + ' ' : ''}${clock(Math.ceil(remaining(focus) / 1000))}`
    if (focus.paused) readout += ` · ${t('focus.paused')}`
  }
  return (
    <div className={`timer-bar ${focus?.phase === 'break' ? 'is-break' : ''}`} role="status">
      <span className="tb-pulse" aria-hidden />
      <button type="button" className="tb-open" onClick={() => openFocus()} aria-label={t('focus.openFor', { title })}>
        <Icon name="timer" size={16} />
        <span className="tb-title">{title}</span>
        <span className="tb-clock num">{readout}</span>
      </button>
      {focus?.phase === 'ready'
        ? <button type="button" className="btn btn-primary" onClick={() => { nextRound(); openFocus() }}>{t('focus.startRound', { round: focus.round })}</button>
        : <button type="button" className="btn btn-primary" onClick={() => endFocus().then(() => stopTimer())}>{t('timer.stop')}</button>}
    </div>
  )
}

interface Shown {
  tag: string
  title: string
  body: string
  taskId?: string
}

/** A time block starting while you're in the app (lib/reminders.ts), or a
    push that arrived meanwhile: a banner, with the timer one tap away. */
function ReminderBanners() {
  const [items, setItems] = useState<Shown[]>([])
  const { t } = useLang()
  useEffect(() => {
    const add = (x: Shown) => {
      setItems((l) => (l.some((y) => y.tag === x.tag) ? l : [...l, x]))
      // gone by itself after a quarter of an hour
      window.setTimeout(() => setItems((l) => l.filter((y) => y.tag !== x.tag)), 15 * 60_000)
    }
    const onLocal = (e: Event) => {
      const r = (e as CustomEvent<Reminder>).detail
      add({ tag: r.tag, title: r.title, body: reminderBody(r, reminderPrefs().lead), taskId: r.taskId })
    }
    const onPush = (e: MessageEvent) => {
      const d = e.data as { type?: string; tag?: string; title?: string; body?: string } | null
      if (d?.type === 'planner:reminder' && d.tag) add({ tag: d.tag, title: d.title ?? '', body: d.body ?? '' })
    }
    window.addEventListener('planner:reminder', onLocal)
    navigator.serviceWorker?.addEventListener('message', onPush)
    return () => {
      window.removeEventListener('planner:reminder', onLocal)
      navigator.serviceWorker?.removeEventListener('message', onPush)
    }
  }, [])
  const close = (tag: string) => setItems((l) => l.filter((y) => y.tag !== tag))
  if (!items.length) return null
  return (
    <div className="rem-stack">
      {items.map((x) => (
        <div key={x.tag} className="rem-banner" role="alert">
          <span className="rem-bell" aria-hidden>⏰</span>
          <div className="rem-text">
            <b>{x.title}</b>
            <span className="num">{x.body}</span>
          </div>
          {x.taskId && (
            <button type="button" className="btn btn-primary" onClick={() => { openFocus({ id: x.taskId!, title: x.title }); close(x.tag) }}>
              {t('rem.startTimer')}
            </button>
          )}
          <button type="button" className="rem-x" onClick={() => close(x.tag)} aria-label={t('common.close')}><Icon name="close" size={14} /></button>
        </div>
      ))}
    </div>
  )
}

/** Where each page was scrolled to, for going back to it. */
const scrollMemory = new Map<string, number>()

/** A page opens at its top (it used to open where the previous page was
    scrolled to — half-way down, under the corner buttons on a phone); going
    back returns to where you were on it. */
function usePageScroll() {
  const { pathname } = useLocation()
  const navType = useNavigationType()
  const current = useRef(pathname)
  useEffect(() => {
    let raf = 0
    const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => scrollMemory.set(current.current, pageScrollY())) }
    const off = onPageScroll(onScroll)
    return () => { cancelAnimationFrame(raf); off() }
  }, [])
  useLayoutEffect(() => {
    if (current.current === pathname) return
    current.current = pathname
    const saved = navType === 'POP' ? scrollMemory.get(pathname) : undefined
    if (saved === undefined) {
      pageScrollTo(0)
      return
    }
    // the page's content loads from the database a moment later: try again as
    // it grows (a slow device can take a second or more) — until you scroll
    const timers = [0, 80, 250, 600, 1000, 1600, 2400].map((ms) => window.setTimeout(() => pageScrollTo(saved), ms))
    const stop = () => timers.forEach((id) => window.clearTimeout(id))
    const opts = { passive: true, once: true } as const
    window.addEventListener('wheel', stop, opts)
    window.addEventListener('touchstart', stop, opts)
    window.addEventListener('keydown', stop, { once: true })
    return () => {
      stop()
      window.removeEventListener('wheel', stop)
      window.removeEventListener('touchstart', stop)
      window.removeEventListener('keydown', stop)
    }
  }, [pathname, navType])
}

const syncKey: Record<SyncState, string> = {
  idle: 'sync.idle', syncing: 'sync.syncing', offline: 'sync.offline',
  'local-only': 'sync.local', error: 'sync.error', 'signed-out': 'sync.signedOut', 'other-account': 'sync.otherAccount',
}

export default function Shell() {
  const [adding, setAdding] = useState(false)
  const [searching, setSearching] = useState(false)
  const [searchTask, setSearchTask] = useState<Task | null>(null)
  const [sync, setSync] = useState<SyncState>('idle')
  const [hasUpdate, setHasUpdate] = useState(updateReady())
  const timer = useRunningTimer()
  const focus = useFocus()
  const { t } = useLang()
  usePageScroll()
  useEffect(() => onSyncState(setSync), [])
  useEffect(() => onUpdateReady(() => setHasUpdate(true)), [])
  useEffect(() => {
    const open = () => setAdding(true)
    window.addEventListener('planner:quickadd', open)
    return () => window.removeEventListener('planner:quickadd', open)
  }, [])
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearching(true)
        return
      }
      // N: new task — unless typing somewhere, or a sheet is already open
      const el = e.target as HTMLElement | null
      const typing = !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
      if (e.key.toLowerCase() === 'n' && !e.metaKey && !e.ctrlKey && !e.altKey && !typing && !document.querySelector('.sheet-backdrop')) {
        e.preventDefault()
        setAdding(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const syncedAt = useSyncedAt(sync)
  // the app icon's "New task" shortcut (manifest) arrives as ?add=1
  useEffect(() => {
    if (!new URLSearchParams(search).has('add')) return
    setAdding(true)
    navigate(pathname, { replace: true })
  }, [search, pathname, navigate])
  // a link to one task (#/task/<id>, ?focus=1): Today, with that task open
  useEffect(() => {
    const link = parseTaskLink(pathname, search)
    if (!link) return
    navigate('/', { replace: true })
    openTaskLink(link, setSearchTask).catch(() => {})
  }, [search, pathname, navigate])
  const [moreOpen, setMoreOpen] = useState(false)
  useEffect(() => setMoreOpen(false), [pathname])
  useEscape(() => setMoreOpen(false), moreOpen)
  const morePage = inMore(pathname)
  const nav = (cls: string, list = links) =>
    list.map((l) => (
      <NavLink key={l.to} to={l.to} end={l.to === '/'} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''} ${cls}`}>
        <span className="ico" aria-hidden><Icon name={l.ico} /></span>
        <span>{t(l.key)}</span>
      </NavLink>
    ))

  return (
    <VideoProvider>
    <div className="shell">
      {/* Lumen's stage: the aurora, the grid and a few still stars, painted once */}
      <div className="stage" aria-hidden />
      <nav className="nav-rail rail" aria-label={t('nav.main')}>
        <div className="nav-rail-top brand">
          <svg className="mk" viewBox="0 0 32 32" aria-hidden><circle cx="16" cy="16" r="11" fill="none" stroke="currentColor" strokeWidth="3" /><circle cx="16" cy="16" r="4.2" fill="currentColor" /><circle cx="25.5" cy="7.5" r="2.6" fill="currentColor" /></svg>
          <span>{t('brand')}</span>
        </div>
        {nav('')}
        <NavLink to="/settings" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
          <span className="ico" aria-hidden><Icon name="settings" /></span>
          <span>{t('nav.settings')}</span>
        </NavLink>
        <div className="foot">
          <LinkedApps />
          <SyncLine sync={sync} at={syncedAt} />
        </div>
      </nav>
      <main className="shell-main main">
        {(sync === 'signed-out' || sync === 'local-only' || sync === 'other-account') && (
          <div className={`update-bar ${sync !== 'local-only' ? 'warn-bar' : ''}`} role="status">
            <span>{t(sync === 'signed-out' ? 'app.signedOut' : sync === 'other-account' ? 'app.otherAccount' : 'app.demoBar')}</span>
            <NavLink className="btn btn-primary" to={sync === 'signed-out' ? '/login?signedout=1' : sync === 'other-account' ? '/login?other=1' : '/login'}>{t('app.signIn')}</NavLink>
          </div>
        )}
        <ReminderBanners />
        {(timer || focus) && <TimerBar timer={timer} focus={focus} />}
        {hasUpdate && (
          <div className="update-bar" role="status">
            <span>{t('app.updateReady')}</span>
            <button type="button" className="btn btn-primary" onClick={applyUpdate}>{t('app.refresh')}</button>
          </div>
        )}
        <AppBar sync={sync} at={syncedAt} onSearch={() => setSearching(true)} onAdd={() => setAdding(true)} />
        <PageGuard page={pathname}><Outlet /></PageGuard>
      </main>
      <nav className="nav-bottom tabbar bar-blur" aria-label={t('nav.main')}>
        {nav('', TABS)}
        {/* More: the rest of the pages; shows the one you're on */}
        <button type="button" className={`nav-link more-tab ${morePage ? 'active' : ''}`} aria-haspopup="menu" aria-expanded={moreOpen}
          aria-current={morePage ? 'page' : undefined} onClick={() => setMoreOpen((o) => !o)}>
          <span className="ico" aria-hidden><Icon name={morePage ? morePage.ico : 'more'} /></span>
          <span>{t(morePage ? morePage.tab ?? morePage.key : 'nav.more')}</span>
        </button>
        <button type="button" className="tab-add" aria-label={t('bar.newTask')} title={t('bar.newTask')} onClick={() => setAdding(true)}>
          <Icon name="plus" size={24} strokeWidth={2.2} />
        </button>
      </nav>
      {moreOpen && (
        <>
          <div className="more-scrim" onClick={() => setMoreOpen(false)} aria-hidden />
          <div className="more-menu" role="menu" aria-label={t('nav.more')}>
            {MORE.map((l) => (
              <NavLink key={l.to} to={l.to} role="menuitem" className={({ isActive }) => `more-item ${isActive ? 'active' : ''}`} onClick={() => setMoreOpen(false)}>
                <span className="ico" aria-hidden><Icon name={l.ico} /></span>
                <span>{t(l.key)}</span>
              </NavLink>
            ))}
            <LinkedApps onOpen={() => setMoreOpen(false)} />
          </div>
        </>
      )}
      {adding && <TaskForm task={null} onClose={() => setAdding(false)} />}
      {searching && (
        <SearchModal
          onClose={() => setSearching(false)}
          onOpenTask={(task) => setSearchTask(task)}
        />
      )}
      {searchTask && <TaskForm task={searchTask} onClose={() => setSearchTask(null)} />}
      <AppWindow />
      <FocusMode />
      <Toaster />
    </div>
    </VideoProvider>
  )
}
