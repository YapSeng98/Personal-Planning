// Thin client for the Planner AI proxy (see ai-proxy/worker.js). The proxy URL
// is per-user infra, set in Settings. When it's not configured, aiEnabled() is
// false and the app stays fully rule-based.
//
// localStorage is the working copy (aiEnabled() is called synchronously all
// over the UI); the account's Supabase user_metadata.ai_url is the shared
// copy, so setting it once in Settings turns AI on for every signed-in device.

import { supabase } from '../sync/supabase'
import { isAuthed } from '../sync/api'
import type { TFn } from './i18n'

const KEY = 'planner_ai_url'
// Which account the local copy belongs to — so a device shared between
// accounts never uploads one person's AI proxy into another's account.
const OWNER_KEY = 'planner_ai_url_owner'
const META = 'ai_url'
let pushTimer: number | undefined

export function getAiUrl(): string {
  return localStorage.getItem(KEY) ?? ''
}
function setLocal(u: string, owner?: string) {
  if (u) localStorage.setItem(KEY, u)
  else localStorage.removeItem(KEY)
  if (owner) localStorage.setItem(OWNER_KEY, owner)
  if (!u) localStorage.removeItem(OWNER_KEY)
}

/** On log out: the AI address belongs to the account, not the device. */
export function clearAiUrlLocal() {
  window.clearTimeout(pushTimer)
  pushTimer = undefined
  localStorage.removeItem(KEY)
  localStorage.removeItem(OWNER_KEY)
}
export function setAiUrl(url: string) {
  const u = url.trim()
  setLocal(u)
  // Settings calls this per keystroke — push once typing settles.
  if (!isAuthed()) return
  window.clearTimeout(pushTimer)
  pushTimer = window.setTimeout(async () => {
    pushTimer = undefined
    const { data } = await supabase.auth.updateUser({ data: { [META]: u } }).catch(() => ({ data: null }))
    if (data?.user && u) localStorage.setItem(OWNER_KEY, data.user.id)
  }, 1000)
}

/** Adopt the account's AI URL on this device (called from each sync). If the
    account has none yet but this device has one this same account set,
    upload it. A local address from another account — or of unknown owner,
    left from before ownership was tracked — is dropped, never uploaded.
    Returns true when the local value changed. */
export async function syncAiUrl(): Promise<boolean> {
  if (!isAuthed() || pushTimer !== undefined) return false // local edit pending
  const { data, error } = await supabase.auth.getUser()
  if (error || !data.user) return false
  const uid = data.user.id
  const meta = data.user.user_metadata ?? {}
  const local = getAiUrl()
  const owner = localStorage.getItem(OWNER_KEY)
  if (!(META in meta)) {
    if (!local) return false
    if (owner === uid) {
      await supabase.auth.updateUser({ data: { [META]: local } })
      return false
    }
    setLocal('')
    return true
  }
  const remote = String(meta[META] ?? '')
  if (pushTimer !== undefined) return false
  if (remote === local && (owner === uid || !remote)) return false
  setLocal(remote, uid)
  return true
}
export function aiEnabled(): boolean {
  return getAiUrl().length > 0
}

/* ---- Talking to the proxy (version 1 and 2) -------------------------------
   Version 2 of the Worker (ai-proxy/worker.js, design/P-010-ai-engine.md)
   checks the Planner sign-in, has a JSON mode, streams, and takes ~24k
   characters of prompt. The app works with both: the sign-in token goes in
   the body (an Authorization header would fail version 1's CORS check), and
   the extras are body fields version 1 ignores. `GET` tells them apart:
   version 1 answers 405. */

export interface AiCaps {
  v: number
  promptMax: number
  systemMax: number
  stream: boolean
  json: boolean
  /** version 2's sign-in check: 'owner' | 'account' | 'off'; version 1: 'unknown' */
  auth: string
}
const V1: AiCaps = { v: 1, promptMax: 8000, systemMax: 2000, stream: false, json: false, auth: 'unknown' }
const CAPS_KEY = 'planner_ai_caps'
const DAY = 86_400_000
let capsCheck: Promise<AiCaps> | null = null
/** when a check last got no answer (offline, blocked): not asked again for a few minutes */
let capsMissedAt = 0

function storedCaps(): { url: string; at: number; caps: AiCaps } | null {
  try {
    const c = JSON.parse(localStorage.getItem(CAPS_KEY) || 'null')
    return c && c.url === getAiUrl() && c.caps ? c : null
  } catch { return null }
}
function storeCaps(caps: AiCaps) {
  localStorage.setItem(CAPS_KEY, JSON.stringify({ url: getAiUrl(), at: Date.now(), caps }))
}

/** What the proxy can do, from the last check (never waits): version 1's
    limits until a check says otherwise. Checks again once a day. */
export function aiCaps(): AiCaps {
  const c = storedCaps()
  if (getAiUrl() && (!c || Date.now() - c.at > DAY) && Date.now() - capsMissedAt > 5 * 60_000) void checkAiCaps()
  return c?.caps ?? V1
}

/** Ask the proxy what it can do (Settings → Test, once a day, after a
    "too large"). Anything but a version 2 answer means version 1. Only a real
    answer is kept for the day (2xx, or 405 from version 1, which has no GET):
    with no answer (offline, a server error) version 1's limits hold for now,
    and the next check asks again. */
export function checkAiCaps(): Promise<AiCaps> {
  const url = getAiUrl()
  if (!url) return Promise.resolve(V1)
  capsCheck ??= (async () => {
    let caps = V1, answered = false
    try {
      const res = await fetch(url, { method: 'GET', cache: 'no-store' })
      answered = res.ok || res.status === 405
      const j = res.ok ? await res.json().catch(() => null) : null
      if (j && Number(j.planner_ai) >= 2) {
        caps = {
          v: Number(j.planner_ai),
          promptMax: Number(j.promptMax) > 0 ? Number(j.promptMax) : V1.promptMax,
          systemMax: Number(j.systemMax) > 0 ? Number(j.systemMax) : V1.systemMax,
          stream: !!j.stream, json: !!j.json, auth: String(j.auth ?? 'unknown'),
        }
      }
    } catch { /* offline or blocked: version 1's limits for now, nothing kept */ }
    if (!answered) capsMissedAt = Date.now()
    else if (getAiUrl() === url) storeCaps(caps)
    return caps
  })().finally(() => { capsCheck = null })
  return capsCheck
}

/** Characters of prompt a caller may use (a little under the proxy's cap). */
export function aiPromptMax(): number {
  return aiCaps().promptMax - 200
}

/** An AI request that failed: `code` from the proxy (auth, not_allowed,
    too_large, rate_limit, daily_limit, bad_key, cut_off, …); `max` with
    too_large. */
export class AiError extends Error {
  code?: string
  max?: number
  constructor(message: string, code?: string, max?: number) {
    super(message)
    this.code = code
    this.max = max
  }
}

export interface AskOpts {
  signal?: AbortSignal
  /** the answer must be a JSON object (version 2: the model's JSON mode) */
  json?: boolean
  /** stream the answer: onText gets the text so far as it arrives */
  stream?: boolean
  onText?: (soFar: string) => void
  maxTokens?: number
  temperature?: number
}

async function signInToken(refresh = false): Promise<string | undefined> {
  if (!isAuthed()) return undefined
  try {
    const { data } = refresh ? await supabase.auth.refreshSession() : await supabase.auth.getSession()
    return data.session?.access_token ?? undefined
  } catch { return undefined }
}

/** POST a prompt to the proxy; returns the model's text. Throws AiError.
    A refused sign-in is refreshed and tried once more. A "too large" answer
    records the proxy's real limit, so the caller can rebuild a shorter
    prompt and try again. */
export async function askAI(prompt: string, system?: string, opts: AskOpts | AbortSignal = {}): Promise<string> {
  const o: AskOpts = opts instanceof AbortSignal ? { signal: opts } : opts
  const url = getAiUrl()
  if (!url) throw new AiError('AI not configured', 'setup')
  const body = (token?: string) => JSON.stringify({
    prompt, system, access_token: token,
    json: o.json || undefined, stream: (o.stream && !o.json) || undefined,
    max_tokens: o.maxTokens, temperature: o.temperature,
  })
  let token = await signInToken()
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body(token), signal: o.signal })
    if (res.ok && (res.headers.get('Content-Type') ?? '').includes('x-ndjson') && res.body) return readStream(res.body, o.onText)
    const data = await res.json().catch(() => ({}))
    if (res.ok && typeof data.text === 'string') {
      const text = data.text.trim()
      o.onText?.(text)
      return text
    }
    const code: string | undefined = typeof data.code === 'string' ? data.code : res.status === 413 ? 'too_large' : undefined
    if (code === 'auth' && attempt === 0 && isAuthed()) {
      token = await signInToken(true)
      if (token) continue
    }
    if (code === 'too_large') {
      const max = Number(data.max) > 0 ? Number(data.max) : Math.floor(prompt.length * 0.75)
      storeCaps({ ...aiCaps(), promptMax: max })
      throw new AiError(data?.error || 'Prompt too large', code, max)
    }
    throw new AiError(data?.error || `AI request failed (${res.status})`, code)
  }
}

/** Version 2's streamed answer: one JSON object a line, {"t"} pieces, then
    {"done"} or {"error","code"}. The text so far goes to onText, at most
    every 60 ms (each call redraws). */
async function readStream(stream: ReadableStream<Uint8Array>, onText?: (soFar: string) => void): Promise<string> {
  const reader = stream.getReader()
  const dec = new TextDecoder()
  let buf = '', text = '', done = false, shown = 0
  const show = (force = false) => {
    if (!onText || text === '' || (!force && Date.now() - shown < 60)) return
    shown = Date.now()
    onText(text)
  }
  const read = (raw: string) => {
    const line = raw.trim()
    if (!line) return
    let ev: { t?: string; done?: boolean; error?: string; code?: string }
    try { ev = JSON.parse(line) } catch { return }
    if (typeof ev.t === 'string') text += ev.t
    if (ev.error) { reader.cancel().catch(() => {}); throw new AiError(ev.error, ev.code) }
    if (ev.done) done = true
  }
  for (;;) {
    const r = await reader.read()
    if (r.done) break
    buf += dec.decode(r.value, { stream: true })
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      read(buf.slice(0, nl))
      buf = buf.slice(nl + 1)
    }
    show()
  }
  // the last line, when the stream ended without a "\n" after it
  read(buf + dec.decode())
  if (!done) throw new AiError('The answer stopped early', 'cut_off')
  text = text.trim()
  show(true)
  return text
}

/** What went wrong, in plain words, for a caller's message line. */
export function aiErrorText(e: unknown, t: TFn): string {
  const err = e as AiError | undefined
  if (err?.message === AI_FORMAT_ERROR) return t('ask.aiFormat')
  switch (err?.code) {
    case 'auth': return t('ai.e.auth')
    case 'not_allowed': return t('ai.e.notAllowed')
    case 'daily_limit': return t('ai.e.daily')
    case 'rate_limit': return t('ai.e.rate')
    case 'bad_key': return t('ai.e.badKey')
    case 'too_large': return t('ai.e.tooLarge')
    case 'cut_off': return t('ai.e.cutOff')
  }
  if (err?.name === 'TypeError') return t('ai.e.offline') // fetch: offline or blocked
  return t('ask.aiErr', { msg: err?.message || '?' })
}

/** Thrown by askAIJson when the model's reply couldn't be read as JSON (e.g. a
    reasoning model padded its answer with chain-of-thought, or got cut off
    before finishing). Callers should catch this specifically to show their
    own translated "try again" message — any other error passes through with
    its real message (bad key, rate limit, etc). */
export const AI_FORMAT_ERROR = 'AI_FORMAT_ERROR'

/** Like askAI, but extracts and parses a JSON object from the reply. `system`
    should already tell the model to reply with nothing but that object (see
    existing call sites for the phrasing) — this only handles a model padding
    the reply with stray text around the braces, or failing outright. */
export async function askAIJson<T = Record<string, unknown>>(prompt: string, system: string, opts: AskOpts | AbortSignal = {}): Promise<T> {
  const o: AskOpts = opts instanceof AbortSignal ? { signal: opts } : opts
  const text = await askAI(prompt, system, { ...o, json: true, stream: false })
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end === -1 || end < start) throw new Error(AI_FORMAT_ERROR)
  try {
    return JSON.parse(text.slice(start, end + 1)) as T
  } catch {
    throw new Error(AI_FORMAT_ERROR)
  }
}
