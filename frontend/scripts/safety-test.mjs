// The Planner's safety round (Architect review 2026-12-30: M1 build guard, M2 start watchdog, M3 sign-up errors, S1 build stamp).
// Node only for S-1..S-5 (scratch builds in a temp folder, never in dist/); S-6 opens built copies in Chromium and WebKit.
//   node scripts/safety-test.mjs                (BASE=<a frontend folder> runs it against another copy, for fail-before)
//   PW=<path to playwright> for S-6 (default: the HR project's copy); ONLY=1,3 runs some.
// S-1 a build without its Supabase settings stops, and says why (29 Dec: it passed and the site was blank for 11 hours)
// S-2 a build with a secret key (sb_secret_…) in its settings stops
// S-3 the same commit builds byte-identical files (a fixed stamp: commit time and SHA, never the clock)
// S-4 sign-up errors are read by Supabase Auth's code: taken / weak password / sign-ups closed, never "any 422 = taken"
// S-5 deploy/publish.sh refuses to deploy without the settings, with a .env.local that differs from .env.production, or
//     with uncommitted extension/ changes; always before building
// S-6 the start watchdog: a start failure shows "Planner couldn't start · Reload" (EN, 中文); a good start never shows it (390, 1366)
// S-7 the watchdog's reload on a new version (Node, the page's own inline script): at most 3, and none when sessionStorage
//     can't count them (CR N1)
// No fixed waits: page timers run on Playwright's clock.
import { execFileSync, spawnSync } from 'node:child_process'
import vm from 'node:vm'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import crypto from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FE = path.resolve(process.env.BASE || HERE)                  // the frontend folder under test
const REPO = path.resolve(FE, '..')
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null
const on = (n) => !ONLY || ONLY.has(String(n))
let pass = 0, fail = 0
const ok = (c, m, x) => { if (c) pass++; else fail++; console.log(`  ${c ? 'PASS' : 'FAIL'}  ${m}${!c && x !== undefined ? '  — ' + String(x).replace(/\s+/g, ' ').slice(0, 400) : ''}`) }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-safety-'))
const PUBLIC = Object.fromEntries(fs.readFileSync(path.join(HERE, '.env.production'), 'utf8').split('\n').filter((l) => /^VITE_/.test(l)).map((l) => l.split('=').map((x) => x.trim())).map(([k, ...v]) => [k, v.join('=')]))

// a copy of the frontend to build, without .env files, dist or node_modules (linked); optional .env.production
function copy(name, envFile) {
  const dst = path.join(TMP, name)
  fs.cpSync(FE, dst, { recursive: true, filter: (s) => !/\/(node_modules|dist)(\/|$)/.test(s) && !/\/\.env(\.[a-z]+)?$/.test(s) })
  fs.symlinkSync(path.join(FE, 'node_modules'), path.join(dst, 'node_modules'))
  fs.cpSync(path.join(REPO, 'extension'), path.join(TMP, 'extension'), { recursive: true })   // vite.config's zip reads ../extension
  if (envFile) fs.writeFileSync(path.join(dst, '.env.production'), envFile)
  return dst
}
function build(dir, out, env = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^VITE_/.test(k)))
  const r = spawnSync(process.execPath, [path.join(dir, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', out, '--emptyOutDir'], { cwd: dir, env: { ...clean, GH_PAGES: '1', PLANNER_BUILD_TIME: '2026-12-30T12:00:00+08:00', PLANNER_COMMIT: 'test123', ...env }, encoding: 'utf8' })
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') }
}
const envText = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}`).join('\n') + '\n'
const shaTree = (d) => { const out = {}; const walk = (p) => { for (const n of fs.readdirSync(p)) { const f = path.join(p, n); if (fs.statSync(f).isDirectory()) walk(f); else out[path.relative(d, f)] = crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex') } }; walk(d); return out }

try {
  if (on(1)) {
    console.log('\nS-1 a build without its settings stops')
    const dir = copy('nosettings'), r = build(dir, path.join(TMP, 'out-nosettings'))
    ok(r.code !== 0 && /VITE_SUPABASE_URL is missing/.test(r.out), 'the build stops and names the missing setting', `exit ${r.code}: ${r.out.slice(-300)}`)
  }
  if (on(2)) {
    console.log('\nS-2 a secret key in the settings stops the build')
    const dir = copy('secret', envText({ ...PUBLIC, VITE_SUPABASE_ANON_KEY: 'sb_secret_TESTONLY0000000000' })), r = build(dir, path.join(TMP, 'out-secret'))
    ok(r.code !== 0 && /publishable|sb_secret_/.test(r.out), 'refused', `exit ${r.code}: ${r.out.slice(-300)}`)
  }
  let siteA = null
  if (on(3) || on(6)) {
    console.log('\nS-3 the same commit builds byte-identical files')
    const dir = copy('stamp', envText(PUBLIC))
    const a = build(dir, path.join(TMP, 'site-a/Personal-Planning')), b = build(dir, path.join(TMP, 'site-b/Personal-Planning'))
    const A = shaTree(path.join(TMP, 'site-a/Personal-Planning')), B = shaTree(path.join(TMP, 'site-b/Personal-Planning'))
    const diff = Object.keys(A).filter((k) => A[k] !== B[k])
    if (on(3)) ok(a.code === 0 && b.code === 0 && Object.keys(A).length > 10 && diff.length === 0, `two builds, ${Object.keys(A).length} files, all identical`, `${a.code}/${b.code} differ: ${diff.join(', ')}`)
    if (a.code === 0) siteA = path.join(TMP, 'site-a')
  }
  if (on(4)) {
    console.log('\nS-4 sign-up errors by their code')
    const f = path.join(FE, 'src/sync/authErrors.ts')
    if (!fs.existsSync(f)) ok(false, 'src/sync/authErrors.ts exists', 'missing: every 422 reads "That username is taken"')
    else {
      const { signUpErrorKey } = await import(pathToFileURL(f).href)
      const cases = [[{ code: 'user_already_exists', status: 422 }, 'login.taken'], [{ code: 'email_exists', status: 422 }, 'login.taken'], [{ code: 'weak_password', status: 422 }, 'login.weakPassword'],
        [{ code: 'signup_disabled', status: 422 }, 'login.signupClosed'], [{ code: 'email_provider_disabled', status: 422 }, 'login.signupClosed'], [{ code: 'validation_failed', status: 422, message: 'x' }, null], [{ message: 'User already registered' }, 'login.taken'], [{ message: 'Network error' }, null]]
      const got = cases.map(([e]) => signUpErrorKey(e))
      ok(JSON.stringify(got) === JSON.stringify(cases.map((c) => c[1])), 'taken / weak / closed by code; another 422 is not "taken"', JSON.stringify(got))
      const i18n = fs.readFileSync(path.join(FE, 'src/lib/i18n.tsx'), 'utf8')
      ok(['login.taken', 'login.weakPassword', 'login.signupClosed'].every((k) => (i18n.match(new RegExp(`'${k}':`, 'g')) || []).length === 2), 'each has EN and 中文 words')
    }
  }
  if (on(5)) {
    console.log('\nS-5 deploy/publish.sh refuses without the settings, before building')
    const repo = path.join(TMP, 'pubrepo'); fs.mkdirSync(path.join(repo, 'deploy'), { recursive: true }); fs.mkdirSync(path.join(repo, 'frontend'))
    fs.copyFileSync(path.join(REPO, 'deploy/publish.sh'), path.join(repo, 'deploy/publish.sh'))
    fs.writeFileSync(path.join(repo, 'frontend/package.json'), JSON.stringify({ scripts: { build: 'echo BUILD-RAN && exit 3' } }))
    for (const a of [['init', '-q', '-b', 'main'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 't']]) execFileSync('git', a, { cwd: repo })
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^VITE_/.test(k)))
    const pub = () => { const r = spawnSync('bash', ['deploy/publish.sh'], { cwd: repo, env: clean, encoding: 'utf8', timeout: 60000 }); return { status: r.status, out: (r.stdout || '') + (r.stderr || '') } }
    let r = pub()
    ok(r.status === 1 && /No VITE_SUPABASE_URL/.test(r.out) && !/BUILD-RAN/.test(r.out), 'it stops with the reason, and never starts the build', `exit ${r.status}: ${r.out.slice(-300)}`)
    // CR S2: a local .env.local that differs from the committed .env.production is refused, before building
    fs.writeFileSync(path.join(repo, 'frontend/.env.production'), envText(PUBLIC))
    execFileSync('git', ['add', '-A'], { cwd: repo }); execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'settings'], { cwd: repo })
    fs.writeFileSync(path.join(repo, 'frontend/.env.local'), envText({ ...PUBLIC, VITE_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co' }))
    fs.appendFileSync(path.join(repo, '.git/info/exclude'), 'frontend/.env.local\n')
    r = pub()
    ok(r.status === 1 && /differs from the committed frontend\/\.env\.production/.test(r.out) && !/BUILD-RAN/.test(r.out) && !r.out.includes(PUBLIC.VITE_SUPABASE_URL), 'S2: a different .env.local is refused, before building, without printing the values', `exit ${r.status}: ${r.out.slice(-300)}`)
    fs.rmSync(path.join(repo, 'frontend/.env.local'))
    // CR S1: an uncommitted change in extension/ (zipped into the site) is refused too
    fs.mkdirSync(path.join(repo, 'extension')); fs.writeFileSync(path.join(repo, 'extension/background.js'), '// a local edit\n')
    r = pub()
    ok(r.status === 1 && /frontend\/ or extension\/ has uncommitted changes/.test(r.out) && !/BUILD-RAN/.test(r.out), 'S1: an uncommitted extension/ change is refused', `exit ${r.status}: ${r.out.slice(-300)}`)
  }
  if (on(7)) {
    console.log('\nS-7 the watchdog reloads into a new version at most 3 times, never without a count')
    const html = fs.readFileSync(path.join(FE, 'index.html'), 'utf8')
    const code = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((c) => /controllerchange/.test(c))
    // the page's inline script in a bare stand-in page: the app never starts, a new service worker takes over 6 times
    const run = (storage) => {
      let reloads = 0, onChange = null
      const el = () => ({ setAttribute() {}, style: {}, querySelector: () => ({ onclick: null }), appendChild() {} })
      const win = {
        localStorage: { getItem: () => null }, matchMedia: () => ({ matches: false }),
        navigator: { language: 'en', serviceWorker: { addEventListener: (t, f) => { if (t === 'controllerchange') onChange = f }, getRegistration: () => Promise.resolve(null) } },
        document: { documentElement: { lang: 'en', setAttribute() {}, appendChild() {} }, body: el(), querySelector: () => el(), createElement: el, addEventListener() {}, visibilityState: 'visible' },
        location: { reload: () => { reloads++ } }, addEventListener() {}, setTimeout() {}, setInterval() {}, Date, JSON,
      }
      Object.defineProperty(win, 'sessionStorage', { get: storage === 'blocked' ? () => { throw new Error('test: storage blocked') } : () => storage })
      win.window = win
      vm.runInNewContext(code || '', win)
      for (let i = 0; i < 6 && onChange; i++) onChange()
      return { listens: !!onChange, reloads }
    }
    const mem = {}, a = run({ getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v) } }), b = run('blocked')
    ok(a.listens && a.reloads === 3, 'with sessionStorage: 6 take-overs give 3 reloads', JSON.stringify(a))
    ok(b.listens && b.reloads === 0, 'sessionStorage blocked: no reload at all (it cannot count them)', JSON.stringify(b))
  }
  if (on(6)) {
    console.log('\nS-6 the start watchdog')
    if (!siteA) ok(false, 'a built copy to open', 'the build failed')
    else {
      const pw = createRequire(import.meta.url)(process.env.PW || '/Users/ycs/Claude System/HR Management System/node_modules/playwright')
      const wkDir = path.join(os.homedir(), 'Library/Caches/ms-playwright'), wk = fs.readdirSync(wkDir).filter((d) => d.startsWith('webkit-')).sort().pop()
      const browsers = { chromium: await pw.chromium.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' }), webkit: await pw.webkit.launch().catch(() => pw.webkit.launch({ executablePath: path.join(wkDir, wk, 'pw_run.sh') })) }
      const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' }
      const srv = http.createServer((req, res) => { let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html'; const f = path.join(siteA, path.normalize(p))
        if (!f.startsWith(siteA) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end() }
        res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); fs.createReadStream(f).pipe(res) }).listen(0, '127.0.0.1')
      await new Promise((r) => srv.once('listening', r))
      const base = `http://127.0.0.1:${srv.address().port}/Personal-Planning/`
      const open = async (engine, w, { lang = 'en', broken = false } = {}) => {
        const ctx = await browsers[engine].newContext({ viewport: { width: w, height: w < 500 ? 844 : 800 }, serviceWorkers: 'block' })
        await ctx.addInitScript((l) => { localStorage.setItem('planner_lang', l) }, lang)
        await ctx.route((u) => !u.href.startsWith(base.replace(/\/Personal-Planning\/$/, '')), (r) => r.abort())   // nothing leaves the Mac
        if (broken === 'throw') await ctx.route(/\/assets\/index-[^/]+\.js$/, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: 'throw new Error("test: a start failure")' }))
        if (broken === '404') await ctx.route(/\/assets\/index-[^/]+\.js$/, (r) => r.fulfill({ status: 404, body: 'not found' }))
        const p = await ctx.newPage(); await p.clock.install()
        await p.goto(base); await p.waitForLoadState('load')
        return { ctx, p }
      }
      const panelText = (p) => p.evaluate(() => (document.getElementById('start-fail') || {}).innerText || '')
      for (const [engine, w] of [['chromium', 1366], ['webkit', 390]]) {
        for (const lang of ['en', 'zh']) {
          const { ctx, p } = await open(engine, w, { lang, broken: 'throw' })
          await p.clock.runFor(500)
          const t = await panelText(p), btn = await p.evaluate(() => { const b = document.querySelector('#start-fail button'); if (!b) return null; const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)] })
          const want = lang === 'zh' ? /规划器无法启动[\s\S]*重新加载/ : /Planner couldn.t start[\s\S]*Reload/
          ok(want.test(t) && btn && btn[1] >= 44, `${engine} ${w} ${lang}: a start failure shows the panel with Reload (44 px)`, `${t} ${JSON.stringify(btn)}`)
          await ctx.close()
        }
        {   // CR N2: a bundle that fails to load (404) shows the panel at once, not 10 s after load
          const { ctx, p } = await open(engine, w, { broken: '404' })
          await p.clock.runFor(500)
          ok(/Planner couldn.t start/.test(await panelText(p)), `${engine} ${w}: a 404 bundle shows the panel at once`, await panelText(p))
          await ctx.close()
        }
        const { ctx, p } = await open(engine, w)
        await p.waitForFunction(() => document.getElementById('root').children.length > 0, null, { timeout: 30000 })   // the app drew (any build)
        await p.clock.runFor(61000)                                                      // past the watchdog's 10 s (and 45 s)
        ok(!(await panelText(p)) && (await p.evaluate(() => document.getElementById('root').children.length > 0)), `${engine} ${w}: a good start never shows the panel`)
        await ctx.close()
      }
      for (const b of Object.values(browsers)) await b.close()
      srv.close()
    }
  }
} finally {
  fs.rmSync(TMP, { recursive: true, force: true })
}
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
