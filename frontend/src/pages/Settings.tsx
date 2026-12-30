import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { db, cleanupDuplicateRecurringTasks, onChanged } from '../db/db'
import { isAuthed, currentUser, clearTokens, serverLogout, changePassword, setLocalDataOwner } from '../sync/api'
import { syncNow, syncSettled, syncState, onSyncState, type SyncState } from '../sync/engine'
import { stopLiveSync } from '../sync/live'
import { buildLabel, updateReady, onUpdateReady, applyUpdate } from '../lib/pwaUpdate'
import { onUploadChange } from '../lib/files'
import { motivationOn, setMotivation } from '../lib/motivation'
import { lessonsOn, setLessons } from '../lib/lessons'
import { downloadBackup, sizeLabel, readBackup, NotBackup, type RestorePlan } from '../lib/backup'
import { binItems } from '../lib/bin'
import RestoreSheet from '../components/RestoreSheet'
import { useNowPlaying, canUseExtension, olderVersion, EXTENSION_VERSION, EXTENSION_ZIP } from '../lib/nowPlaying'
import { getTheme, setTheme, onThemeChange, type Theme } from '../lib/theme'
import { getAiUrl, setAiUrl, askAI, clearAiUrlLocal, checkAiCaps, aiErrorText } from '../lib/ai'
import { getYoutubeUrl, setYoutubeUrl, extractYoutubeId } from '../lib/youtube'
import { useLang, LANGS, type Lang } from '../lib/i18n'
import { appsInWindow, setAppsInWindow, QUICK_APPS, useShownApps, setAppShown } from '../lib/appWindow'
import Icon from '../components/Icon'
import Select from '../components/Select'
import {
  LEADS, reminderPrefs, setReminderPrefs, notifySupport, enablePush, disablePush, registerPushQuietly,
  serverStatus, notify, pushDevices, removePushDevice, type ReminderPrefs, type PushResult, type ServerStatus, type PushDevice,
} from '../lib/reminders'

/** Reminders when a time block starts — this device's choice. */
function RemindersCard({ offlineMode }: { offlineMode: boolean }) {
  const { t } = useLang()
  const [prefs, setPrefs] = useState<ReminderPrefs>(reminderPrefs())
  const support = notifySupport()
  const [perm, setPerm] = useState(support === 'ok' ? Notification.permission : 'default')
  const [push, setPush] = useState<PushResult | null>(null)
  const [server, setServer] = useState<ServerStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [test, setTest] = useState<'' | 'ok' | 'no'>('')
  const [devices, setDevices] = useState<PushDevice[] | null>(null)

  useEffect(() => {
    if (!prefs.on || offlineMode || !isAuthed()) return
    let alive = true
    serverStatus().then((st) => { if (alive) setServer(st) })
    pushDevices().then((d) => { if (alive) setDevices(d) })
    return () => { alive = false }
  }, [prefs.on, offlineMode, push])
  async function removeDevice(endpoint: string) {
    if (await removePushDevice(endpoint)) setDevices((l) => l?.filter((d) => d.endpoint !== endpoint) ?? null)
  }

  function save(p: ReminderPrefs) {
    setReminderPrefs(p)
    setPrefs(p)
  }
  async function turnOn() {
    setBusy(true)
    if (support === 'ok' && Notification.permission === 'default') await Notification.requestPermission().catch(() => {})
    if (support === 'ok') setPerm(Notification.permission)
    save({ ...prefs, on: true })
    if (!offlineMode && isAuthed() && support === 'ok' && Notification.permission === 'granted') setPush(await enablePush())
    setBusy(false)
  }
  async function turnOff() {
    save({ ...prefs, on: false })
    setPush(null)
    await disablePush()
  }
  function setLead(v: string) {
    save({ ...prefs, lead: Number(v) })
    registerPushQuietly(true)
  }
  async function sendTest() {
    setTest((await notify(t('rem.testTitle'), t('rem.testBody'), 'planner-test')) ? 'ok' : 'no')
  }

  const closed = (() => {
    if (offlineMode) return { ok: false, text: t('rem.closedDemo') }
    if (perm !== 'granted' || !server) return null
    if (!server.db) return { ok: false, text: t('rem.closedNoDb') }
    if (server.fn === 'jwt') return { ok: false, text: t('rem.closedJwt') }
    if (!server.fn || !server.setup) return { ok: false, text: t('rem.closedSetup') }
    if (push && push !== 'ok') return { ok: false, text: t('rem.closedFailed') }
    return { ok: true, text: t('rem.closedOn') }
  })()

  return (
    <div className="card rem-card">
      <div className="settings-row rem-row">
        <div>
          <b>{t('rem.toggle')}</b>
          <div className="row-sub">{t('rem.hint')}</div>
        </div>
        {prefs.on
          ? <button className="btn" onClick={turnOff}>{t('rem.turnOff')}</button>
          : <button className="btn btn-primary" onClick={turnOn} disabled={busy}>{t('rem.turnOn')}</button>}
      </div>
      {prefs.on && (
        <>
          <div className="f rem-lead">
            <label className="fl">{t('rem.lead')}</label>
            <Select
              ariaLabel={t('rem.lead')}
              value={String(prefs.lead)}
              onChange={setLead}
              options={LEADS.map((n) => ({ value: String(n), label: n ? t('rem.leadMin', { n }) : t('rem.leadAt') }))}
            />
          </div>
          <div className={`ai-status ${support === 'ok' && perm === 'granted' ? 'ok' : 'err'}`}>
            {support === 'install' ? t('rem.install')
              : support === 'unsupported' ? t('rem.unsupported')
                : perm === 'granted' ? `✓ ${t('rem.allowed')}`
                  : perm === 'denied' ? t('rem.blocked') : t('rem.ask')}
          </div>
          {closed && <div className={`ai-status ${closed.ok ? 'ok' : 'err'}`}>{closed.ok ? '✓ ' : ''}{closed.text}</div>}
          {devices && devices.length > 0 && (
            <div className="rem-devices">
              <div className="fl">{t('rem.devices', { n: devices.length })}</div>
              {devices.map((d) => (
                <div key={d.endpoint} className="rem-dev">
                  <span className="rem-dev-k">{t(`rem.dev.${d.kind}`)}{d.mine && <b className="rem-dev-me">{t('rem.thisDevice')}</b>}</span>
                  <span className="rem-dev-s num">{t('rem.seen', { date: new Date(d.seen).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) })}</span>
                  {!d.mine && <button type="button" className="btn rem-dev-x" onClick={() => removeDevice(d.endpoint)}>{t('rem.remove')}</button>}
                </div>
              ))}
              {devices.length > 1 && <div className="row-sub">{t('rem.devHint')}</div>}
            </div>
          )}
          {support === 'ok' && perm === 'granted' && (
            <div className="rem-test">
              <button className="btn" onClick={sendTest}>{t('rem.test')}</button>
              {test === 'ok' && <span className="row-sub">{t('rem.testSent')}</span>}
              {test === 'no' && <span className="row-sub">{t('rem.testFailed')}</span>}
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** Notes that arrive in Sketches each day — motivation (lib/motivation.ts), trading lessons
    (lib/lessons.ts): one switch each for the account. `k` = the words' prefix in i18n. */
function DailyNotesCard({ k, isOn, save }: { k: 'mot' | 'les'; isOn: () => Promise<boolean | null>; save: (on: boolean) => Promise<void> }) {
  const { t } = useLang()
  const [on, setOn] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(false)
  useEffect(() => {
    const load = () => isOn().then(setOn).catch(() => {})
    load()
    return onChanged(load)
  }, [isOn])
  async function set(next: boolean) {
    setBusy(true)
    setErr(false)
    try {
      await save(next)
      setOn(next)
    } catch {
      setErr(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="card">
      <div className="settings-row rem-row">
        <div>
          <b>{t(`${k}.toggle`)}</b>
          <div className="row-sub">{t(`${k}.hint`)}</div>
        </div>
        {on
          ? <button className="btn" onClick={() => set(false)} disabled={busy}>{t('mot.turnOff')}</button>
          : <button className="btn btn-primary" onClick={() => set(true)} disabled={busy || on === null}>{t('mot.turnOn')}</button>}
      </div>
      {on && !err && <div className="ai-status ok">✓ {t('mot.on')}</div>}
      {err && <div className="ai-status err" role="alert">✕ {t('mot.err')}</div>}
    </div>
  )
}

export default function Settings() {
  const [theme, setThemeState] = useState<Theme>(getTheme())
  // the top bar's light/dark button changes it too
  useEffect(() => onThemeChange(() => setThemeState(getTheme())), [])
  const [aiUrl, setAiUrlState] = useState(getAiUrl())
  const [aiTest, setAiTest] = useState<{ state: 'idle' | 'testing' | 'ok' | 'err'; msg: string }>({ state: 'idle', msg: '' })
  const [ytUrl, setYtUrlState] = useState(getYoutubeUrl())
  const [sync, setSync] = useState<SyncState>('idle')
  const [syncDetail, setSyncDetail] = useState('')
  const [hasUpdate, setHasUpdate] = useState(updateReady())
  useEffect(() => onUpdateReady(() => setHasUpdate(true)), [])
  const [pending, setPending] = useState(0)
  const [filesUp, setFilesUp] = useState(0)
  const { extension } = useNowPlaying()
  const extCurrent = extension.installed && !olderVersion(extension.version ?? '1.0.0', EXTENSION_VERSION)
  const [cleanup, setCleanup] = useState<{ state: 'idle' | 'running' | 'done' | 'err'; msg: string }>({ state: 'idle', msg: '' })
  const [backup, setBackup] = useState<{ state: 'idle' | 'running' | 'done' | 'err'; msg: string }>({ state: 'idle', msg: '' })
  const [restore, setRestore] = useState<{ state: 'idle' | 'checking' | 'err'; msg: string }>({ state: 'idle', msg: '' })
  const [plan, setPlan] = useState<RestorePlan | null>(null)
  const restoreInput = useRef<HTMLInputElement>(null)
  const [binCount, setBinCount] = useState(0)
  useEffect(() => {
    const count = () => binItems().then((x) => setBinCount(x.length))
    count()
    return onChanged(count)
  }, [])
  const [newPw, setNewPw] = useState('')
  const [pwState, setPwState] = useState<{ state: 'idle' | 'saving' | 'ok' | 'err'; msg: string }>({ state: 'idle', msg: '' })
  const { t, lang, setLang } = useLang()
  const [inWindow, setInWindow] = useState(appsInWindow)
  const shownApps = useShownApps()
  const offlineMode = localStorage.getItem('offline_mode') === '1' && !isAuthed()

  const themes: { value: Theme; label: string; hint: string }[] = [
    { value: 'system', label: t('set.themeSystem'), hint: t('set.themeSystemHint') },
    { value: 'light', label: t('set.themeLight'), hint: t('set.themeLightHint') },
    { value: 'dark', label: t('set.themeDark'), hint: t('set.themeDarkHint') },
  ]
  const stateLabel: Record<SyncState, string> = {
    idle: t('set.syncIdle'), syncing: t('set.syncSyncing'), offline: t('set.syncOffline'),
    'local-only': t('set.syncLocal'), error: t('set.syncError'), 'signed-out': t('set.syncSignedOut'), 'other-account': t('set.syncOtherAccount'),
  }

  useEffect(() => {
    const countFiles = () => { db.files.where('pending').equals(1).count().then(setFilesUp).catch(() => {}) }
    const off = onSyncState((st, detail) => {
      setSync(st)
      setSyncDetail(detail ?? '')
      db.outbox.count().then(setPending)
      countFiles()
    })
    const offUp = onUploadChange(countFiles)
    return () => { off(); offUp() }
  }, [])

  function pick(th: Theme) {
    setTheme(th)
    setThemeState(th)
  }

  function saveAiUrl(url: string) {
    setAiUrlState(url)
    setAiUrl(url)
    setAiTest({ state: 'idle', msg: '' })
  }
  async function testAi() {
    setAiTest({ state: 'testing', msg: '' })
    try {
      const caps = await checkAiCaps()
      await askAI('Reply with exactly: OK', 'You are a connection test. Reply briefly.')
      const mode = caps.v < 2 ? 'set.aiV1' : caps.auth === 'owner' ? 'set.aiV2owner' : caps.auth === 'account' ? 'set.aiV2account' : 'set.aiV2off'
      setAiTest({ state: 'ok', msg: t(mode) })
    } catch (e) {
      setAiTest({ state: 'err', msg: aiErrorText(e, t) })
    }
  }

  function saveYtUrl(url: string) {
    setYtUrlState(url)
    setYoutubeUrl(url)
  }

  async function runBackup() {
    setBackup({ state: 'running', msg: '' })
    try {
      const r = await downloadBackup({ version: buildLabel(), account: currentUser() })
      setBackup({ state: 'done', msg: t('set.backupDone', { file: r.file, size: sizeLabel(r.bytes), tasks: r.counts.tasks, notes: r.counts.sketches, habits: r.counts.habits, goals: r.counts.goals }) })
    } catch (e) {
      setBackup({ state: 'err', msg: t('set.backupErr', { msg: e instanceof Error ? e.message : String(e) }) })
    }
  }

  async function pickRestore(file: File | undefined) {
    if (!file) return
    setRestore({ state: 'checking', msg: '' })
    try {
      // "missing here" has to mean missing from the account, not just not
      // downloaded yet — so catch up with the sync first
      await syncNow()
      await syncSettled()
      const s = syncState()
      if (s !== 'idle' && s !== 'local-only') {
        setRestore({ state: 'err', msg: t(s === 'offline' ? 'set.restoreOffline' : 'set.restoreSyncFirst') })
        return
      }
      setPlan(await readBackup(file))
      setRestore({ state: 'idle', msg: '' })
    } catch (e) {
      setRestore({ state: 'err', msg: e instanceof NotBackup ? t('set.restoreNotBackup') : t('set.backupErr', { msg: e instanceof Error ? e.message : String(e) }) })
    }
  }

  async function runCleanup() {
    setCleanup({ state: 'running', msg: '' })
    // a failure says so and frees the button; it never stays on "Checking…"
    try {
      const removed = await cleanupDuplicateRecurringTasks()
      setCleanup({
        state: 'done',
        msg: removed === 0 ? t('set.cleanupNone') : t(removed === 1 ? 'set.cleanupRemoved' : 'set.cleanupRemovedPlural', { n: removed }),
      })
    } catch (e) {
      setCleanup({ state: 'err', msg: t('set.cleanupErr', { msg: e instanceof Error ? e.message : String(e) }) })
    }
  }

  async function changePw() {
    if (newPw.length < 6) {
      setPwState({ state: 'err', msg: t('set.pwTooShort') })
      return
    }
    setPwState({ state: 'saving', msg: '' })
    try {
      await changePassword(newPw)
      setNewPw('')
      setPwState({ state: 'ok', msg: t('set.pwChanged') })
    } catch (e) {
      setPwState({ state: 'err', msg: e instanceof Error ? e.message : t('set.pwFailed') })
    }
  }

  async function logout() {
    const unsynced = await db.outbox.count()
    const msg = unsynced > 0
      ? t(unsynced === 1 ? 'set.logoutUnsynced' : 'set.logoutUnsyncedPlural', { n: unsynced })
      : offlineMode ? t('set.exitConfirm') : t('set.logoutConfirm')
    if (!window.confirm(msg)) return
    stopLiveSync()
    await disablePush()
    clearAiUrlLocal()
    setLocalDataOwner(null)
    if (isAuthed()) await serverLogout()
    clearTokens()
    localStorage.removeItem('offline_mode')
    localStorage.removeItem('planner_user')
    localStorage.removeItem('planner_login')
    await db.delete()
    window.location.hash = '#/login'
    window.location.reload()
  }

  return (
    <div>
      <div className="greet">
        <h1>{t('set.title')}</h1>
        <div className="sub">{t('set.sub')}</div>
      </div>

      <div className="section-h">{t('set.appearance')}</div>
      <div className="card">
        <div className="seg" role="radiogroup" aria-label={t('set.appearance')}>
          {themes.map((th) => (
            <button
              key={th.value}
              role="radio"
              aria-checked={theme === th.value}
              className={`seg-btn ${theme === th.value ? 'on' : ''}`}
              onClick={() => pick(th.value)}
            >
              <b>{th.label}</b>
              <span>{th.hint}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="section-h">{t('rem.title')}</div>
      <RemindersCard offlineMode={offlineMode} />

      <div className="section-h">{t('set.ai')}</div>
      <div className="card">
        <div className="row-sub" style={{ marginBottom: '0.6rem' }}>{t('set.aiHint')}</div>
        <div className="ai-row">
          <input
            type="url"
            inputMode="url"
            placeholder="https://planner-ai.you.workers.dev"
            value={aiUrl}
            onChange={(e) => saveAiUrl(e.target.value)}
            aria-label={t('set.ai')}
          />
          <button className="btn" onClick={testAi} disabled={!aiUrl || aiTest.state === 'testing'}>
            {aiTest.state === 'testing' ? t('set.aiTesting') : t('set.aiTest')}
          </button>
        </div>
        {aiTest.state === 'ok' && <div className="ai-status ok">✓ {t('set.aiOk')} {aiTest.msg}</div>}
        {aiTest.state === 'err' && <div className="ai-status err">✕ {aiTest.msg}</div>}
      </div>

      <div className="section-h">{t('set.video')}</div>
      <div className="card">
        <div className="row-sub" style={{ marginBottom: '0.6rem' }}>{t('set.videoHint')}</div>
        <div className="ai-row">
          <input
            type="url"
            inputMode="url"
            placeholder="https://www.youtube.com/watch?v=..."
            value={ytUrl}
            onChange={(e) => saveYtUrl(e.target.value)}
            aria-label={t('set.video')}
          />
        </div>
        {ytUrl.trim() !== '' && (
          extractYoutubeId(ytUrl)
            ? <div className="ai-status ok">✓ {t('set.videoOk')}</div>
            : <div className="ai-status err">✕ {t('set.videoBad')}</div>
        )}
      </div>

      {(extension.installed || canUseExtension()) && (
        <>
          <div className="section-h">{t('set.ext')}</div>
          <div className="card ext-card">
            {extCurrent ? (
              <>
                <div className="ai-status ok">✓ {t('set.extOn', { v: extension.version ?? '' })}</div>
                {extension.seen !== null && (
                  <div className="row-sub" style={{ marginTop: '0.4rem' }}>
                    {extension.seen > 0
                      ? t(extension.seen === 1 ? 'set.extSeen' : 'set.extSeenPlural', { n: extension.seen })
                      : t('set.extNone')}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="row-sub">
                  {extension.installed
                    ? t('set.extOld', { v: extension.version ?? '1.0.0', nv: EXTENSION_VERSION })
                    : t('set.extWhy')}
                </div>
                <ol className="ext-steps">
                  <li>{t('set.extStep1')}</li>
                  <li>{t('set.extStep2')}</li>
                  <li>{t('set.extStep3')}</li>
                  <li>{t('set.extStep4')}</li>
                </ol>
                <a className="btn btn-primary" href={EXTENSION_ZIP} download="planner-now-playing.zip">{t('set.extDownload')}</a>
              </>
            )}
          </div>
        </>
      )}

      {!offlineMode && (
        <>
          <div className="section-h">{t('mot.title')}</div>
          <DailyNotesCard k="mot" isOn={motivationOn} save={setMotivation} />
          <div className="section-h">{t('les.title')}</div>
          <DailyNotesCard k="les" isOn={lessonsOn} save={setLessons} />
        </>
      )}

      <div className="section-h">{t('set.apps')}</div>
      <div className="card">
        <div className="seg" role="radiogroup" aria-label={t('set.apps')}>
          {([[true, 'set.appsWindow', 'set.appsWindowHint'], [false, 'set.appsTab', 'set.appsTabHint']] as const).map(([on, label, hint]) => (
            <button
              key={label}
              role="radio"
              aria-checked={inWindow === on}
              className={`seg-btn ${inWindow === on ? 'on' : ''}`}
              onClick={() => { setAppsInWindow(on); setInWindow(on) }}
            >
              <b>{t(label)}</b>
              <span>{t(hint)}</span>
            </button>
          ))}
        </div>
        <div className="app-picks-h">
          <b>{t('set.appsShow')}</b>
          <div className="row-sub">{t('set.appsShowHint')}</div>
        </div>
        <div className="app-picks">
          {QUICK_APPS.map((a) => {
            const on = shownApps.includes(a)
            return (
              <button
                key={a.id}
                type="button"
                role="checkbox"
                aria-checked={on}
                className={`app-pick ${on ? 'on' : ''}`}
                style={{ ['--ql-accent' as string]: a.color }}
                onClick={() => setAppShown(a.id, !on)}
              >
                <span className="ico" aria-hidden>{a.icon}</span>
                <span className="nm">{t(a.labelKey)}</span>
                <span className="tick" aria-hidden>{on && <Icon name="check" size={13} strokeWidth={2.6} />}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="section-h">{t('set.language')}</div>
      <div className="card">
        <div className="seg" role="radiogroup" aria-label={t('set.language')}>
          {LANGS.map((l) => (
            <button
              key={l.value}
              role="radio"
              aria-checked={lang === l.value}
              className={`seg-btn ${lang === l.value ? 'on' : ''}`}
              onClick={() => setLang(l.value as Lang)}
            >
              <b>{l.native}</b>
              <span>{l.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="section-h">{t('set.account')}</div>
      <div className="card settings-row">
        <div>
          <b>{offlineMode ? t('set.offlineDemo') : currentUser() ?? '—'}</b>
          <div className="row-sub">
            {/* "· syncing" only while it is true, so it never contradicts the sync card below (another account, offline …) */}
            {offlineMode ? t('set.demoDesc') : t(sync === 'idle' || sync === 'syncing' ? 'set.signedInSyncing' : 'set.signedInAs')}
          </div>
        </div>
        <button className="btn btn-danger-soft" onClick={logout}>
          {offlineMode ? t('set.exitDemo') : t('set.logout')}
        </button>
      </div>

      {!offlineMode && (
        <>
          <div className="section-h">{t('set.changePw')}</div>
          <div className="card">
            <div className="row-sub" style={{ marginBottom: '0.6rem' }}>{t('set.changePwHint')}</div>
            <div className="ai-row">
              <input
                type="password"
                autoComplete="new-password"
                placeholder={t('set.newPw')}
                value={newPw}
                onChange={(e) => { setNewPw(e.target.value); setPwState({ state: 'idle', msg: '' }) }}
                aria-label={t('set.newPw')}
              />
              <button className="btn" onClick={changePw} disabled={!newPw || pwState.state === 'saving'}>
                {pwState.state === 'saving' ? t('set.pwSaving') : t('set.changePwBtn')}
              </button>
            </div>
            {pwState.state === 'ok' && <div className="ai-status ok">✓ {pwState.msg}</div>}
            {pwState.state === 'err' && <div className="ai-status err">✕ {pwState.msg}</div>}
          </div>
        </>
      )}

      <div className="section-h">{t('set.sync')}</div>
      <div className="card settings-row">
        <div>
          <b><span className={`sync-dot ${sync}`}><i /></span> {stateLabel[sync]}</b>
          <div className="row-sub">
            {pending > 0 ? t(pending === 1 ? 'set.pending' : 'set.pendingPlural', { n: pending }) : t('set.allSaved')}
          </div>
          {filesUp > 0 && <div className="row-sub">{t(filesUp === 1 ? 'set.fileUploading' : 'set.filesUploading', { n: filesUp })}</div>}
          {syncDetail && <div className="row-sub sync-detail">{syncDetail}</div>}
        </div>
        {!offlineMode && <button className="btn" onClick={() => syncNow()}>{t('set.syncNow')}</button>}
      </div>

      <div className="section-h">{t('set.version')}</div>
      <div className="card settings-row">
        <div>
          <b className="num">{buildLabel()}</b>
          <div className="row-sub">{hasUpdate ? t('set.updateWaiting') : t('set.versionHint')}</div>
        </div>
        {hasUpdate && <button className="btn btn-primary" onClick={applyUpdate}>{t('set.updateNow')}</button>}
      </div>

      <div className="section-h">{t('set.bin')}</div>
      <div className="card settings-row">
        <div>
          <b>{binCount ? t('set.binCount', { n: binCount }) : t('set.binNone')}</b>
          <div className="row-sub">{t('set.binHint')}</div>
        </div>
        <Link className="btn" to="/deleted">{t('set.binOpen')}</Link>
      </div>

      <div className="section-h">{t('set.backup')}</div>
      <div className="card">
        <div className="row-sub" style={{ marginBottom: '0.6rem' }}>{t('set.backupHint')}</div>
        <div className="backup-btns">
          <button className="btn" onClick={runBackup} disabled={backup.state === 'running'}>
            {backup.state === 'running' ? t('set.backupRunning') : t('set.backupBtn')}
          </button>
          <button className="btn" onClick={() => restoreInput.current?.click()} disabled={restore.state === 'checking'}>
            {restore.state === 'checking' ? t('set.restoreChecking') : t('set.restoreBtn')}
          </button>
          <input ref={restoreInput} type="file" accept="application/json,.json" hidden aria-label={t('set.restoreBtn')}
            onChange={(e) => { pickRestore(e.target.files?.[0]); e.target.value = '' }} />
        </div>
        {backup.state === 'done' && <div className="ai-status ok">✓ {backup.msg}</div>}
        {backup.state === 'err' && <div className="ai-status err">✕ {backup.msg}</div>}
        {restore.state === 'err' && <div className="ai-status err">✕ {restore.msg}</div>}
      </div>
      {plan && <RestoreSheet plan={plan} me={currentUser()} onClose={() => setPlan(null)} />}

      <div className="section-h">{t('set.maintenance')}</div>
      <div className="card">
        <div className="row-sub" style={{ marginBottom: '0.6rem' }}>{t('set.cleanupHint')}</div>
        <button className="btn" onClick={runCleanup} disabled={cleanup.state === 'running'}>
          {cleanup.state === 'running' ? t('set.cleanupRunning') : t('set.cleanupBtn')}
        </button>
        {cleanup.state === 'done' && <div className="ai-status ok">✓ {cleanup.msg}</div>}
        {cleanup.state === 'err' && <div className="ai-status err" role="alert">✕ {cleanup.msg}</div>}
      </div>

      <p className="about-line">{t('set.about')}</p>
    </div>
  )
}
