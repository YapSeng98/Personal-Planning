// ============================================================
// Planner AI proxy (version 2): a Cloudflare Worker that holds your Groq API
// key and forwards prompts from the Planner app. The key never reaches the
// browser.
//
// POST { prompt, system?, access_token?, json?, stream?, max_tokens?, temperature? }
//   → { text }                       (normal answer)
//   → application/x-ndjson stream    (stream: true): {"t":"…"} lines, then
//                                    {"done":true} or {"error":"…","code":"…"}
//   → { error, code }                on failure (codes listed in errorCode())
// GET  → { planner_ai: 2, promptMax, systemMax, stream, json, auth, model }
//        so the app knows what this Worker can do. (Version 1 answers GET
//        with 405, which is how the app tells the two apart.)
//
// Sign-in check: with SUPABASE_URL + SUPABASE_KEY set, every POST must carry
// the Planner's Supabase sign-in token (`access_token` in the body, or an
// `Authorization: Bearer` header). The Worker asks Supabase who it belongs to,
// and with ALLOW_USERS set, only those accounts get answers. Anyone can sign
// up to the Planner, so set ALLOW_USERS, or any account could use your quota.
//
// Deploy: see ai-proxy/README.md. You set:
//   - GROQ_KEY      (secret)   your Groq API key (required)
//   - ALLOW_ORIGIN  (variable) https://yapseng98.github.io (your app's origin)
//   - SUPABASE_URL  (variable) https://rleqtargnhpsojfpegtf.supabase.co
//   - SUPABASE_KEY  (variable) the project's publishable key (public, the same
//                              one the app ships with)
//   - ALLOW_USERS   (variable) your Supabase user id(s), comma-separated
//   - MODEL         (variable) optional; overrides DEFAULT_MODEL below
//   - PROMPT_MAX    (variable) optional; characters of prompt (default 24000).
//                              Lower it if Groq says "Request too large".
// ============================================================

const VERSION = 2
// Current recommended Groq model (131K context, fast, generous free tier).
const DEFAULT_MODEL = 'llama-3.3-70b-versatile'
const DEFAULT_PROMPT_MAX = 24000
const SYSTEM_MAX = 4000
const MAX_TOKENS = { def: 1600, min: 64, max: 4000 }
const BODY_MAX = 200_000 // bytes: a prompt at the cap is well under this

// Sign-in answers, kept briefly per Worker instance so a burst of requests
// (Ask, then Plan my day) asks Supabase once: token → { res, until }.
const seen = new Map()
const SEEN_MS = 5 * 60_000

export default {
  async fetch(request, env) {
    const cors = {
      'Access-Control-Allow-Origin': env.ALLOW_ORIGIN || '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    }
    const promptMax = clampInt(env.PROMPT_MAX, 1000, 120_000, DEFAULT_PROMPT_MAX)
    const model = env.MODEL || DEFAULT_MODEL
    const auth = authMode(env)

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    if (request.method === 'GET') {
      return json({ planner_ai: VERSION, promptMax, systemMax: SYSTEM_MAX, stream: true, json: true, auth, model }, 200, cors)
    }
    if (request.method !== 'POST') return json({ error: 'POST only' }, 405, cors)
    if (!env.GROQ_KEY) return json({ error: 'GROQ_KEY not set on the Worker', code: 'setup' }, 500, cors)
    if (Number(request.headers.get('content-length') || 0) > BODY_MAX) {
      return json({ error: 'Request too large', code: 'too_large', max: promptMax }, 413, cors)
    }

    let body
    try { body = await request.json() } catch { return json({ error: 'bad json', code: 'bad_request' }, 400, cors) }
    if (!body || typeof body !== 'object') return json({ error: 'bad json', code: 'bad_request' }, 400, cors)

    // 1. who is asking
    if (auth !== 'off') {
      const header = request.headers.get('Authorization') || ''
      const token = String(body.access_token || (header.startsWith('Bearer ') ? header.slice(7) : '')).trim()
      const who = await verify(token, env)
      if (!who.ok) return json({ error: who.error, code: who.code }, who.status, cors)
    }

    // 2. what is asked
    const prompt = String(body.prompt || '')
    if (!prompt) return json({ error: 'no prompt', code: 'bad_request' }, 400, cors)
    // Refuse rather than cut: cutting the end drops the question itself.
    // The app trims its planner summary to `max` and asks again.
    if (prompt.length > promptMax) {
      return json({ error: `Prompt is ${prompt.length} characters; this AI helper takes ${promptMax}`, code: 'too_large', max: promptMax }, 413, cors)
    }
    let system = body.system ? String(body.system).slice(0, SYSTEM_MAX) : ''
    const wantJson = body.json === true
    // Groq streams plain text only; a JSON answer is needed whole anyway.
    const wantStream = body.stream === true && !wantJson
    // JSON mode needs the word "JSON" somewhere in the messages.
    if (wantJson && !/json/i.test(system + prompt)) system = (system ? system + '\n' : '') + 'Reply with a JSON object only.'
    const req = {
      model,
      messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }],
      temperature: clampNum(body.temperature, 0, 1.2, 0.7),
      max_tokens: clampInt(body.max_tokens, MAX_TOKENS.min, MAX_TOKENS.max, MAX_TOKENS.def),
      ...(wantJson ? { response_format: { type: 'json_object' } } : {}),
      ...(wantStream ? { stream: true } : {}),
    }

    // 3. ask Groq
    let g = await groq(req, env)
    if (!(g instanceof Response)) return json(g, 502, cors)
    if (!g.ok && wantJson) {
      // The model broke JSON mode's rules ("json_validate_failed"): ask once
      // more without it. The app still finds the {...} in a plain answer.
      const err = await g.clone().json().catch(() => ({}))
      if (err?.error?.code === 'json_validate_failed') {
        const { response_format: _drop, ...plain } = req
        g = await groq(plain, env)
        if (!(g instanceof Response)) return json(g, 502, cors)
      }
    }
    if (!g.ok) {
      const data = await g.json().catch(() => ({}))
      const msg = data?.error?.message || `groq ${g.status}`
      return json({ error: `${msg} (model: ${model})`, code: errorCode(g.status, msg) }, g.status, cors)
    }
    if (wantStream) {
      return new Response(g.body.pipeThrough(sseToNdjson()), {
        status: 200,
        headers: { ...cors, 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' },
      })
    }
    const data = await g.json().catch(() => ({}))
    const text = data?.choices?.[0]?.message?.content || ''
    if (!text) {
      const why = data?.choices?.[0]?.finish_reason || 'no content returned'
      return json({ error: `Empty response from ${model} (${why})`, code: 'empty' }, 502, cors)
    }
    return json({ text: text.trim() }, 200, cors)
  },
}

/** 'owner': only ALLOW_USERS · 'account': any Planner account · 'off': no check (not set up yet) */
function authMode(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_KEY) return 'off'
  return allowList(env).length ? 'owner' : 'account'
}
const allowList = (env) => String(env.ALLOW_USERS || '').split(',').map((s) => s.trim()).filter(Boolean)

async function verify(token, env) {
  if (!token) return { ok: false, status: 401, code: 'auth', error: 'Sign in to the Planner to use the AI' }
  // who the token belongs to may be remembered; whether that account is
  // allowed is decided on every request
  const who = await whose(token, env)
  if (!who.ok) return who
  const allow = allowList(env)
  if (allow.length && !allow.includes(who.user)) {
    return { ok: false, status: 403, code: 'not_allowed', error: 'This AI helper is set up for another account' }
  }
  return who
}

async function whose(token, env) {
  const now = Date.now()
  const hit = seen.get(token)
  if (hit && hit.until > now) return hit.res
  let r
  try {
    r = await fetch(`${env.SUPABASE_URL.replace(/\/+$/, '')}/auth/v1/user`, {
      headers: { apikey: env.SUPABASE_KEY, Authorization: `Bearer ${token}` },
    })
  } catch {
    return { ok: false, status: 503, code: 'auth_unavailable', error: 'Could not reach Supabase to check the sign-in' }
  }
  if (r.status >= 500) return { ok: false, status: 503, code: 'auth_unavailable', error: `Supabase sign-in check failed (${r.status})` }
  let res
  if (!r.ok) {
    res = { ok: false, status: 401, code: 'auth', error: 'Sign-in expired or not valid: sign in again' }
  } else {
    const user = await r.json().catch(() => ({}))
    res = user?.id ? { ok: true, user: user.id } : { ok: false, status: 401, code: 'auth', error: 'Sign-in not valid' }
  }
  if (seen.size > 50) seen.clear()
  seen.set(token, { res, until: Math.min(now + SEEN_MS, tokenExpiry(token) ?? now + 60_000) })
  return res
}

/** The token's own expiry (ms), read only to know how long to remember the answer. */
function tokenExpiry(token) {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const exp = JSON.parse(atob(part + '='.repeat((4 - (part.length % 4)) % 4))).exp
    return typeof exp === 'number' ? exp * 1000 : null
  } catch {
    return null
  }
}

async function groq(req, env) {
  try {
    return await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.GROQ_KEY}` },
      body: JSON.stringify(req),
    })
  } catch (e) {
    return { error: 'upstream fetch failed: ' + e, code: 'upstream' }
  }
}

/** Groq's errors, as codes the app can act on. */
function errorCode(status, msg) {
  const m = String(msg).toLowerCase()
  if (status === 401) return 'bad_key'
  if (status === 413 || m.includes('too large') || m.includes('context length')) return 'too_large'
  if (status === 429) return /per day|tpd|rpd/.test(m) ? 'daily_limit' : 'rate_limit'
  if (m.includes('decommissioned') || m.includes('model_not_found') || m.includes('does not exist')) return 'model'
  return 'upstream'
}

/** Groq's server-sent events → one JSON object per line: {"t": text} …, then {"done": true}. */
function sseToNdjson() {
  const dec = new TextDecoder()
  const enc = new TextEncoder()
  let buf = ''
  let done = false
  const line = (o) => enc.encode(JSON.stringify(o) + '\n')
  const handle = (raw, out) => {
    const l = raw.trim()
    if (!l.startsWith('data:')) return
    const data = l.slice(5).trim()
    if (data === '[DONE]') { if (!done) { done = true; out.enqueue(line({ done: true })) } return }
    let ev
    try { ev = JSON.parse(data) } catch { return }
    if (ev?.error) { done = true; out.enqueue(line({ error: ev.error.message || 'stream error', code: 'upstream' })); return }
    const t = ev?.choices?.[0]?.delta?.content
    if (t) out.enqueue(line({ t }))
  }
  return new TransformStream({
    transform(chunk, out) {
      buf += dec.decode(chunk, { stream: true })
      const lines = buf.split('\n')
      buf = lines.pop()
      for (const l of lines) handle(l, out)
    },
    flush(out) {
      if (buf) handle(buf, out)
      if (!done) out.enqueue(line({ error: 'The answer stopped early', code: 'cut_off' }))
    },
  })
}

function clampInt(v, lo, hi, def) {
  const n = parseInt(v, 10)
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def
}
function clampNum(v, lo, hi, def) {
  const n = typeof v === 'number' ? v : parseFloat(v)
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def
}
function json(obj, status, cors) {
  return new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
}
