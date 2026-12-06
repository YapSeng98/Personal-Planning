// Tests for worker.js with Groq and Supabase faked: `node ai-proxy/test.mjs`.
// Nothing leaves the machine; no keys needed.
import fs from 'fs'

const src = fs.readFileSync(new URL('./worker.js', import.meta.url), 'utf8')
const load = async () => (await import('data:text/javascript;base64,' + Buffer.from(src + `\n//${Math.random()}`).toString('base64'))).default

const results = []
const check = (name, ok, extra = '') => { results.push(ok); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`) }

const OWNER = 'aaaaaaaa-0000-4000-8000-000000000001'
const OTHER = 'bbbbbbbb-0000-4000-8000-000000000002'
const jwt = (sub, expSec) => ['h', Buffer.from(JSON.stringify({ sub, exp: expSec })).toString('base64url'), 's'].join('.')
const TOK_OWNER = jwt(OWNER, Math.floor(Date.now() / 1000) + 3600)
const TOK_OTHER = jwt(OTHER, Math.floor(Date.now() / 1000) + 3600)
const TOK_BAD = jwt(OWNER, 1) // expired: Supabase says no

const ENV = { GROQ_KEY: 'gk', ALLOW_ORIGIN: 'https://yapseng98.github.io', SUPABASE_URL: 'https://p.supabase.co/', SUPABASE_KEY: 'sb_publishable_x', ALLOW_USERS: OWNER }

// ---- fakes
let calls, groqPlan, supaDown
const reset = () => { calls = { supa: 0, groq: [] }; groqPlan = []; supaDown = false }
const sse = (parts) => {
  const enc = new TextEncoder()
  const body = parts.map((p) => (p === '[DONE]' ? 'data: [DONE]\n\n' : `data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`)).join('')
  // split awkwardly so events cross chunk edges
  const bytes = enc.encode(body)
  return new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7)); c.close() } })
}
globalThis.fetch = async (url, init = {}) => {
  url = String(url)
  if (url.startsWith('https://p.supabase.co/auth/v1/user')) {
    calls.supa++
    if (supaDown) return new Response('down', { status: 500 })
    const tok = (init.headers.Authorization || '').slice(7)
    if (init.headers.apikey !== 'sb_publishable_x') return new Response('{}', { status: 401 })
    if (tok === TOK_OWNER) return Response.json({ id: OWNER })
    if (tok === TOK_OTHER) return Response.json({ id: OTHER })
    return Response.json({ msg: 'invalid JWT' }, { status: 401 })
  }
  if (url === 'https://api.groq.com/openai/v1/chat/completions') {
    const req = JSON.parse(init.body)
    calls.groq.push(req)
    const plan = groqPlan.shift() || { text: 'hello' }
    if (plan.status) return Response.json({ error: { message: plan.message, code: plan.code } }, { status: plan.status })
    if (req.stream) return new Response(sse(plan.parts || ['hel', 'lo', '[DONE]']), { headers: { 'Content-Type': 'text/event-stream' } })
    return Response.json({ choices: [{ message: { content: plan.text }, finish_reason: 'stop' }] })
  }
  throw new Error('unexpected fetch ' + url)
}

const worker = await load()
const post = (body, env = ENV, headers = {}) => worker.fetch(new Request('https://w.dev/', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://yapseng98.github.io', ...headers }, body: JSON.stringify(body) }), env)
const readNd = async (res) => (await res.text()).trim().split('\n').map((l) => JSON.parse(l))

console.log('\n— what it can do')
reset()
let res = await worker.fetch(new Request('https://w.dev/'), ENV)
let j = await res.json()
check('GET says version 2, the caps and "owner" sign-in', res.status === 200 && j.planner_ai === 2 && j.promptMax === 24000 && j.stream && j.json && j.auth === 'owner', JSON.stringify(j))
j = await (await worker.fetch(new Request('https://w.dev/'), { ...ENV, ALLOW_USERS: '' })).json()
check('…"account" without ALLOW_USERS, "off" without Supabase settings', j.auth === 'account' && (await (await worker.fetch(new Request('https://w.dev/'), { GROQ_KEY: 'gk' })).json()).auth === 'off')
j = await (await worker.fetch(new Request('https://w.dev/'), { ...ENV, PROMPT_MAX: '9000' })).json()
check('PROMPT_MAX lowers the cap', j.promptMax === 9000)
res = await worker.fetch(new Request('https://w.dev/', { method: 'OPTIONS' }), ENV)
check('preflight allows the Authorization header, for the app origin', res.status === 204 && res.headers.get('Access-Control-Allow-Headers').includes('Authorization') && res.headers.get('Access-Control-Allow-Origin') === 'https://yapseng98.github.io')

console.log('\n— sign-in check')
reset()
res = await post({ prompt: 'hi' })
j = await res.json()
check('no token → 401 "auth", Groq never called', res.status === 401 && j.code === 'auth' && calls.groq.length === 0, JSON.stringify(j))
res = await post({ prompt: 'hi', access_token: TOK_BAD })
check('a token Supabase rejects → 401 "auth"', res.status === 401 && (await res.json()).code === 'auth' && calls.groq.length === 0)
res = await post({ prompt: 'hi', access_token: TOK_OTHER })
check('another account\'s valid token → 403 "not_allowed"', res.status === 403 && (await res.json()).code === 'not_allowed' && calls.groq.length === 0)
res = await post({ prompt: 'hi', access_token: TOK_OWNER })
check('the owner\'s token → answered', res.status === 200 && (await res.json()).text === 'hello')
const before = calls.supa
await post({ prompt: 'again', access_token: TOK_OWNER })
check('…and Supabase is asked once per token, not per request', calls.supa === before)
res = await post({ prompt: 'hi' }, ENV, { Authorization: 'Bearer ' + TOK_OWNER })
check('a Bearer header works too', res.status === 200)
reset(); supaDown = true
res = await post({ prompt: 'hi', access_token: jwt(OWNER, Math.floor(Date.now() / 1000) + 99) })
check('Supabase down → 503 "auth_unavailable" (not a sign-out)', res.status === 503 && (await res.json()).code === 'auth_unavailable')
reset()
res = await post({ prompt: 'hi' }, { GROQ_KEY: 'gk' })
check('not set up yet (no Supabase settings): answers like version 1, so nothing breaks before setup', res.status === 200 && (await res.json()).text === 'hello')
res = await post({ prompt: 'hi', access_token: TOK_OTHER }, { ...ENV, ALLOW_USERS: '' })
check('"account" mode: any valid Planner account is answered', res.status === 200)

console.log('\n— prompt size')
reset()
res = await post({ prompt: 'x'.repeat(24000), access_token: TOK_OWNER })
check('24,000 characters are accepted', res.status === 200)
res = await post({ prompt: 'x'.repeat(24001), access_token: TOK_OWNER })
j = await res.json()
check('one more → 413 "too_large" with the cap, nothing cut, Groq not called', res.status === 413 && j.code === 'too_large' && j.max === 24000 && calls.groq.length === 1, JSON.stringify(j).slice(0, 120))
res = await post({ prompt: 'x'.repeat(9001), access_token: TOK_OWNER }, { ...ENV, PROMPT_MAX: '9000' })
check('the cap follows PROMPT_MAX', res.status === 413 && (await res.json()).max === 9000)
reset()
await post({ prompt: 'hi', system: 's'.repeat(5000), access_token: TOK_OWNER, max_tokens: 99999, temperature: 7 })
const r0 = calls.groq[0]
check('system text cut at 4,000; max_tokens and temperature kept in range', r0.messages[0].content.length === 4000 && r0.max_tokens === 4000 && r0.temperature === 1.2)
reset()
await post({ prompt: 'hi', access_token: TOK_OWNER })
check('defaults: 1,600 tokens back, temperature 0.7, the default model, no JSON mode, no stream', calls.groq[0].max_tokens === 1600 && calls.groq[0].temperature === 0.7 && calls.groq[0].model === 'llama-3.3-70b-versatile' && !calls.groq[0].response_format && !calls.groq[0].stream)

console.log('\n— JSON mode')
reset(); groqPlan = [{ text: '{"a":1}' }]
res = await post({ prompt: 'Reply with JSON: list', json: true, access_token: TOK_OWNER })
check('json: true turns on Groq\'s JSON mode', calls.groq[0].response_format?.type === 'json_object' && (await res.json()).text === '{"a":1}')
reset()
await post({ prompt: 'list', system: 'be brief', json: true, access_token: TOK_OWNER })
check('…and adds the word "JSON" when the prompt lacks it (Groq requires it)', /json/i.test(calls.groq[0].messages[0].content))
reset(); groqPlan = [{ status: 400, message: 'Failed to generate JSON', code: 'json_validate_failed' }, { text: 'Sure! {"a":1}' }]
res = await post({ prompt: 'JSON please', json: true, access_token: TOK_OWNER })
j = await res.json()
check('JSON mode fails → asked once more without it, and the plain answer comes back', calls.groq.length === 2 && !calls.groq[1].response_format && res.status === 200 && j.text === 'Sure! {"a":1}')
reset(); groqPlan = [{ status: 400, message: 'bad', code: 'json_validate_failed' }, { status: 400, message: 'bad again', code: 'json_validate_failed' }]
res = await post({ prompt: 'JSON please', json: true, access_token: TOK_OWNER })
check('…only once (no loop)', calls.groq.length === 2 && res.status === 400)

console.log('\n— streaming')
reset(); groqPlan = [{ parts: ['Good ', 'morning', ', YC', '[DONE]'] }]
res = await post({ prompt: 'brief me', stream: true, access_token: TOK_OWNER })
let lines = await readNd(res)
check('stream: true → NDJSON lines that add up to the answer, then done', res.headers.get('Content-Type').startsWith('application/x-ndjson') && lines.filter((l) => l.t).map((l) => l.t).join('') === 'Good morning, YC' && lines.at(-1).done === true, JSON.stringify(lines))
reset(); groqPlan = [{ parts: ['half'] }]
lines = await readNd(await post({ prompt: 'x', stream: true, access_token: TOK_OWNER }))
check('a stream that stops early ends with an error line ("cut_off")', lines.at(-1).code === 'cut_off')
reset()
res = await post({ prompt: 'JSON', stream: true, json: true, access_token: TOK_OWNER })
check('stream + json → one whole JSON answer (Groq can\'t stream JSON mode)', !calls.groq[0].stream && res.headers.get('Content-Type') === 'application/json')
reset(); groqPlan = [{ status: 429, message: 'Rate limit reached on tokens per day (TPD): Limit 100000' }]
res = await post({ prompt: 'x', stream: true, access_token: TOK_OWNER })
j = await res.json()
check('an error before streaming starts comes back as normal JSON with a code', res.status === 429 && j.code === 'daily_limit', JSON.stringify(j))

console.log('\n— Groq\'s errors as codes')
const codeFor = async (status, message) => { reset(); groqPlan = [{ status, message }]; return (await (await post({ prompt: 'x', access_token: TOK_OWNER })).json()).code }
check('429 per minute → rate_limit; per day → daily_limit', (await codeFor(429, 'Rate limit reached on tokens per minute (TPM)')) === 'rate_limit' && (await codeFor(429, 'Limit on requests per day (RPD)')) === 'daily_limit')
check('413 → too_large; 401 → bad_key; decommissioned → model', (await codeFor(413, 'Request too large')) === 'too_large' && (await codeFor(401, 'Invalid API Key')) === 'bad_key' && (await codeFor(400, 'The model x has been decommissioned')) === 'model')

console.log('\n— old app versions')
reset()
res = await post({ prompt: 'hi', system: 'sys' }, { GROQ_KEY: 'gk' })
check('an old app (no token, no flags) against a Worker not set up yet → { text } as before', res.status === 200 && (await res.json()).text === 'hello')
reset()
res = await post({ prompt: 'hi', system: 'sys' })
check('…against a set-up Worker → 401 "auth" (expected: old apps update themselves)', res.status === 401)

console.log(`\n${results.filter(Boolean).length}/${results.length} Worker checks passed`)
if (results.some((ok) => !ok)) process.exitCode = 1
